import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { DatabaseSync } from "node:sqlite";
import twilio from "twilio";
import { type WebSocket, WebSocketServer } from "ws";
import type { agentCall } from "./agent.ts";
import { adminAuth } from "./auth.ts";
import { type Config, ledger, realtimeModel } from "./budget.ts";
import { type Brain, Game, welcome } from "./game.ts";
import { handleStream, voiceApi } from "./media.ts";
import { model } from "./model.ts";
import { handleRealtime, openRealtime } from "./realtime.ts";

export function signed(
	c: Config,
	req: IncomingMessage,
	params: Record<string, string>,
) {
	const sig = req.headers["x-twilio-signature"];
	return (
		c.enabled &&
		typeof sig === "string" &&
		twilio.validateRequest(c.token, sig, c.origin + req.url, params)
	);
}
export function xml(origin: string, ticket?: string, transport = "streams") {
	const response = new twilio.twiml.VoiceResponse();
	if (ticket && transport === "streams")
		response
			.connect()
			.stream({ url: `${origin.replace("https:", "wss:")}/streams/${ticket}` });
	else if (ticket && transport === "relay")
		response.connect().conversationRelay({
			url: `${origin.replace("https:", "wss:")}/relay/${ticket}`,
			dtmfDetection: true,
			interruptible: "any",
			applicationReconnect: true,
		});
	response.hangup();
	return response.toString();
}
type Call = {
	id: string;
	sid: string;
	game: Game;
	brain: Brain;
	ws?: WebSocket;
	stop?: () => void;
	direct: boolean;
	agent?: Promise<Awaited<ReturnType<typeof agentCall>>>;
};
export function build(
	c: Config,
	db: DatabaseSync,
	dial: (to: string, url: string) => Promise<string>,
	version: object,
	makeBrain = () => model(c.key, c.name, c.requests),
	api = voiceApi,
	realtime = openRealtime,
) {
	const budget = ledger(db, c);
	const admin = adminAuth(db, c);
	const calls = new Map<string, Call>();
	const sockets = new WebSocketServer({ noServer: true, maxPayload: 16384 });
	function finish(ticket: string) {
		const call = calls.get(ticket);
		if (!call) return;
		calls.delete(ticket);
		call.game.interrupt();
		call.stop?.();
		if (c.transport === "relay" && call.ws?.readyState === 1)
			call.ws.send(JSON.stringify({ type: "end" }));
		call.ws?.close();
		budget.finish(call.id);
	}
	function register(ticket: string, id: string, sid: string, direct: boolean) {
		calls.set(ticket, {
			id,
			sid,
			direct,
			game: new Game(),
			brain: makeBrain(),
		});
		setTimeout(() => finish(ticket), c.minutes * 60000).unref();
	}
	const server = createServer(async (req, res) => {
		res.setHeader("Cache-Control", "no-store");
		res.setHeader(
			"Content-Security-Policy",
			"default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
		);
		const send = (status: number, body = "", type = "application/json") => {
			res.writeHead(status, { "Content-Type": `${type}; charset=utf-8` });
			res.end(body);
		};
		const path =
			req.url === "/voice-test" ? "/voice-test.html" : (req.url ?? "");
		try {
			if (req.method === "GET") {
				if (path === "/health") {
					db.prepare("SELECT 1").get();
					return send(200, '{"ok":true}');
				}
				if (path === "/version") return send(200, JSON.stringify(version));
				if (path === "/voice-status")
					return send(
						200,
						JSON.stringify({
							available: c.browser,
							model: c.browserModel,
							minutes: c.minutes,
							cents: c.rate * c.minutes,
						}),
					);
				if (
					[
						"/",
						"/app.js",
						"/admin.js",
						"/game.js",
						"/voice-test.html",
						"/voice-test.js",
						"/capture.js",
					].includes(path)
				)
					return send(
						200,
						readFileSync(
							path === "/" ? "public/index.html" : `public${path}`,
							"utf8",
						),
						path === "/" || path.endsWith(".html")
							? "text/html"
							: "text/javascript",
					);
			}
			const session = [
				"/session",
				"/session/status",
				"/session/logout",
			].includes(path);
			if (req.method !== "POST" || (!c.enabled && !(session && c.browser)))
				return send(403);
			let raw = "";
			req.setEncoding("utf8");
			for await (const part of req) {
				raw += part;
				if (raw.length > 8192) return send(413);
			}
			if (session) return send(admin.session(req, res, raw));
			if (path === "/admin" || path === "/call") {
				const bearer = req.headers.authorization;
				if (bearer !== undefined && !bearer.startsWith("Bearer "))
					return send(401);
				const result = admin.authorize(req, bearer?.slice(7));
				if (result !== 200) return send(result);
				if (path === "/admin")
					return send(
						200,
						JSON.stringify({
							destinations: c.phones.map((n) => `•••${n.slice(-4)}`),
							from: c.from,
							reserved: budget.totals(),
						}),
					);
				const body = JSON.parse(raw);
				const phone = Number.isInteger(body.index)
					? c.phones[body.index]
					: undefined;
				if (!phone || body.confirm !== true || body.extension !== "101")
					return send(400);
				const ticket = randomUUID();
				if (!budget.reserve(ticket, phone)) return send(429);
				const sid = await dial(phone, `${c.origin}/answer/${ticket}`);
				register(ticket, ticket, sid, true);
				return send(202, "{}");
			}
			const params = Object.fromEntries(new URLSearchParams(raw));
			if (
				!signed(c, req, params) ||
				params.AccountSid !== c.account ||
				!params.CallSid
			)
				return send(403);
			let ticket: string | undefined;
			if (
				path === "/voice" &&
				params.To === c.from &&
				params.Direction === "inbound" &&
				budget.reserve(params.CallSid, params.From)
			) {
				ticket = randomUUID();
				register(ticket, params.CallSid, params.CallSid, false);
			} else if (path.startsWith("/answer/")) {
				const key = path.slice(8);
				if (calls.get(key)?.sid === params.CallSid) ticket = key;
			}
			if (ticket && c.transport === "agent-connect") {
				const call = calls.get(ticket);
				if (!call) return send(403);
				const key = ticket;
				call.agent ??= import("./agent.ts").then(({ agentCall }) =>
					agentCall(c, key, call, () => finish(key), realtime),
				);
				try {
					const agent = await call.agent;
					if (!calls.has(key)) {
						agent.stop();
						return send(403);
					}
					call.stop = agent.stop;
					return send(200, agent.xml, "text/xml");
				} catch {
					finish(key);
					return send(503);
				}
			}
			return send(200, xml(c.origin, ticket, c.transport), "text/xml");
		} catch {
			return send(503);
		}
	});
	server.on("upgrade", (req, socket, head) => {
		if (req.url === "/browser-voice") {
			if (!c.browser || req.headers.origin !== c.origin)
				return socket.destroy();
			return sockets.handleUpgrade(req, socket, head, (ws) => {
				ws.on("error", () => ws.terminate());
				const authTimer = setTimeout(() => ws.close(4401), 8000).unref();
				ws.once("close", () => clearTimeout(authTimer));
				ws.once("message", (data, binary) => {
					clearTimeout(authTimer);
					try {
						const auth = JSON.parse(data.toString());
						if (binary) return ws.close(4401);
						const result = admin.authorize(req, auth?.token, auth?.session);
						if (result !== 200) return ws.close(result === 429 ? 4428 : 4401);
						if (auth.checkOnly === true) {
							ws.send(
								JSON.stringify({
									...budget.browserAllowance(),
									replyLimit:
										c.browserModel === realtimeModel
											? Math.min(c.requests, c.voiceLines)
											: c.voiceLines,
								}),
							);
							return ws.close(1000);
						}
						if (auth.confirm !== true) return ws.close(4401);
						if (auth.model !== c.browserModel) return ws.close(4409);
						const id = randomUUID();
						if (!budget.reserveBrowser(id)) return ws.close(4429);
						const timeout = setTimeout(
							() => stop(4408),
							c.minutes * 60000,
						).unref();
						function done(code: number) {
							clearTimeout(timeout);
							budget.finish(id);
							ws.close(code);
						}
						const stop =
							c.browserModel === realtimeModel
								? handleRealtime(ws, c, done, realtime)
								: handleStream(
										ws,
										c,
										{
											sid: id,
											game: new Game(),
											brain: makeBrain(),
											direct: true,
										},
										done,
										api,
										true,
									);
					} catch {
						ws.close(4410);
					}
				});
			});
		}
		const ticket = req.url?.split("/")[2] ?? "";
		const call = calls.get(ticket);
		if (!call || req.url !== `/${c.transport}/${ticket}` || !signed(c, req, {}))
			return socket.destroy();
		if (c.transport === "agent-connect") {
			if (!call.agent) return socket.destroy();
			void call.agent
				.then((agent) => agent.upgrade(req, socket, head))
				.catch(() => socket.destroy());
			return;
		}
		sockets.handleUpgrade(req, socket, head, (ws) => {
			if (c.transport === "streams") {
				if (call.ws) return ws.close();
				call.ws = ws;
				call.stop = handleStream(ws, c, call, () => finish(ticket), api);
				return;
			}
			let ready = false;
			const timeout = setTimeout(() => {
				if (!ready) ws.close();
			}, 5000).unref();
			ws.on("error", () => ws.terminate());
			ws.on("close", () => {
				clearTimeout(timeout);
				if (call.ws === ws) {
					call.game.interrupt();
					setTimeout(() => {
						if (call.ws === ws) finish(ticket);
					}, 15000).unref();
				}
			});
			ws.on("message", async (bytes) => {
				try {
					const msg = JSON.parse(bytes.toString());
					const game = call.game;
					const speak = (token: string) => {
						if (token && ws.readyState === 1 && call.ws === ws)
							ws.send(JSON.stringify({ type: "text", token, last: true }));
					};
					if (!ready) {
						if (
							msg.type !== "setup" ||
							msg.callSid !== call.sid ||
							!calls.has(ticket)
						)
							return ws.close();
						ready = true;
						const resume = !!call.ws;
						call.ws?.close();
						call.ws = ws;
						game.interrupt();
						return speak(
							resume
								? game.last
								: call.direct
									? `Wonderline fictional AI. ${game.start()}`
									: welcome,
						);
					}
					if (ws !== call.ws) return;
					if (msg.type === "interrupt") return game.interrupt();
					if (msg.type === "error") return finish(ticket);
					const key = msg.type === "dtmf";
					if (!key && (msg.type !== "prompt" || !msg.last)) return;
					const line = await game.turn(
						key ? msg.digit : msg.voicePrompt,
						call.brain,
						key,
					);
					if (game.phase === "end") {
						finish(ticket);
					} else speak(line);
				} catch {
					ws.close();
				}
			});
		});
	});
	return server;
}
