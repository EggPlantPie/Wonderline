import assert from "node:assert/strict";
import test from "node:test";
import { Game } from "../src/game.ts";
import { realtimeRound } from "../src/realtime.ts";

test("a capped phone round plays the greeting and then reports its reply limit", async () => {
	const responses: object[] = [];
	const codes: (number | undefined)[] = [];
	const round = realtimeRound(
		1,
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

test("phone clue turns do not offer browser early guesses", async () => {
	const responses: object[] = [];
	const round = realtimeRound(
		10,
		new Game(),
		(event) => responses.push(event),
		() => assert.fail("Unexpected stop"),
	);
	round.start();
	await round.done({ status: "completed", output: [{ type: "message" }] });
	round.commit();
	assert.match(JSON.stringify(responses[0]), /Is it alive, or was it once/);
	const clue = JSON.stringify(responses[1]);
	assert.match(clue, /No guess yet/);
	assert.doesNotMatch(clue, /call guess|"name":"guess"|silent rival/);
});
