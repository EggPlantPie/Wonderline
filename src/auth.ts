import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { DatabaseSync } from "node:sqlite";
import type { Config } from "./budget.ts";

const name = "__Host-wonderline";
const week = 7 * 86400;
const flags = "Path=/; Secure; HttpOnly; SameSite=Strict";

export function adminAuth(db: DatabaseSync, c: Config) {
	db.exec(
		"CREATE TABLE IF NOT EXISTS admin_sessions(digest TEXT PRIMARY KEY, expires INTEGER NOT NULL)",
	);
	const failures: number[] = [];
	// One admin account. Apply the same throttle across login, bearer and WebSocket access.
	function password(value: unknown) {
		if (typeof value !== "string" || !value || !c.secret) return 401;
		const now = Date.now();
		while (failures.length && failures[0] <= now - 60000) failures.shift();
		if (failures.length >= 10) return 429;
		const given = Buffer.from(value);
		const expected = Buffer.from(c.secret);
		if (given.length === expected.length && timingSafeEqual(given, expected))
			return 200;
		failures.push(now);
		return 401;
	}
	function digest(id: string) {
		return createHmac("sha256", c.secret)
			.update("admin-session:")
			.update(id)
			.digest("hex");
	}
	function current(
		req: IncomingMessage,
		temporary: unknown = req.headers["x-wonderline-session"],
	) {
		if (req.headers.origin !== c.origin) return;
		const id =
			temporary ??
			req.headers.cookie
				?.split(/;\s*/)
				.find((part) => part.startsWith(`${name}=`))
				?.slice(name.length + 1);
		if (typeof id === "string" && /^[A-Za-z0-9_-]{43}$/.test(id))
			return digest(id);
	}
	function valid(req: IncomingMessage, temporary?: unknown) {
		const key = current(req, temporary);
		return (
			!!key &&
			!!db
				.prepare("SELECT 1 FROM admin_sessions WHERE digest=? AND expires>?")
				.get(key, Date.now())
		);
	}
	function session(req: IncomingMessage, res: ServerResponse, raw: string) {
		if (
			req.headers.origin !== c.origin ||
			req.headers["content-type"] !== "application/json"
		)
			return 403;
		if (req.url === "/session/status") return valid(req) ? 204 : 401;
		const prior = current(req);
		if (req.url === "/session/logout") {
			if (prior)
				db.prepare("DELETE FROM admin_sessions WHERE digest=?").run(prior);
			res.setHeader("Set-Cookie", `${name}=; ${flags}; Max-Age=0`);
			return 204;
		}
		let body: { password?: unknown; remember?: unknown };
		try {
			body = JSON.parse(raw);
		} catch {
			return 400;
		}
		const result = password(body?.password);
		if (result !== 200) return result;
		const remember = body.remember === true;
		const id = randomBytes(32).toString("base64url");
		const now = Date.now();
		db.prepare("DELETE FROM admin_sessions WHERE expires<=? OR digest=?").run(
			now,
			prior ?? "",
		);
		db.prepare("INSERT INTO admin_sessions VALUES(?,?)").run(
			digest(id),
			now + (remember ? week : 3600) * 1000,
		);
		if (remember)
			res.setHeader("Set-Cookie", `${name}=${id}; ${flags}; Max-Age=${week}`);
		else {
			// Browsers can restore session cookies after restart. Keep this ID in page memory only.
			if (prior) res.setHeader("Set-Cookie", `${name}=; ${flags}; Max-Age=0`);
			res.setHeader("X-Wonderline-Session", id);
		}
		return 204;
	}
	return {
		session,
		authorize(req: IncomingMessage, token: unknown, temporary?: unknown) {
			if (token === undefined) return valid(req, temporary) ? 200 : 401;
			return password(token);
		},
	};
}
