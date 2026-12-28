import { createHmac } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
export const realtimeModel = "gpt-realtime-2.1-mini";

export function config(e: NodeJS.ProcessEnv) {
	function num(name: string, value: number, max = 100000) {
		const n = Number(e[name] || value);
		if (!Number.isSafeInteger(n) || n < 1 || n > max)
			throw Error(`Invalid ${name}`);
		return n;
	}
	const transport = e.VOICE_TRANSPORT || "streams";
	if (
		transport !== "streams" &&
		transport !== "relay" &&
		transport !== "agent-connect"
	)
		throw Error("Invalid VOICE_TRANSPORT");
	const browserModel = e.BROWSER_VOICE_MODEL || realtimeModel;
	if (browserModel !== "standard" && browserModel !== realtimeModel)
		throw Error("Invalid BROWSER_VOICE_MODEL");
	const c = {
		browserModel,
		transport,
		voiceLines: num("VOICE_LINES", 24, 60),
		browser: e.BROWSER_VOICE_ENABLED === "true",
		enabled: e.CALLS_ENABLED === "true",
		origin:
			e.PUBLIC_URL ||
			(e.RAILWAY_PUBLIC_DOMAIN ? `https://${e.RAILWAY_PUBLIC_DOMAIN}` : ""),
		token: e.TWILIO_AUTH_TOKEN ?? "",
		apiKey: e.TWILIO_API_KEY ?? "",
		apiSecret: e.TWILIO_API_SECRET ?? "",
		account: e.TWILIO_ACCOUNT_SID ?? "",
		from: e.TWILIO_NUMBER ?? "",
		phones: e.VERIFIED_NUMBERS?.split(",") ?? [],
		secret: e.ADMIN_TOKEN ?? "",
		key: e.OPENAI_API_KEY ?? "",
		name: e.OPENAI_MODEL ?? "gpt-4.1-mini",
		requests: num("MODEL_REQUESTS", 12, 30),
		minutes: num("CALL_MINUTES", 6, 15),
		daily: num("DAILY_MINUTES", 18),
		monthly: num("MONTHLY_CENTS", 500),
		rate: num("RESERVE_CENTS_PER_MINUTE", 25),
		concurrency: num("CONCURRENT", 1, 10),
		hourly: num("CALLS_PER_HOUR", 2),
	};
	if (
		(c.browser || c.enabled) &&
		(Array.from(c.secret.trim()).length < 10 || c.secret === c.key)
	)
		throw Error("Use a separate admin password of at least 10 characters");
	if (
		c.browser &&
		(!/^https:\/\/[a-z0-9.-]+$/.test(c.origin) ||
			!c.key ||
			!e.DB_PATH?.startsWith("/") ||
			!e.RESERVE_CENTS_PER_MINUTE)
	)
		throw Error("Incomplete browser voice settings");
	if (
		c.enabled &&
		(!/^https:\/\/[a-z0-9.-]+$/.test(c.origin) ||
			!c.key ||
			!c.account ||
			(transport === "agent-connect" && (!c.apiKey || !c.apiSecret)) ||
			!c.token ||
			!c.phones.length ||
			![c.from, ...c.phones].every((x) => /^\+[1-9]\d{7,14}$/.test(x)) ||
			!e.DB_PATH ||
			!e.RESERVE_CENTS_PER_MINUTE)
	)
		throw Error("Incomplete live settings");
	return c;
}
export type Config = ReturnType<typeof config>;
export function ledger(db: DatabaseSync, c: Config) {
	db.exec(
		"PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS calls(id TEXT PRIMARY KEY,who TEXT,at INTEGER,until INTEGER,minutes INTEGER,cents INTEGER)",
	);
	function totals(now = Date.now()) {
		const date = new Date(now).toISOString();
		return db
			.prepare(
				"SELECT coalesce(sum(CASE WHEN at>=? THEN minutes ELSE 0 END),0) minutes,coalesce(sum(cents),0) cents FROM calls WHERE at>=?",
			)
			.get(
				Date.parse(date.slice(0, 10)),
				Date.parse(`${date.slice(0, 7)}-01`),
			) as { minutes: number; cents: number };
	}
	function identity(phone: string) {
		return createHmac("sha256", c.secret).update(phone).digest("hex");
	}
	const cost = c.minutes * c.rate;
	function allowance(who: string, now: number) {
		const used = totals(now);
		const counts = db
			.prepare(
				"SELECT count(*) FILTER(WHERE until>?) active,count(*) FILTER(WHERE who=? AND at>?) recent FROM calls",
			)
			.get(now, who, now - 3600000) as { active: number; recent: number };
		return {
			remaining: Math.max(
				0,
				Math.min(
					Math.floor((c.daily - used.minutes) / c.minutes),
					Math.floor((c.monthly - used.cents) / cost),
				),
			),
			busy: counts.active >= c.concurrency || counts.recent >= c.hourly,
		};
	}
	function allocate(id: string, phone: string, now: number) {
		const who = identity(phone);
		db.exec("BEGIN IMMEDIATE");
		try {
			db.prepare("DELETE FROM calls WHERE at<?").run(now - 32 * 86400000);
			const { remaining, busy } = allowance(who, now);
			if (!remaining || busy) return false;
			return (
				db
					.prepare("INSERT OR IGNORE INTO calls VALUES(?,?,?,?,?,?)")
					.run(id, who, now, now + c.minutes * 60000 + 60000, c.minutes, cost)
					.changes === 1
			);
		} finally {
			db.exec("COMMIT");
		}
	}
	return {
		reserve: (id: string, phone: string, now = Date.now()) =>
			c.enabled && c.phones.includes(phone) && allocate(id, phone, now),
		browserAllowance: () => allowance(identity("browser"), Date.now()),
		reserveBrowser: (id: string) =>
			c.browser && allocate(id, "browser", Date.now()),
		totals,
		finish: (id: string) =>
			db.prepare("UPDATE calls SET until=0 WHERE id=?").run(id),
	};
}
