import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import twilio from "twilio";
import { config } from "./budget.ts";
import { build } from "./server.ts";

const e = process.env;
const c = config(e);
const version = {
	transport: c.transport,
	callingEnabled: c.enabled,
	version: JSON.parse(readFileSync("package.json", "utf8")).version,
	commit: e.RAILWAY_GIT_COMMIT_SHA ?? e.COMMIT_SHA ?? "local",
	started: new Date().toISOString(),
};
build(
	c,
	new DatabaseSync(e.DB_PATH ?? ":memory:"),
	async (to, url) => {
		const client = twilio(c.account, c.token, {
			timeout: 10000,
			autoRetry: false,
		});
		return (
			await client.calls.create({
				to,
				from: c.from,
				url,
				method: "POST",
				timeLimit: c.minutes * 60,
				timeout: 25,
			})
		).sid;
	},
	version,
).listen(Number(e.PORT ?? 3000), "0.0.0.0");
