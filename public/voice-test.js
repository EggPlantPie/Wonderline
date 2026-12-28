const el = (id) => document.getElementById(id);
const state = el("state");
const access = el("access");
let active;
let charge;
let limit;
fetch("/voice-status")
	.then((response) => response.json())
	.then((info) => {
		limit = info.minutes;
		charge = `Up to ${info.minutes} minutes. Estimated budget reservation US$${(info.cents / 100).toFixed(2)}. Actual OpenAI charges vary.`;
		el("notice").textContent = info.available
			? charge
			: "OpenAI voice is off. You can still check your sound or play the text game.";
		el("private").hidden = !info.available;
	})
	.catch(() => {
		el("notice").textContent = "Couldn’t check the server. Try again later.";
	});

function stopMic(session) {
	for (const track of session.stream?.getTracks() ?? []) track.stop();
	session.capture?.disconnect();
}
function clear(session) {
	for (const source of session.sources) source.stop();
	session.sources.clear();
	session.next = 0;
}
function finish(message) {
	if (!active) return;
	const session = active;
	active = null;
	clearTimeout(session.timeout);
	stopMic(session);
	clear(session);
	session.socket?.close();
	session.context?.close();
	state.textContent = message;
	el("level").value = 0;
	el("stop").hidden = true;
	el("check").disabled = false;
	el("start").disabled = false;
}
function play(session, bytes) {
	const context = session.context;
	const buffer = context.createBuffer(1, bytes.length, 8000);
	const channel = buffer.getChannelData(0);
	for (let i = 0; i < bytes.length; i++) {
		const x = bytes[i] ^ 255;
		const magnitude = (((x & 15) * 8 + 132) << ((x >> 4) & 7)) - 132;
		channel[i] = (x & 128 ? -magnitude : magnitude) / 32768;
	}
	const source = context.createBufferSource();
	session.sources.add(source);
	source.buffer = buffer;
	source.connect(context.destination);
	source.onended = () => session.sources.delete(source);
	const start = Math.max(session.next, context.currentTime + 0.03);
	source.start(start);
	session.next = start + buffer.duration;
	return source;
}
function connect(session, token) {
	const socket = new WebSocket(`wss://${location.host}/browser-voice`);
	session.socket = socket;
	socket.binaryType = "arraybuffer";
	state.textContent = "Connecting to Pip…";
	socket.onopen = () => {
		if (session === active)
			socket.send(JSON.stringify({ token, confirm: true }));
		token = "";
	};
	socket.onmessage = ({ data }) => {
		if (active !== session) return;
		if (data === "ready") {
			session.ready = true;
			state.textContent =
				"Mic live · Let Pip ask a question, then answer aloud.";
		} else if (data === "clear") clear(session);
		else if (data instanceof ArrayBuffer) play(session, new Uint8Array(data));
	};
	socket.onclose = ({ code }) => {
		if (active !== session) return;
		finish(
			{
				1000: "Voice test ended.",
				4401: "Check your admin token.",
				4429: "Session or usage limit reached.",
				4408: "Time limit reached.",
			}[code] ??
				"Voice disconnected. Check the network and OpenAI configuration.",
		);
	};
}
async function begin(paid) {
	if (active) return;
	const token = paid ? access.value.trim() : "";
	if (paid) {
		if (token.length < 32 || token.startsWith("sk-")) {
			access.value = "";
			access.focus();
			access.placeholder = "Use your admin token (32+ characters)";
			return;
		}
		if (!confirm(`${charge} Send microphone audio to OpenAI and start now?`))
			return;
		access.value = "";
	}
	const session = { sources: new Set(), next: 0 };
	active = session;
	el("check").disabled = true;
	el("start").disabled = true;
	el("stop").hidden = false;
	el("stop").scrollIntoView({ block: "nearest" });
	state.textContent = "Waiting for microphone access…";
	session.timeout = setTimeout(() => {
		if (active === session) finish("Microphone setup timed out.");
	}, 30000);
	try {
		const context = new AudioContext();
		session.context = context;
		await context.resume();
		if (active !== session) return;
		await context.audioWorklet.addModule("/capture.js");
		if (active !== session) return;
		session.stream = await navigator.mediaDevices.getUserMedia({
			audio: {
				channelCount: 1,
				echoCancellation: true,
				noiseSuppression: true,
			},
		});
		if (session !== active) {
			stopMic(session);
			return;
		}
		const mic = context.createMediaStreamSource(session.stream);
		const capture = new AudioWorkletNode(context, "phone-capture");
		session.capture = capture;
		mic.connect(capture);
		capture.connect(context.destination);
		const sample = paid ? null : new Uint8Array(24000);
		let offset = 0;
		capture.port.onmessage = ({ data: { frame, peak } }) => {
			if (active !== session) return;
			el("level").value = Math.min(1, peak * 4);
			if (sample) {
				if (offset === sample.length) return;
				sample.set(frame, offset);
				offset += frame.length;
				if (offset === sample.length) {
					stopMic(session);
					state.textContent = "Playing your three seconds back…";
					play(session, sample).onended = () => {
						if (active === session)
							finish("Check complete. Did you hear yourself?");
					};
				}
			} else if (session.ready && session.socket.readyState === 1) {
				if (session.socket.bufferedAmount > 32000)
					return finish("Network too slow. Try again.");
				session.socket.send(frame);
			}
		};
		clearTimeout(session.timeout);
		if (paid) {
			session.timeout = setTimeout(() => {
				if (active === session) finish("Voice session timed out.");
			}, limit * 60000);
			connect(session, token);
		} else {
			state.textContent = "Speak now · 3 seconds";
			session.timeout = setTimeout(() => {
				if (active === session) finish("Check interrupted. Please try again.");
			}, 12000);
		}
	} catch {
		if (active === session)
			finish(
				"Couldn’t access audio. Allow the microphone and try again in Safari or Chrome.",
			);
	}
}
el("check").onclick = () => begin(false);
el("start").onclick = () => begin(true);
el("stop").onclick = () => finish("Test stopped. Microphone off.");
window.addEventListener("pagehide", () => finish("Test stopped."));
document.addEventListener("visibilitychange", () => {
	if (document.hidden) finish("Test stopped. Microphone off.");
});
