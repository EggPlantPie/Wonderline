import WebSocket from "ws";
import type { Config } from "./budget.ts";
import { type Brain, type Game, welcome } from "./game.ts";

// Twilio expects raw 8 kHz G.711 mu-law, with no WAV header.
function muLaw(sample: number) {
	const sign = sample < 0 ? 128 : 0;
	const value = Math.min(32635, Math.abs(Math.round(sample))) + 132;
	const exponent = 31 - Math.clz32(value) - 7;
	return 255 ^ (sign | (exponent << 4) | ((value >> (exponent + 3)) & 15));
}
export async function* encodePcm(source: AsyncIterable<Uint8Array>) {
	let rest = Buffer.alloc(0);
	for await (const chunk of source) {
		const pcm = Buffer.concat([rest, chunk]);
		// Average three consecutive 24 kHz signed little-endian samples per output byte.
		const bytes = Buffer.alloc(Math.floor(pcm.length / 6));
		for (let i = 0; i < bytes.length; i++) {
			const at = 6 * i;
			bytes[i] = muLaw(
				(pcm.readInt16LE(at) +
					pcm.readInt16LE(at + 2) +
					pcm.readInt16LE(at + 4)) /
					3,
			);
		}
		rest = pcm.subarray(bytes.length * 6);
		for (let i = 0; i < bytes.length; i += 800)
			yield bytes.subarray(i, i + 800).toString("base64");
	}
}
export const voiceApi = {
	listen: (key: string) =>
		new WebSocket("wss://api.openai.com/v1/realtime?intent=transcription", {
			headers: { Authorization: `Bearer ${key}` },
			handshakeTimeout: 6000,
		}),
	async *speak(key: string, line: string, signal: AbortSignal) {
		const response = await fetch("https://api.openai.com/v1/audio/speech", {
			method: "POST",
			signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
			headers: {
				Authorization: `Bearer ${key}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				model: "gpt-4o-mini-tts",
				input: line,
				voice: "coral",
				response_format: "pcm",
				instructions:
					"Read exactly as written in a warm, witty, slightly mysterious voice. Speak clearly and briskly.",
			}),
		});
		if (!response.ok || !response.body) throw Error("Speech unavailable");
		yield* encodePcm(response.body);
	},
};

export function handleStream(
	ws: WebSocket,
	c: Config,
	call: { sid: string; game: Game; brain: Brain; direct: boolean },
	finish: (code: number) => void,
	api: typeof voiceApi,
	browser = false,
) {
	let streamSid = "";
	let listener: WebSocket | undefined;
	let ready = false;
	let closed = false;
	let speech: AbortController | undefined;
	let remaining = c.voiceLines;
	let audioBytes = c.minutes * 60 * 8000;
	let latest = "";
	const game = call.game;
	const timer = setTimeout(() => stop(), 10000).unref();
	function stop(code = 4410) {
		if (closed) return;
		closed = true;
		clearTimeout(timer);
		game.interrupt();
		speech?.abort();
		listener?.close();
		finish(code);
	}
	function send(event: string, payload?: string) {
		if (ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > 128000)
			return stop();
		if (browser) {
			if (payload) ws.send(Buffer.from(payload, "base64"));
			else ws.send(event);
			return;
		}
		ws.send(
			JSON.stringify({
				event,
				streamSid,
				media: payload ? { payload } : undefined,
			}),
		);
	}
	function interrupt() {
		game.interrupt();
		speech?.abort();
		send("clear");
	}
	async function say(line: string) {
		if (!line || closed) return;
		if (--remaining < 0) return stop(4429);
		const current = new AbortController();
		speech = current;
		try {
			for await (const payload of api.speak(c.key, line, current.signal)) {
				if (closed || current.signal.aborted) return;
				send("media", payload);
			}
		} catch {
			if (!current.signal.aborted) stop();
		}
	}
	async function turn(input: string, key = false) {
		interrupt();
		const line = await game.turn(input, call.brain, key);
		if (game.phase === "end") stop(1000);
		else await say(line);
	}
	function start() {
		const ai = api.listen(c.key);
		listener = ai;
		ai.on("error", () => stop());
		ai.on("close", () => stop());
		ai.on("open", () =>
			ai.send(
				JSON.stringify({
					type: "session.update",
					session: {
						type: "transcription",
						audio: {
							input: {
								format: { type: "audio/pcmu" },
								transcription: {
									model: "gpt-4o-mini-transcribe",
									language: "en",
								},
								turn_detection: {
									type: "server_vad",
									prefix_padding_ms: 300,
									silence_duration_ms: 500,
								},
							},
						},
					},
				}),
			),
		);
		ai.on("message", async (data) => {
			if (closed) return;
			try {
				const msg = JSON.parse(data.toString());
				switch (msg.type) {
					case "session.updated":
						if (ready) return;
						clearTimeout(timer);
						ready = true;
						if (browser) send("ready");
						await say(
							call.direct
								? `Wonderline fictional AI. ${game.start()}`
								: welcome,
						);
						break;
					case "input_audio_buffer.speech_started":
						latest = msg.item_id;
						interrupt();
						break;
					case "conversation.item.input_audio_transcription.completed":
					case "conversation.item.input_audio_transcription.failed":
						// Recognition can finish out of order after a barge-in or keypad input.
						if (!latest || msg.item_id !== latest) return;
						latest = "";
						await turn(msg.transcript ?? "");
						break;
					case "error":
						stop();
				}
			} catch {
				stop();
			}
		});
	}
	ws.on("error", () => stop());
	ws.on("close", () => stop());
	function append(audio: string) {
		audioBytes -= Buffer.byteLength(audio, "base64");
		if (!listener || audioBytes < 0 || listener.bufferedAmount > 128000)
			return stop();
		listener.send(JSON.stringify({ type: "input_audio_buffer.append", audio }));
	}
	if (browser) {
		ws.on("message", (data, binary) => {
			if (closed) return;
			if (!binary || !Buffer.isBuffer(data) || data.length !== 160)
				return stop();
			if (ready) append(data.toString("base64"));
		});
		try {
			start();
		} catch {
			stop();
		}
		return stop;
	}
	ws.on("message", async (data) => {
		if (closed) return;
		try {
			const msg = JSON.parse(data.toString());
			if (msg.event === "connected") return;
			if (!listener) {
				const s = msg.start;
				if (
					msg.event !== "start" ||
					s.callSid !== call.sid ||
					s.accountSid !== c.account ||
					!s.streamSid ||
					s.streamSid !== msg.streamSid ||
					s.mediaFormat.encoding !== "audio/x-mulaw" ||
					s.mediaFormat.sampleRate !== 8000 ||
					s.mediaFormat.channels !== 1
				)
					return stop();
				streamSid = s.streamSid;
				start();
				return;
			}
			if (
				msg.streamSid !== streamSid ||
				msg.event === "stop" ||
				msg.event === "start"
			)
				return stop();
			if (!ready) return;
			if (msg.event === "dtmf") {
				latest = "";
				await turn(msg.dtmf.digit, true);
			} else if (msg.event === "media") {
				const audio = msg.media.payload;
				if (
					typeof audio !== "string" ||
					!audio ||
					!/^[A-Za-z0-9+/]+={0,2}$/.test(audio)
				)
					return stop();
				append(audio);
			}
		} catch {
			stop();
		}
	});
	return stop;
}
