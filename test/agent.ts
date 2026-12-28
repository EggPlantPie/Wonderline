import assert from "node:assert/strict";
import { on, once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import twilio from "twilio";
import WebSocket, { WebSocketServer } from "ws";
import { config } from "../src/budget.ts";
import { build } from "../src/server.ts";

const env = {
	VOICE_TRANSPORT: "agent-connect",
	CALLS_ENABLED: "true",
	PUBLIC_URL: "https://example.invalid",
	TWILIO_ACCOUNT_SID: "ACfixture",
	TWILIO_AUTH_TOKEN: "fixture",
	TWILIO_API_KEY: "SKfixture",
	TWILIO_API_SECRET: "test-only",
	TWILIO_NUMBER: "+12025550123",
	VERIFIED_NUMBERS: "+12025550124",
	OPENAI_API_KEY: "test-model",
	ADMIN_TOKEN: "x".repeat(32),
	DB_PATH: "/data/test",
	RESERVE_CENTS_PER_MINUTE: "25",
};
test("Agent Connect is opt-in and requires dedicated SDK credentials", () => {
	assert.equal(config({}).transport, "streams");
	assert.throws(() => config({ ...env, TWILIO_API_SECRET: "" }));
	assert.throws(() => config({ ...env, TWILIO_API_KEY: "" }));
	assert.equal(
		config({ ...env, CALLS_ENABLED: "false", TWILIO_API_KEY: "" }).enabled,
		false,
	);
});

function messages(ws: WebSocket) {
	const it = on(ws, "message");
	return async () => {
		const next = await it.next();
		assert.ok(!next.done);
		return JSON.parse(next.value[0].toString());
	};
}
for (const scenario of [
	"menu",
	"spoken",
	"wrong format",
	"wrong account",
	"outbound",
	"wrong sid",
	"duplicate start",
	"model failure",
	"cap",
]) {
	test(`Agent Connect / ${scenario}`, { timeout: 8000 }, async (t) => {
		const c = config({
			...env,
			MODEL_REQUESTS: scenario === "cap" ? "1" : "12",
		});
		const db = new DatabaseSync(":memory:");
		const ai = new WebSocketServer({ host: "127.0.0.1", port: 0 });
		await once(ai, "listening");
		const addr = ai.address();
		assert.ok(addr && typeof addr !== "string");
		const open = t.mock.fn((key: string, url: string) => {
			assert.equal(key, c.key);
			assert.equal(
				url,
				"wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini",
			);
			return new WebSocket(`ws://127.0.0.1:${addr.port}`);
		});
		let path = "/voice";
		const dial = t.mock.fn(async (_to: string, url: string) => {
			path = new URL(url).pathname;
			return "CA1";
		});
		const server = build(c, db, dial, {}, undefined, undefined, open);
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
		const headers = (route: string, p = {}) => ({
			"X-Twilio-Signature": twilio.getExpectedTwilioSignature(
				c.token,
				c.origin + route,
				p,
			),
		});
		if (scenario === "outbound") {
			const request = await fetch(`http://${host}/call`, {
				method: "POST",
				headers: { Authorization: `Bearer ${c.secret}` },
				body: JSON.stringify({ confirm: true, extension: "101", index: 0 }),
			});
			assert.equal(request.status, 202);
		}
		const params = {
			AccountSid: c.account,
			CallSid: "CA1",
			From: c.phones[0],
			To: c.from,
			Direction: scenario === "outbound" ? "outbound-api" : "inbound",
		};
		const post = (p: typeof params) =>
			fetch(`http://${host}${path}`, {
				method: "POST",
				headers: headers(path, p),
				body: new URLSearchParams(p),
			});
		if (scenario === "menu") {
			assert.equal(
				(await fetch(`http://${host}/voice`, { method: "POST" })).status,
				403,
			);
			assert.doesNotMatch(
				await (await post({ ...params, From: "+12025550199" })).text(),
				/<Stream/,
			);
		}
		const xml = await (await post(params)).text();
		assert.match(
			xml,
			/<Connect><Stream url="wss:\/\/example.invalid\/agent-connect\//,
		);
		assert.doesNotMatch(xml, /ConversationRelay|fixture|test-model/);
		const route = xml.match(/\/agent-connect\/[a-f0-9-]+/)?.[0];
		assert.ok(route);
		const url = `ws://${host}${route}`;
		await once(new WebSocket(url), "error");
		const ws = new WebSocket(url, { headers: headers(route) });
		t.after(() => ws.terminate());
		await once(ws, "open");
		const readPhone = messages(ws);
		const closed = once(ws, "close");
		const streamSid = "MZtest";
		const send = (event: string, other = {}) =>
			ws.send(JSON.stringify({ event, streamSid, ...other }));
		const start = () =>
			send("start", {
				start: {
					streamSid,
					callSid: scenario === "wrong sid" ? "CA2" : "CA1",
					accountSid: scenario === "wrong account" ? "ACother" : c.account,
					mediaFormat: {
						encoding: "audio/x-mulaw",
						sampleRate: scenario === "wrong format" ? 16000 : 8000,
						channels: 1,
					},
				},
			});
		const connecting = once(ai, "connection");
		send("connected");
		start();
		if (scenario.startsWith("wrong ")) {
			await closed;
			assert.equal(open.mock.callCount(), 0);
			return;
		}
		const [peer] = await connecting;
		const readAI = messages(peer);
		const aiClosed = once(peer, "close");
		const emit = (type: string, fields = {}) =>
			peer.send(JSON.stringify({ type, ...fields }));
		const setup = await readAI();
		assert.equal(setup.session.model, "gpt-realtime-2.1-mini");
		assert.equal(setup.session.audio.input.format.type, "audio/pcmu");
		assert.equal(setup.session.audio.output.format.type, "audio/pcmu");
		assert.equal(setup.session.audio.output.voice, "marin");
		assert.equal(setup.session.max_output_tokens, 256);
		assert.equal(
			setup.session.audio.input.turn_detection.create_response,
			false,
		);
		assert.equal(process.env.TAC_ANALYTICS_DISABLED, "true");
		emit("session.updated");
		const greeting = await readAI();
		assert.match(
			greeting.response.instructions,
			scenario === "outbound" ? /Pip Quill/ : /enter 101/,
		);
		const done = (item: object = { type: "message" }) =>
			emit("response.done", {
				response: { status: "completed", output: [item] },
			});
		const payload = Buffer.alloc(160, 255).toString("base64");
		if (scenario === "duplicate start") start();
		else if (scenario === "model failure")
			emit("error", { error: { code: "unavailable" } });
		else if (scenario === "cap") {
			done();
			emit("input_audio_buffer.committed");
		} else if (scenario === "outbound") {
			emit("response.created");
			emit("response.output_audio.delta", { item_id: "pip", delta: payload });
			assert.deepEqual(await readPhone(), {
				event: "media",
				streamSid,
				media: { payload },
			});
			send("media", { media: { payload } });
			assert.deepEqual(await readAI(), {
				type: "input_audio_buffer.append",
				audio: payload,
			});
			emit("input_audio_buffer.speech_started");
			assert.equal((await readAI()).type, "response.cancel");
			assert.equal((await readAI()).type, "conversation.item.truncate");
			assert.equal((await readPhone()).event, "clear");
			emit("response.output_audio.delta", { item_id: "pip", delta: payload });
			emit("response.done", { response: { status: "cancelled" } });
			emit("input_audio_buffer.committed");
			assert.match((await readAI()).response.instructions, /one new/);
			emit("response.output_audio.delta", { item_id: "new", delta: "////" });
			assert.equal((await readPhone()).media.payload, "////");
			send("stop");
		} else {
			if (scenario === "spoken") {
				done();
				emit("input_audio_buffer.committed");
				assert.equal((await readAI()).response.tool_choice, "required");
				const selected = {
					type: "function_call",
					name: "yes",
					status: "completed",
					call_id: "menu",
					arguments: "{}",
				};
				emit("response.output_item.done", { item: selected });
				done(selected);
				assert.equal((await readAI()).item.call_id, "menu");
			} else {
				for (const digit of "101") send("dtmf", { dtmf: { digit } });
				assert.equal((await readAI()).type, "response.cancel");
				for (let i = 0; i < 3; i++)
					assert.equal((await readPhone()).event, "clear");
				emit("response.done", { response: { status: "cancelled" } });
			}
			assert.match((await readAI()).response.instructions, /Pip Quill/);
			done();
			emit("input_audio_buffer.committed");
			assert.match((await readAI()).response.instructions, /one new/);
			if (scenario === "menu") {
				send("dtmf", { dtmf: { digit: "0" } });
				assert.equal((await readAI()).type, "response.cancel");
				emit("response.done", { response: { status: "cancelled" } });
				assert.match((await readAI()).response.instructions, /enter 101/);
				done();
				emit("input_audio_buffer.committed");
				assert.equal((await readAI()).response.tool_choice, "required");
			}
			const action = {
				type: "function_call",
				status: "completed",
				name: "goodbye",
				call_id: "end",
				arguments: "{}",
			};
			emit("response.output_item.done", { item: action });
			done(action);
		}
		await Promise.all([closed, aiClosed]);
		assert.equal(open.mock.callCount(), 1);
		assert.equal(dial.mock.callCount(), scenario === "outbound" ? 1 : 0);
		assert.equal(
			db.prepare("SELECT count(*) n FROM calls WHERE until>0").get()?.n,
			0,
		);
	});
}
