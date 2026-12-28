import assert from "node:assert/strict";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import WebSocket from "ws";
import { config } from "../src/budget.ts";
import { build } from "../src/server.ts";

const fixture = {
	PUBLIC_URL: "https://example.invalid",
	OPENAI_API_KEY: "fixture-provider",
	ADMIN_TOKEN: "a".repeat(10),
	DB_PATH: "/data/test",
	RESERVE_CENTS_PER_MINUTE: "25",
	TWILIO_ACCOUNT_SID: "fixture",
	TWILIO_AUTH_TOKEN: "fixture",
	TWILIO_NUMBER: "+12025550123",
	VERIFIED_NUMBERS: "+12025550124",
};
test("both test modes accept a ten-character password and reject nine", () => {
	for (const mode of ["CALLS_ENABLED", "BROWSER_VOICE_ENABLED"]) {
		const env = { ...fixture, [mode]: "true" };
		assert.equal(config(env).secret.length, 10);
		assert.throws(() => config({ ...env, ADMIN_TOKEN: "a".repeat(9) }));
		assert.throws(() => config({ ...env, ADMIN_TOKEN: env.OPENAI_API_KEY }));
	}
});

test("remembered admin sessions expire, survive restarts and revoke on logout or password change", {
	timeout: 8000,
}, async (t) => {
	const db = new DatabaseSync(":memory:");
	const c = config({
		...fixture,
		BROWSER_VOICE_ENABLED: "true",
		CALLS_ENABLED: "true",
	});
	const dial = t.mock.fn(async () => "unused");
	async function serve() {
		const server = build(c, db, dial, {});
		server.listen(0, "127.0.0.1");
		await once(server, "listening");
		const addr = server.address();
		assert.ok(addr && typeof addr !== "string");
		t.after(() => {
			server.close();
		});
		return `127.0.0.1:${addr.port}`;
	}
	let host = await serve();
	t.after(() => db.close());
	function post(
		path: string,
		cookie = "",
		body: object = {},
		origin = c.origin,
	) {
		return fetch(`http://${host}${path}`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Origin: origin,
				Cookie: cookie,
			},
			body: JSON.stringify(body),
		});
	}
	const login = { password: c.secret, remember: true };
	assert.equal(
		(await post("/session", "", login, "https://other.invalid")).status,
		403,
	);
	assert.equal((await post("/session", "", { password: "wrong" })).status, 401);
	const signed = await post("/session", "", login);
	assert.equal(signed.status, 204);
	const header = signed.headers.get("set-cookie") ?? "";
	assert.match(
		header,
		/^__Host-wonderline=[a-zA-Z0-9_-]{43}; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=604800$/,
	);
	const cookie = header.split(";")[0];
	const row = db.prepare("SELECT * FROM admin_sessions").get();
	assert.ok(row);
	assert.notEqual(row.digest, cookie.split("=")[1]);
	assert.ok(Number(row.expires) > Date.now() + 6 * 86400000);
	host = await serve();
	assert.equal((await post("/session/status", cookie)).status, 204);
	assert.equal((await post("/admin", cookie)).status, 200);
	assert.equal(
		(await post("/admin", cookie, {}, "https://other.invalid")).status,
		401,
	);
	assert.equal(
		(await post("/call", cookie, { index: 0, extension: "101" })).status,
		400,
	);
	assert.equal(
		(await post("/session/logout", cookie, {}, "https://other.invalid")).status,
		403,
	);
	const socket = new WebSocket(`ws://${host}/browser-voice`, {
		origin: c.origin,
		headers: { Cookie: cookie },
	});
	await once(socket, "open");
	socket.send(JSON.stringify({ checkOnly: true }));
	assert.ok(
		JSON.parse((await once(socket, "message"))[0].toString()).remaining > 0,
	);
	const out = await post("/session/logout", cookie);
	assert.match(out.headers.get("set-cookie") ?? "", /Max-Age=0/);
	assert.equal((await post("/session/status", cookie)).status, 401);
	assert.equal((await post("/admin", cookie)).status, 401);
	const short = await post("/session", "", { password: c.secret });
	assert.equal(short.headers.get("set-cookie"), null);
	const current = short.headers.get("x-wonderline-session");
	assert.ok(current);
	const temporary = () =>
		fetch(`http://${host}/admin`, {
			method: "POST",
			headers: { Origin: c.origin, "X-Wonderline-Session": current },
		});
	assert.equal((await temporary()).status, 200);
	assert.equal((await post("/session/status")).status, 401);
	const shortRow = db.prepare("SELECT expires FROM admin_sessions").get();
	assert.ok(shortRow && Number(shortRow.expires) <= Date.now() + 3600000);
	db.exec("UPDATE admin_sessions SET expires=0");
	assert.equal((await temporary()).status, 401);
	const renewed = await post("/session", "", login);
	const saved = renewed.headers.get("set-cookie")?.split(";")[0];
	assert.ok(saved);
	c.secret = "b".repeat(10);
	assert.equal((await post("/session/status", saved)).status, 401);
	assert.equal(dial.mock.callCount(), 0);
	assert.equal(db.prepare("SELECT count(*) n FROM calls").get()?.n, 0);
	for (let n = 0; n < 10; n++)
		assert.equal(
			(await post("/session", "", { password: "wrong" })).status,
			401,
		);
	assert.equal((await post("/session", "", login)).status, 429);
});
