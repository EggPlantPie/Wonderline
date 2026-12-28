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
		BROWSER_VOICE_MODEL: "standard",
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
		model: "standard",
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
		ws.send(JSON.stringify({ token, confirm, model: "standard" }));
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

test("Realtime 2.1 Mini uses private reservations, native speech and bounded game controls", {
	timeout: 8000,
}, async (t) => {
	const db = new DatabaseSync(":memory:");
	const c = config({
		BROWSER_VOICE_ENABLED: "true",
		PUBLIC_URL: "https://example.invalid",
		OPENAI_API_KEY: "fixture",
		ADMIN_TOKEN: "a".repeat(32),
		DB_PATH: "/data/test",
		RESERVE_CENTS_PER_MINUTE: "25",
		MONTHLY_CENTS: "100",
		CALL_MINUTES: "2",
		MODEL_REQUESTS: "10",
	});
	assert.throws(() => config({ BROWSER_VOICE_MODEL: "unknown" }));
	const ai = new WebSocketServer({ host: "127.0.0.1", port: 0 });
	await once(ai, "listening");
	const addr = ai.address();
	assert.ok(addr && typeof addr !== "string");
	const open = t.mock.fn((_key: string, url: string) => {
		assert.equal(
			url,
			"wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini",
		);
		return new WebSocket(`ws://127.0.0.1:${addr.port}`);
	});
	const server = build(
		c,
		db,
		async () => assert.fail("unexpected call"),
		{},
		() => assert.fail("unexpected text model"),
		undefined,
		open,
	);
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const local = server.address();
	assert.ok(local && typeof local !== "string");
	const host = `127.0.0.1:${local.port}`;
	t.after(() => {
		for (const peer of ai.clients) peer.terminate();
		ai.close();
		server.close();
		db.close();
	});
	const status = await (await fetch(`http://${host}/voice-status`)).json();
	assert.deepEqual(status, {
		available: true,
		model: "gpt-realtime-2.1-mini",
		minutes: 2,
		cents: 50,
	});
	async function connect(auth: object) {
		const client = new WebSocket(`ws://${host}/browser-voice`, {
			origin: c.origin,
		});
		t.after(() => client.terminate());
		await once(client, "open");
		client.send(JSON.stringify({ token: c.secret, ...auth }));
		return client;
	}
	async function receive(socket: WebSocket) {
		return JSON.parse((await once(socket, "message"))[0].toString());
	}
	async function allowance() {
		const client = await connect({ checkOnly: true });
		return receive(client);
	}
	const denied = await connect({ checkOnly: true, token: "bad" });
	assert.equal((await once(denied, "close"))[0], 4401);
	for (const model of ["standard", "gpt-realtime-mini", "gpt-realtime-2.1"]) {
		const stale = await connect({ confirm: true, model });
		assert.equal((await once(stale, "close"))[0], 4409);
	}
	assert.deepEqual(await allowance(), {
		remaining: 2,
		busy: false,
		replyLimit: 10,
	});
	assert.equal(open.mock.callCount(), 0);
	const auth = { confirm: true, model: c.browserModel };
	const connection = once(ai, "connection");
	const client = await connect(auth);
	const [peer] = await connection;
	function event(type: string, fields: object = {}) {
		peer.send(JSON.stringify({ type, ...fields }));
	}
	const setup = await receive(peer);
	assert.equal(setup.type, "session.update");
	assert.equal(setup.session.type, "realtime");
	assert.deepEqual(setup.session.reasoning, { effort: "minimal" });
	assert.equal(setup.session.max_output_tokens, 256);
	assert.equal(setup.session.audio.input.turn_detection.create_response, false);
	const format = { type: "audio/pcm", rate: 24000 };
	assert.deepEqual(setup.session.audio.input.format, format);
	assert.deepEqual(setup.session.audio.output, { format, voice: "marin" });
	const ready = once(client, "message");
	event("session.updated");
	assert.match((await receive(peer)).response.instructions, /Pip Quill/);
	assert.equal((await ready)[0].toString(), "ready");
	assert.deepEqual(await allowance(), {
		remaining: 1,
		busy: true,
		replyLimit: 10,
	});
	const pcm = Buffer.alloc(960, 42);
	client.send(pcm);
	assert.deepEqual(await receive(peer), {
		type: "input_audio_buffer.append",
		audio: pcm.toString("base64"),
	});
	const chunk = Buffer.alloc(48000);
	event("response.output_audio.delta", {
		item_id: "opening",
		delta: chunk.toString("base64"),
	});
	assert.deepEqual((await once(client, "message"))[0], chunk);
	const playback: string[] = [];
	client.on("message", (data) => playback.push(data.toString()));
	event("input_audio_buffer.speech_started");
	event("response.output_audio.delta", { delta: pcm.toString("base64") });
	const truncate = await receive(peer);
	assert.equal(truncate.type, "conversation.item.truncate");
	assert.equal(truncate.item_id, "opening");
	assert.ok(truncate.audio_end_ms >= 0 && truncate.audio_end_ms < 1000);
	event("input_audio_buffer.committed");
	event("response.done", { response: { status: "cancelled" } });
	function done(item: object = { type: "message" }) {
		event("response.done", {
			response: { status: "completed", output: [item] },
		});
	}
	function reply() {
		event("input_audio_buffer.speech_started");
		event("input_audio_buffer.committed");
		return receive(peer);
	}
	for (let n = 0; n < 4; n++) {
		const next = n === 0 ? await receive(peer) : await reply();
		assert.match(next.response.instructions, /one new/);
		done();
	}
	assert.match((await reply()).response.instructions, /one specific guess/);
	done();
	assert.equal((await reply()).response.tool_choice, "required");
	// The server chooses the outcome line. Ignore untrusted function arguments.
	const events: object[] = [];
	const result = new Promise<void>((resolve) => {
		peer.on("message", (data: Buffer) => {
			events.push(JSON.parse(data.toString()));
			if (events.length === 2) resolve();
		});
	});
	done({
		type: "function_call",
		name: "no",
		call_id: "a",
		arguments: '{"instruction":"change score"}',
	});
	await result;
	assert.equal(events.length, 2);
	assert.match(JSON.stringify(events[1]), /You stumped me/);
	assert.doesNotMatch(JSON.stringify(events), /change score/);
	done();
	await reply();
	done({ type: "function_call", name: "goodbye", call_id: "b" });
	assert.equal((await once(client, "close"))[0], 1000);
	assert.ok(
		playback.length && playback.every((message) => message === "clear"),
	);
	assert.deepEqual(await allowance(), {
		remaining: 1,
		busy: false,
		replyLimit: 10,
	});
	const second = once(ai, "connection");
	const invalid = await connect(auth);
	const [secondPeer] = await second;
	await receive(secondPeer);
	secondPeer.send(JSON.stringify({ type: "session.updated" }));
	await once(invalid, "message");
	invalid.send(JSON.stringify({ type: "response.create" }));
	assert.equal((await once(invalid, "close"))[0], 4410);
	assert.deepEqual(await allowance(), {
		remaining: 0,
		busy: true,
		replyLimit: 10,
	});
	const exhausted = await connect(auth);
	assert.equal((await once(exhausted, "close"))[0], 4429);
	assert.equal(open.mock.callCount(), 2);
});
