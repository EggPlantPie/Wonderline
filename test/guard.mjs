// Never inherit production credentials or connect to a paid API in this suite.
import { Socket } from "node:net";

for (const key of Object.keys(process.env)) {
	if (
		/^(TWILIO_|OPENAI_|BROWSER_VOICE_ENABLED|CALLS_ENABLED|ADMIN_TOKEN|VERIFIED_NUMBERS|DB_PATH)/.test(
			key,
		)
	)
		delete process.env[key];
}
const connect = Socket.prototype.connect;
Socket.prototype.connect = function (...args) {
	const options = Array.isArray(args[0]) ? args[0][0] : args[0];
	if (options?.host !== "127.0.0.1") throw Error("Tests only allow loopback");
	return connect.apply(this, args);
};
