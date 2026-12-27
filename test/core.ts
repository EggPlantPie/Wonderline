import assert from "node:assert/strict";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import twilio from "twilio";
import WebSocket from "ws";
import { config, ledger } from "../src/budget.ts";
import { Game, offline } from "../src/game.ts";
import { model } from "../src/model.ts";
import { build } from "../src/server.ts";

const c = {
	...config({ VOICE_TRANSPORT: "relay" }),
	enabled: true,
	account: "test",
	origin: "https://example.invalid",
	token: "fake",
	phones: ["+12025550123"],
	from: "+12025550124",
	secret: "x".repeat(32),
};
test("switchboard, uncertainty, cap, loss and replay", async () => {
	const g = new Game();
	for (const n of "101") await g.turn(n, offline, true);
	assert.equal(g.phase, "ask");
	for (let i = 0; i < 9; i++) await g.turn("not sure");
	assert.equal(g.history.length, 9);
	assert.equal(new Set(g.history.map((p) => p.question)).size, 9);
	assert.match(await g.turn("no"), /stumped/);
	assert.match(await g.turn("again"), /Pip/);
	assert.equal(g.history.length, 0);
	assert.match(await g.turn("switchboard"), /Welcome/);
	assert.match(await g.turn("Mind reader"), /Pip/);
});
test("cancel stale answers and handle duplicate question", async () => {
	const g = new Game();
	g.start();
	const p = g.turn("yes", async () => "Is it yellow?");
	g.interrupt();
	assert.equal(await p, "");
	assert.equal(g.history.length, 0);
	await g.turn("probably", async () => g.question);
	assert.equal(g.phase, "guess");
	assert.match(await g.turn("yes"), /biscuits/);
});
test("mock provider and session request cap", async (t) => {
	const mock = t.mock.method(globalThis, "fetch", async () =>
		Response.json({ choices: [{ message: { content: "a key" } }] }),
	);
	const brain = model("fake", "test", 1);
	const signal = new AbortController().signal;
	assert.equal(await brain([], true, signal), "a key");
	await assert.rejects(brain([], true, signal));
	assert.equal(mock.mock.callCount(), 1);
});
test("disabled, allowlist, concurrent, hourly, daily and monthly limits", () => {
	assert.throws(() => config({ CALLS_ENABLED: "true" }));
	const cfg = { ...c };
	const b = ledger(new DatabaseSync(":memory:"), cfg);
	const phone = c.phones[0];
	assert.equal(b.reserve("1", "unknown"), false);
	assert.ok(b.reserve("1", phone));
	assert.equal(b.reserve("2", phone), false);
	b.finish("1");
	assert.equal(b.reserve("1", phone), false);
	assert.ok(b.reserve("2", phone));
	b.finish("2");
	assert.equal(b.reserve("3", phone), false);
	cfg.hourly = 3;
	cfg.daily = 12;
	assert.equal(b.reserve("3", phone), false);
	cfg.daily = 18;
	cfg.monthly = 300;
	assert.equal(b.reserve("3", phone), false);
	assert.deepEqual({ ...b.totals() }, { minutes: 12, cents: 300 });
});
test("signed HTTP, WebSocket, reconnect and outbound control", {
	timeout: 6000,
}, async (t) => {
	const db = new DatabaseSync(":memory:");
	const dial = t.mock.fn(async () => "CAout");
	const server = build(c, db, dial, {}, () => offline);
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const addr = server.address();
	assert.ok(addr && typeof addr !== "string");
	const host = `127.0.0.1:${addr.port}`;
	t.after(() => {
		server.close();
		db.close();
	});
	const post = (
		path: string,
		body: string,
		headers: Record<string, string> = {},
	) => fetch(`http://${host}${path}`, { method: "POST", headers, body });
	const sign = (path: string, p = {}) => ({
		"X-Twilio-Signature": twilio.getExpectedTwilioSignature(
			c.token,
			c.origin + path,
			p,
		),
	});
	const p = {
		AccountSid: c.account,
		CallSid: "CAin",
		From: c.phones[0],
		To: c.from,
		Direction: "inbound",
	};
	const raw = new URLSearchParams(p).toString();
	assert.equal((await post("/voice", raw)).status, 403);
	const xml = await (await post("/voice", raw, sign("/voice", p))).text();
	const path = xml.match(/\/relay\/[a-f0-9-]+/)?.[0];
	assert.ok(path, xml);
	const url = `ws://${host}${path}`;
	const bad = new WebSocket(url);
	await once(bad, "error");
	const receive = async (ws: WebSocket) =>
		JSON.parse((await once(ws, "message"))[0].toString()).token;
	async function connect() {
		const ws = new WebSocket(url, { headers: sign(path as string) });
		t.after(() => ws.terminate());
		await once(ws, "open");
		ws.send(JSON.stringify({ type: "setup", callSid: "CAin" }));
		return ws;
	}
	const ws = await connect();
	assert.match(await receive(ws), /Welcome/);
	for (const digit of "101") ws.send(JSON.stringify({ type: "dtmf", digit }));
	assert.match(await receive(ws), /Pip/);
	ws.close();
	const next = await connect();
	assert.match(await receive(next), /Pip/);
	next.send(
		JSON.stringify({ type: "prompt", voicePrompt: "goodbye", last: true }),
	);
	await once(next, "close");
	const headers = { Authorization: `Bearer ${c.secret}` };
	const body = JSON.stringify({ index: 0, confirm: true, extension: "101" });
	assert.equal((await post("/call", body)).status, 401);
	assert.equal(
		(await post("/call", body.replace(":0", ":9"), headers)).status,
		400,
	);
	assert.equal(
		(await post("/call", body.replace("true", "false"), headers)).status,
		400,
	);
	assert.equal((await post("/call", body, headers)).status, 202);
	assert.equal((await post("/call", body, headers)).status, 429);
	assert.equal(dial.mock.callCount(), 1);
});
