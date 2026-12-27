import assert from "node:assert/strict";
import { on, once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import twilio from "twilio";
import WebSocket, { WebSocketServer } from "ws";
import { config } from "../src/budget.ts";
import { offline } from "../src/game.ts";
import { encodePcm, voiceApi } from "../src/media.ts";
import { build } from "../src/server.ts";

test("stream chunks preserve sample boundaries and mu-law levels", async () => {
	async function* input() {
		const pcm = Buffer.alloc(18);
		for (let i = 0; i < 3; i++) {
			pcm.writeInt16LE(32767, 6 + 2 * i);
			pcm.writeInt16LE(-32768, 12 + 2 * i);
		}
		yield pcm.subarray(0, 5);
		yield pcm.subarray(5, 13);
		yield pcm.subarray(13);
	}
	const out = [];
	for await (const chunk of encodePcm(input()))
		out.push(...Buffer.from(chunk, "base64"));
	assert.deepEqual(out, [255, 128, 0]);
});
test("streaming TTS uses raw PCM and never persists audio", async (t) => {
	t.mock.method(
		globalThis,
		"fetch",
		async (_url: string, options: RequestInit) => {
			assert.equal(JSON.parse(String(options.body)).response_format, "pcm");
			return new Response(new Uint8Array(960));
		},
	);
	const chunks = [];
	for await (const chunk of voiceApi.speak(
		"fixture",
		"hello",
		new AbortController().signal,
	))
		chunks.push(chunk);
	assert.equal(chunks.join(""), Buffer.alloc(160, 255).toString("base64"));
});
test("only supported transports start", () => {
	assert.equal(config({}).transport, "streams");
	assert.throws(() => config({ VOICE_TRANSPORT: "typo" }));
});

for (const scenario of [
	"inbound",
	"wrong SID",
	"outbound",
	"line limit",
	"provider error",
]) {
	test(`Media Streams / ${scenario}`, { timeout: 6000 }, async (t) => {
		const c = {
			...config({}),
			enabled: true,
			origin: "https://example.invalid",
			account: "ACtest",
			token: "fixture",
			from: "+12025550123",
			phones: ["+12025550124"],
			secret: "x".repeat(32),
			voiceLines: scenario === "line limit" ? 1 : 24,
		};
		const aiServer = new WebSocketServer({ host: "127.0.0.1", port: 0 });
		await once(aiServer, "listening");
		const aiAddress = aiServer.address();
		assert.ok(aiAddress && typeof aiAddress !== "string");
		const listen = t.mock.fn(
			() => new WebSocket(`ws://127.0.0.1:${aiAddress.port}`),
		);
		const lines: string[] = [];
		const payload = Buffer.alloc(160, 255).toString("base64");
		const db = new DatabaseSync(":memory:");
		let path = "/voice";
		const server = build(
			c,
			db,
			async (_phone, url) => {
				path = new URL(url).pathname;
				return "CA1";
			},
			{},
			() => offline,
			{
				listen,
				async *speak(_key, line) {
					lines.push(line);
					yield payload;
				},
			},
		);
		server.listen(0, "127.0.0.1");
		await once(server, "listening");
		const addr = server.address();
		assert.ok(addr && typeof addr !== "string");
		t.after(() => {
			for (const client of aiServer.clients) client.terminate();
			aiServer.close();
			server.close();
			db.close();
		});
		const base = `127.0.0.1:${addr.port}`;
		const headers = (url: string, p = {}) => ({
			"X-Twilio-Signature": twilio.getExpectedTwilioSignature(
				c.token,
				c.origin + url,
				p,
			),
		});
		if (scenario === "outbound") {
			const r = await fetch(`http://${base}/call`, {
				method: "POST",
				headers: { Authorization: `Bearer ${c.secret}` },
				body: JSON.stringify({ index: 0, extension: "101", confirm: true }),
			});
			assert.equal(r.status, 202);
			assert.match(path, /^\/answer\//);
		}
		const p = {
			AccountSid: c.account,
			CallSid: "CA1",
			To: c.from,
			From: c.phones[0],
			Direction: scenario === "outbound" ? "outbound-api" : "inbound",
		};
		const xml = await (
			await fetch(`http://${base}${path}`, {
				method: "POST",
				headers: headers(path, p),
				body: new URLSearchParams(p),
			})
		).text();
		assert.doesNotMatch(xml, /ConversationRelay/);
		assert.match(xml, /<Connect><Stream /);
		const route = xml.match(/\/streams\/[a-f0-9-]+/)?.[0];
		assert.ok(route);
		const url = `ws://${base}${route}`;
		await once(new WebSocket(url), "error");
		const ws = new WebSocket(url, { headers: headers(route) });
		t.after(() => ws.terminate());
		await once(ws, "open");
		const streamSid = "MZtest";
		const send = (event: string, data = {}) =>
			ws.send(JSON.stringify({ event, streamSid, ...data }));
		const closed = once(ws, "close");
		const connected = once(aiServer, "connection");
		send("connected");
		send("start", {
			start: {
				accountSid: c.account,
				callSid: scenario === "wrong SID" ? "other" : "CA1",
				streamSid,
				mediaFormat: {
					encoding: "audio/x-mulaw",
					sampleRate: 8000,
					channels: 1,
				},
			},
		});
		if (scenario === "wrong SID") {
			await closed;
			assert.equal(listen.mock.callCount(), 0);
			return;
		}
		const [ai] = await connected;
		const receive = async (socket: WebSocket) =>
			JSON.parse((await once(socket, "message"))[0].toString());
		const session = await receive(ai);
		assert.equal(session.session.audio.input.format.type, "audio/pcmu");
		const emit = (type: string, data = {}) =>
			ai.send(JSON.stringify({ type, ...data }));
		emit("session.updated");
		assert.deepEqual(await receive(ws), {
			event: "media",
			streamSid,
			media: { payload },
		});
		assert.match(lines[0], scenario === "outbound" ? /Pip/ : /Welcome/);
		send("media", { media: { payload } });
		assert.deepEqual(await receive(ai), {
			type: "input_audio_buffer.append",
			audio: payload,
		});
		if (scenario === "provider error") {
			emit("error");
			await closed;
			return;
		}
		if (scenario === "outbound") {
			send("stop");
			await closed;
			return;
		}
		const heard: string[] = [];
		ws.on("message", (data) => heard.push(JSON.parse(data.toString()).event));
		const frames = on(ws, "message");
		const spoken = async () => {
			for (;;) {
				const frame = await frames.next();
				assert.ok(!frame.done);
				if (JSON.parse(frame.value[0].toString()).event === "media") return;
			}
		};
		const done = once(ai, "close");
		const start = (item_id: string) =>
			emit("input_audio_buffer.speech_started", { item_id });
		const end = (item_id: string, transcript: string) =>
			emit("conversation.item.input_audio_transcription.completed", {
				item_id,
				transcript,
			});
		start("old");
		assert.equal((await receive(ws)).event, "clear");
		for (const digit of "101") send("dtmf", { dtmf: { digit } });
		if (scenario === "line limit") {
			await closed;
			assert.equal(lines.length, 1);
			return;
		}
		await spoken();
		assert.match(lines[1], /Pip/);
		end("old", "goodbye");
		start("new");
		end("new", "yes");
		await spoken();
		assert.match(lines[2], /\?$/);
		start("last");
		end("last", "Goodbye.");
		await closed;
		await done;
		assert.equal(heard.filter((x) => x === "media").length, 2);
	});
}
