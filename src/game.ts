export const welcome =
	"Welcome to Wonderline, home of fictional AI characters. Say Mindreader or enter 101. Say goodbye to stop.";
const first = "Is it alive, or was it once?";
const questions = [
	first,
	"Is it a person?",
	"Is it an animal?",
	"Could you hold it in one hand?",
	"Is it usually found indoors?",
	"Can it fly?",
	"Does it use electricity?",
	"Is it known for music?",
	"Is it bigger than a bicycle?",
];
const deck = [
	["a cat", "101010000"],
	["an elephant", "101000001"],
	["a butterfly", "101101000"],
	["a rose", "100100000"],
	["a famous singer", "110000010"],
	["a scientist", "110000000"],
	["a phone", "000110100"],
	["a piano", "000010011"],
	["a key", "000110000"],
	["a rainbow", "000000001"],
	["a plane", "000001001"],
	["a song", "000000010"],
];
export type Pair = { question: string; answer: string };
export type Brain = (
	history: Pair[],
	final: boolean,
	signal: AbortSignal,
) => Promise<string>;
export const offline: Brain = async (history, final) => {
	const rank = deck
		.map(([name, bits]) => ({
			name,
			bits,
			score: history.reduce((sum, p) => {
				const bit = bits[questions.indexOf(p.question)];
				const sign =
					/^(yes|yeah|yep|probably(?! not)|sure|it is|i think so)\b/i.test(
						p.answer,
					)
						? 1
						: /^(no|nope|not really|probably not)\b/i.test(p.answer)
							? -1
							: 0;
				return sum + sign * (bit === "1" ? 1 : -1);
			}, 0),
		}))
		.sort((a, b) => b.score - a.score);
	const best = rank.filter((x) => x.score === rank[0].score);
	if (final || best.length === 1) return rank[0].name;
	const spread = (q: string) =>
		Math.abs(
			best.reduce(
				(s, x) => s + (x.bits[questions.indexOf(q)] === "1" ? 1 : -1),
				0,
			),
		);
	return (
		questions
			.filter((q) => !history.some((p) => p.question === q))
			.sort((a, b) => spread(a) - spread(b))[0] ?? rank[0].name
	);
};
export class Game {
	phase: "menu" | "ask" | "guess" | "again" | "end" = "menu";
	history: Pair[] = [];
	question = "";
	last = welcome;
	digits = "";
	pending?: AbortController;
	interrupt() {
		this.pending?.abort();
		this.pending = undefined;
	}
	say(line: string) {
		this.last = line;
		return line;
	}
	start() {
		this.phase = "ask";
		this.history = [];
		this.question = first;
		return this.say(
			"Pip Quill here. My crystal ball just sneezed. Think of a person, animal or thing. " +
				first,
		);
	}
	async turn(
		raw: string,
		brain: Brain = offline,
		key = false,
	): Promise<string> {
		this.interrupt();
		if (this.phase === "end") return "";
		let input = raw.trim().slice(0, 180);
		if (key) {
			if (raw === "0" && !this.digits) input = "menu";
			else {
				this.digits += raw;
				if (/^1$|^10$/.test(this.digits)) return "";
				input = this.digits;
				this.digits = "";
			}
		} else this.digits = "";
		const s = input
			.toLowerCase()
			.replace(/[.!?,]/g, "")
			.trim();
		if (
			/^(please )?(stop|quit|goodbye|bye|hang up|end( the)? call)( please)?$/.test(
				s,
			)
		) {
			this.phase = "end";
			return "";
		}
		if (/^(go back to (the )?)?(menu|switchboard|main menu)$/.test(s)) {
			this.phase = "menu";
			return this.say(welcome);
		}
		if (!s || /^(repeat|pardon|say that again)$/.test(s)) return this.last;
		if (this.phase === "menu") {
			if (
				/\bmind ?reader\b|\b101\b|one (oh|zero) one|one hundred (and )?one/.test(
					s,
				)
			)
				return this.start();
			return this.say(
				"Only Mindreader is open today. Say Mindreader or enter 101.",
			);
		}
		const yes =
			/^(yes|yeah|yep|correct|right|you got it|sure|again|replay)\b/.test(s);
		const no = /^(no|nope|wrong|incorrect|not quite)\b/.test(s);
		if (this.phase === "again")
			return yes
				? this.start()
				: no
					? this.turn("menu")
					: this.say("Say replay or switchboard.");
		if (this.phase === "guess") {
			if (!yes && !no) return this.say("Was I right? Say yes or no.");
			this.phase = "again";
			return this.say(
				`${
					yes
						? "Aha! Extra biscuits for the crystal ball."
						: "You stumped me. My crystal ball needs a nap."
				} Play again?`,
			);
		}
		const history = [
			...this.history,
			{ question: this.question, answer: input },
		];
		const final = history.length >= 9;
		const controller = new AbortController();
		this.pending = controller;
		let line = "";
		try {
			line = (await brain(history, final, controller.signal)).trim();
		} catch {
			/* fallback below */
		}
		if (controller.signal.aborted) return "";
		if (
			!line ||
			line.length > 110 ||
			/[<>\n]/.test(line) ||
			history.some((p) => p.question.toLowerCase() === line.toLowerCase()) ||
			(final && line.includes("?"))
		)
			line = await offline(history, true, controller.signal);
		if (controller.signal.aborted) return "";
		this.history = history;
		if (line.endsWith("?") && !final) {
			this.question = line;
			return this.say(line);
		}
		this.phase = "guess";
		return this.say(`The fog is lifting. Is it ${line.replace(/[?.]+$/, "")}?`);
	}
}
