import assert from "node:assert/strict";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import WebSocket, { WebSocketServer } from "ws";
import { config } from "../src/budget.ts";
import { offline } from "../src/game.ts";
import { build } from "../src/server.ts";

test("browser voice has an independent default-off switch and requires a separate token", () => {
	assert.equal(config({}).browser, false);
	assert.throws(() => config({ BROWSER_VOICE_ENABLED: "true" }));
	assert.throws(() =>
		config({
			BROWSER_VOICE_ENABLED: "true",
			PUBLIC_URL: "https://example.invalid",
			OPENAI_API_KEY: "x".repeat(32),
			ADMIN_TOKEN: "x".repeat(32),
			DB_PATH: "/data/test",
			RESERVE_CENTS_PER_MINUTE: "25",
		}),
	);
});
test("browser audio uses authenticated, budgeted sessions with no phone service", {
	timeout: 8000,
}, async (t) => {
	const db = new DatabaseSync(":memory:");
	const c = config({
		BROWSER_VOICE_ENABLED: "true",
		RAILWAY_PUBLIC_DOMAIN: "example.invalid",
		OPENAI_API_KEY: "fixture",
		ADMIN_TOKEN: "a".repeat(32),
		DB_PATH: "/data/test",
		RESERVE_CENTS_PER_MINUTE: "25",
		CALLS_PER_HOUR: "1",
	});
	const ai = new WebSocketServer({ host: "127.0.0.1", port: 0 });
	await once(ai, "listening");
	const provider = ai.address();
	assert.ok(provider && typeof provider !== "string");
	const listen = t.mock.fn(
		() => new WebSocket(`ws://127.0.0.1:${provider.port}`),
	);
	const dial = t.mock.fn(async () => "never");
	const lines: string[] = [];
	const server = build(c, db, dial, {}, () => offline, {
		listen,
		async *speak(_key, line) {
			lines.push(line);
			yield "////";
		},
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const addr = server.address();
	assert.ok(addr && typeof addr !== "string");
	const host = `127.0.0.1:${addr.port}`;
	t.after(() => {
		for (const socket of ai.clients) socket.terminate();
		ai.close();
		server.close();
		db.close();
	});
	const info = await fetch(`http://${host}/voice-status`);
	assert.deepEqual(await info.json(), {
		available: true,
		minutes: 6,
		cents: 150,
	});
	assert.equal(
		(await fetch(`http://${host}/call`, { method: "POST" })).status,
		403,
	);
	const url = `ws://${host}/browser-voice`;
	await once(new WebSocket(url, { origin: "https://other.invalid" }), "error");
	async function connect(token: string, confirm: boolean) {
		const ws = new WebSocket(url, { origin: c.origin });
		t.after(() => ws.terminate());
		await once(ws, "open");
		ws.send(JSON.stringify({ token, confirm }));
		return ws;
	}
	for (const [token, confirm] of [
		["bad", true],
		[c.secret, false],
	] as const) {
		const ws = await connect(token, confirm);
		assert.equal((await once(ws, "close"))[0], 4401);
	}
	assert.equal(listen.mock.callCount(), 0);
	const connected = once(ai, "connection");
	const ws = await connect(c.secret, true);
	const [peer] = await connected;
	const setup = JSON.parse((await once(peer, "message"))[0].toString());
	assert.equal(setup.session.audio.input.format.type, "audio/pcmu");
	const frames: Buffer[] = [];
	ws.on("message", (data) => frames.push(data as Buffer));
	peer.send(JSON.stringify({ type: "session.updated" }));
	await once(ws, "message");
	ws.send(Buffer.alloc(160, 255));
	assert.equal(
		JSON.parse((await once(peer, "message"))[0].toString()).audio,
		Buffer.alloc(160, 255).toString("base64"),
	);
	assert.equal(frames[0].toString(), "ready");
	assert.deepEqual(frames[1], Buffer.alloc(3, 255));
	assert.match(lines[0], /Pip Quill/);
	const closed = once(ws, "close");
	peer.send(
		JSON.stringify({ type: "input_audio_buffer.speech_started", item_id: "a" }),
	);
	peer.send(
		JSON.stringify({
			type: "conversation.item.input_audio_transcription.completed",
			item_id: "a",
			transcript: "Goodbye",
		}),
	);
	assert.equal((await closed)[0], 1000);
	const over = await connect(c.secret, true);
	assert.equal((await once(over, "close"))[0], 4429);
	assert.equal(listen.mock.callCount(), 1);
	assert.equal(dial.mock.callCount(), 0);
});
