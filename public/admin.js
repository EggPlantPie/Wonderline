// Both private test pages use a server-managed cookie. Never store the password.
export function setupAdmin(onChange) {
	const root = document.getElementById("admin");
	root.innerHTML = `
 <form id="signin" hidden>
 <label>Admin password
 <input type="password" id="access" minlength="10" autocomplete="current-password" required placeholder="At least 10 characters"></label>
 <label id="remember-label"><input type="checkbox" id="remember">Remember me for 7 days</label>
 <small>Use only on a private device. Never enter an OpenAI key.</small>
 <button type="submit" id="login" disabled>Sign in</button>
 </form>
 <p id="admin-status" role="status">Checking sign-in…</p>
 <button id="forget" hidden>Sign out</button>`;
	const el = (id) => root.querySelector(`#${id}`);
	const input = el("access");
	const message = el("admin-status");
	const remember = el("remember");
	let signedIn = false;
	let temporary;
	function headers() {
		return temporary ? { "X-Wonderline-Session": temporary } : {};
	}
	function display(ok, text) {
		signedIn = ok;
		if (!ok) temporary = undefined;
		input.value = "";
		remember.checked = false;
		el("signin").hidden = ok;
		el("login").disabled = false;
		remember.disabled = false;
		el("forget").hidden = !ok;
		message.textContent = text;
		onChange(ok);
	}
	function request(path, body = {}) {
		return fetch(path, {
			method: "POST",
			headers: { "Content-Type": "application/json", ...headers() },
			body: JSON.stringify(body),
		});
	}
	async function restore() {
		try {
			const response = await request("/session/status");
			display(response.ok, response.ok ? "Signed in on this browser." : "");
		} catch {
			display(false, "Couldn’t check sign-in. Please try again.");
		}
	}
	el("signin").onsubmit = async (event) => {
		event.preventDefault();
		if (el("login").disabled) return;
		const password = input.value;
		if (
			Array.from(password.trim()).length < 10 ||
			password.trim().startsWith("sk-")
		) {
			display(false, "Use your admin password with at least 10 characters.");
			input.focus();
			return;
		}
		el("login").disabled = true;
		remember.disabled = true;
		input.value = "";
		message.textContent = "Signing in…";
		try {
			const response = await request("/session", {
				password,
				remember: remember.checked,
			});
			if (response.status === 429)
				return display(false, "Too many tries. Wait a minute and try again.");
			if (!response.ok)
				return display(false, "Sign-in failed. Check your admin password.");
			temporary = response.headers.get("X-Wonderline-Session") || undefined;
			if (!(await request("/session/status")).ok)
				return display(false, "Allow cookies for this site and try again.");
			display(
				true,
				remember.checked
					? "Remembered for 7 days on this browser."
					: "Signed in on this page for up to an hour.",
			);
		} catch {
			display(false, "Couldn’t sign in. Please try again.");
		}
	};
	el("forget").onclick = async () => {
		el("forget").disabled = true;
		try {
			if (!(await request("/session/logout")).ok) throw Error();
			display(false, "Signed out on this browser.");
		} catch {
			message.textContent = "Couldn’t sign out. Try again.";
		} finally {
			el("forget").disabled = false;
		}
	};
	restore();
	window.addEventListener("pageshow", (event) => {
		if (event.persisted) restore();
	});
	return {
		headers,
		get temporary() {
			return temporary;
		},
		get signedIn() {
			return signedIn;
		},
		expired() {
			display(false, "Please sign in again.");
		},
	};
}
