import { once } from "node:events";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import {
	type ConversationId,
	type ConversationSession,
	createLogger,
	OpenAIRealtimeProvider,
	OpenAIRealtimeProviderConfig,
	TAC,
	type TACConfig,
	VoiceChannel,
} from "twilio-agent-connect";
import WebSocket, { WebSocketServer } from "ws";
import { type Config, realtimeModel } from "./budget.ts";
import type { Game } from "./game.ts";
import {
	type openRealtime,
	realtimeRound,
	realtimeSession,
} from "./realtime.ts";

// TAC checks this on its first tracked event. Never export account or session IDs.
process.env.TAC_ANALYTICS_DISABLED = "true";

// Filter before emitting to the SDK. A second start must never open another model socket.
class AgentSocket extends WebSocket {
	accept?: (data: unknown) => boolean;
	override emit(event: string | symbol, ...args: unknown[]) {
		if (event === "message") {
			try {
				if (args[1] || !this.accept) throw Error();
				if (!this.accept(args[0])) return false;
			} catch {
				this.terminate();
				return false;
			}
		}
		return super.emit(event, ...args);
	}
}
const sockets = new WebSocketServer({
	noServer: true,
	WebSocket: AgentSocket,
	maxPayload: 16384,
	clientTracking: false,
});

export async function agentCall(
	c: Config,
	ticket: string,
	call: { sid: string; direct: boolean; game: Game },
	finish: () => void,
	open: typeof openRealtime,
) {
	const tac = await TAC.create({
		config: {
			accountSid: c.account,
			authToken: c.token,
			apiKey: c.apiKey,
			apiSecret: c.apiSecret,
			phoneNumber: c.from,
		},
		logger: createLogger({ level: "silent" }),
	});
	let closed = false,
		ready = false;
	let deadline: NodeJS.Timeout | undefined;
	let input = c.minutes * 60 * 8000,
		output = input;
	let model: WebSocket | undefined;
	let phone: AgentSocket | undefined;
	let stream = "";
	let earlyDigits = "";
	function stop() {
		if (closed) return;
		closed = true;
		clearTimeout(deadline);
		model?.close();
		phone?.close();
		finish();
	}
	function send(event: Record<string, unknown>) {
		if (closed) return;
		if (model?.readyState !== 1 || model.bufferedAmount > 128000) return stop();
		model.send(JSON.stringify(event));
	}
	const round = realtimeRound(
		Math.min(c.requests, c.voiceLines),
		call.game,
		send,
		stop,
	);
	// TAC owns Media Streams, session lifecycle, audio forwarding and barge-in.
	// Wonderline alone creates turns and interprets the limited game controls.
	class PipProvider extends OpenAIRealtimeProvider {
		override async openModelSocket(
			url: string,
			headers: Record<string, string>,
		) {
			const socket = open(c.key, url, headers);
			model = socket;
			socket.on("error", stop);
			socket.once("close", stop);
			await once(socket, "open");
			return socket;
		}
		protected override async dispatchModelEvent(
			id: ConversationId,
			session: ConversationSession,
			event: Record<string, unknown>,
		) {
			if (closed) return;
			try {
				switch (event.type) {
					case "session.updated":
						if (!ready) {
							ready = true;
							clearTimeout(deadline);
							round.start(call.direct || earlyDigits === "101");
							if (!call.direct && earlyDigits !== "101")
								for (const digit of earlyDigits) round.key(digit);
							earlyDigits = "";
						}
						return;
					case "response.output_item.done":
						// Ignore the SDK's automatic tool continuation. Only response.done
						// can advance a round, after validation and a response-budget check.
						return;
					case "input_audio_buffer.speech_started":
						round.interrupt();
						break;
					case "input_audio_buffer.committed":
						if (ready) round.commit();
						return;
					case "response.output_audio.delta":
						if (!round.audible()) return;
						if (
							typeof event.delta !== "string" ||
							!event.delta ||
							!phone ||
							phone.bufferedAmount > 128000
						)
							return stop();
						output -= Buffer.byteLength(event.delta, "base64");
						if (output < 0) return stop();
						break;
					case "error":
						if (
							(event.error as { code?: string })?.code !==
							"response_cancel_not_active"
						)
							stop();
						return;
				}
				await super.dispatchModelEvent(id, session, event);
				if (event.type === "response.done") await round.done(event.response);
			} catch {
				stop();
			}
		}
	}
	class PipConfig extends OpenAIRealtimeProviderConfig {
		override createProvider(channel: VoiceChannel, config: TACConfig) {
			return new PipProvider(channel, config, this);
		}
	}
	const session = realtimeSession({ type: "audio/pcmu" });
	const voice = new VoiceChannel(
		tac,
		new PipConfig({
			openaiApiKey: c.key,
			defaultTwimlOptions: {
				websocketUrl: `${c.origin.replace("https:", "wss:")}/agent-connect/${ticket}`,
			},
			defaultSessionConfig: { ...session, model: realtimeModel },
		}),
	);
	voice.onCallEnded(stop);
	const xml = await voice.handleIncomingCall();
	function accept(data: unknown) {
		if (closed || !Buffer.isBuffer(data)) return false;
		const msg = JSON.parse(data.toString());
		if (msg.event === "connected") return false;
		if (!stream) {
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
				throw Error();
			stream = s.streamSid;
			return true;
		}
		if (msg.streamSid !== stream || msg.event === "start") throw Error();
		if (msg.event === "stop") return true;
		if (msg.event === "dtmf") {
			const digit = msg.dtmf?.digit;
			if (typeof digit !== "string" || !/^\d$/.test(digit)) return false;
			if (!ready) {
				if (earlyDigits.length < 3) earlyDigits += digit;
				return false;
			}
			if (call.game.phase !== "menu" && digit !== "0") return false;
			if (round.audible()) send({ type: "response.cancel" });
			phone?.send(JSON.stringify({ event: "clear", streamSid: stream }));
			round.interrupt();
			round.key(digit);
			return false;
		}
		if (msg.event !== "media") return false;
		const audio = msg.media?.payload;
		if (typeof audio !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(audio))
			throw Error();
		input -= Buffer.byteLength(audio, "base64");
		if (input < 0 || (model?.bufferedAmount ?? 0) > 128000) throw Error();
		return true;
	}
	return {
		xml,
		stop,
		upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
			if (closed || phone) return socket.destroy();
			sockets.handleUpgrade(req, socket, head, (ws) => {
				phone = ws;
				ws.accept = accept;
				deadline = setTimeout(stop, 10000).unref();
				ws.once("close", stop);
				ws.on("error", stop);
				voice.handleWebSocketConnection(ws);
			});
		},
	};
}
