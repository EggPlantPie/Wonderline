import assert from "node:assert/strict";
import test from "node:test";
import { config } from "../src/budget.ts";
import { Game } from "../src/game.ts";
import { realtimeRound } from "../src/realtime.ts";

test("a one-reply test plays the greeting and then reports its reply limit", async () => {
	const responses: object[] = [];
	const codes: (number | undefined)[] = [];
	const round = realtimeRound(
		config({ MODEL_REQUESTS: "1" }),
		new Game(),
		(event) => responses.push(event),
		(code) => codes.push(code),
	);
	round.start();
	await round.done({ status: "completed", output: [{ type: "message" }] });
	assert.equal(responses.length, 1);
	assert.deepEqual(codes, []);
	round.commit();
	assert.equal(responses.length, 1);
	assert.deepEqual(codes, [4412]);
});
