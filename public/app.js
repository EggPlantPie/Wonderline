import { Game } from "/game.js";

const el = (query) => document.querySelector(query);
const log = el("article");
const input = el("form input");
let game;
function add(line, mine = false) {
	const p = document.createElement("p");
	p.textContent = line;
	if (mine) p.className = "mine";
	log.append(p);
	log.scrollTop = log.scrollHeight;
}
function reset(direct) {
	game = new Game();
	log.replaceChildren();
	input.value = "";
	add(direct ? game.start() : game.last);
}
reset(false);
el("#reset").onclick = () => reset(false);
el("#start").onclick = () => reset(true);
async function turn(text) {
	if (game.phase === "end") return;
	add(text, true);
	input.value = "";
	const line = await game.turn(text);
	add(line || "Line closed. Tap Play 101 to start again.");
}
el("form").onsubmit = (e) => {
	e.preventDefault();
	turn(input.value);
};
for (const button of document.querySelectorAll("nav button"))
	button.onclick = () => turn(button.textContent);
if (el("#admin")) {
	let admin;
	const status = el("#status");
	const deploy = el("#deploy");
	async function checkServer() {
		try {
			const [health, version] = await Promise.all([
				fetch("/health"),
				fetch("/version"),
			]);
			if (!health.ok || !version.ok || !(await health.json()).ok) throw Error();
			const info = await version.json();
			const mode =
				info.transport === "agent-connect"
					? "Twilio Agent Connect · Media Streams"
					: info.transport === "relay"
						? "ConversationRelay"
						: "Media Streams";
			deploy.textContent = `Server healthy · v${info.version} · ${mode} · ${info.callingEnabled ? "Restricted calls enabled" : "Calls disabled"}`;
			if (/^[a-f0-9]{40}$/i.test(info.commit)) {
				const link = document.createElement("a");
				link.href = `https://github.com/EggPlantPie/Wonderline/commit/${info.commit}`;
				link.textContent = info.commit.slice(0, 7);
				deploy.append(" · ", link);
			}
			deploy.append(
				document.createElement("br"),
				`Started ${new Date(info.started).toLocaleString()}`,
			);
			el("#tools").hidden = info.callingEnabled !== true;
			if (info.callingEnabled === true) {
				const { setupAdmin } = await import("/admin.js");
				admin = setupAdmin((ok) => {
					el("#panel").hidden = true;
					status.textContent = "";
					select.replaceChildren();
					el("#dial").removeAttribute("href");
					if (ok) unlock();
				});
			}
		} catch {
			deploy.textContent =
				"Server check failed. You can still play the text rehearsal.";
		}
	}
	checkServer();
	const select = el("select");
	async function request(path, body) {
		const response = await fetch(path, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				...admin.headers(),
			},
			body: JSON.stringify(body),
		});
		if (response.status === 401) admin.expired();
		if (!response.ok) throw Error("Unavailable");
		return response.json();
	}
	async function unlock() {
		el("#panel").hidden = true;
		try {
			const data = await request("/admin", {});
			if (!admin.signedIn) return;
			select.replaceChildren(
				...data.destinations.map((n, i) => new Option(n, i)),
			);
			el("#dial").href = `tel:${data.from}`;
			status.textContent =
				"Reserved today " +
				data.reserved.minutes +
				" min · Month $" +
				(data.reserved.cents / 100).toFixed(2) +
				" estimated";
			el("#panel").hidden = false;
		} catch {
			status.textContent = "Phone tests disabled or sign-in failed.";
		}
	}
	el("#call").onclick = async () => {
		if (
			!confirm(
				"Place one paid Mindreader call to " +
					select.selectedOptions[0].text +
					" now?",
			)
		)
			return;
		el("#call").disabled = true;
		try {
			await request("/call", {
				confirm: true,
				index: Number(select.value),
				extension: "101",
			});
			status.textContent = "Call requested.";
		} catch {
			status.textContent =
				"Call not confirmed. Check limits and Twilio before retrying.";
		} finally {
			el("#call").disabled = false;
		}
	};
}
