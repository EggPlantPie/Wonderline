# Founder checklist for the first call
Deploy with calls disabled first. Do not send credentials in chat.

1. Check [trial restrictions](https://www.twilio.com/docs/usage/trials) and [active numbers](https://console.twilio.com/us1/develop/phone-numbers/manage/incoming) for an assigned voice number, permitted countries, verified test handset and bidirectional [Media Streams](https://www.twilio.com/docs/voice/media-streams) access. No Relay upgrade is required by this implementation. If Streams is unavailable, keep testing offline until access is approved.
2. Confirm the country of the test handset and preferred number. Compare [Twilio pricing](https://www.twilio.com/en-us/voice/pricing/au), [hosting](https://railway.com/pricing) and [model pricing](https://openai.com/api/pricing/). Approve a specific quote, processing of adult test speech and one number before activation.
3. Use the public repository for reviewed changes. Keep all secrets and real numbers out of Git. Grant the GitHub integration access only to the chosen repository.
4. Sign in to [Railway](https://railway.com/dashboard), [Twilio](https://console.twilio.com/) and [OpenAI](https://platform.openai.com/api-keys). Use project-specific credentials and provider alerts. Complete identity, local number documentation and billing only as approved. Verify your destination in [Twilio Verified Caller IDs](https://console.twilio.com/us1/develop/phone-numbers/manage/verified) and confirm control of the handset.
5. After approval, connect Railway to the approved main branch, enable Wait for CI, one always-on replica and a volume at /data. Generate a Railway domain. Use the Variables panel for .env.example values. Set DB_PATH=/data/wonderline.sqlite, PUBLIC_URL to the HTTPS origin without a trailing slash, ADMIN_TOKEN to a password-manager-generated random secret of at least 10 characters, and the account SID, auth token and OpenAI project key from provider consoles. Use E.164 numbers including +, comma-separated without spaces in VERIFIED_NUMBERS. Only include manually verified consenting adults. Set the reservation rate after pricing. Leave calling disabled.
6. Verify /health and /version. Confirm /version shows streams and callingEnabled false. Set VOICE_TRANSPORT=streams and VOICE_LINES=24. Confirm access to gpt-4o-mini-transcribe, gpt-4o-mini-tts and the configured text model. No Relay onboarding is needed. To test Relay later, complete its onboarding, review pricing and change VOICE_TRANSPORT to relay. Set the approved number's incoming voice webhook to POST https://YOUR-HOST/voice. Disable recordings and unnecessary logging, restrict geographic permissions, and review provider retention. Enable CALLS_ENABLED=true only for the approved test window. Follow TESTING.md.

## Twilio Agent Connect
This mode uses the official [TypeScript SDK](https://github.com/twilio/twilio-agent-connect-typescript) with its OpenAI Realtime provider over bidirectional [Media Streams](https://www.twilio.com/docs/voice/media-streams). It works independently of ConversationRelay and uses the same signed phone webhooks and caller restrictions as the default mode.

1. Run `npm ci` and `npm run test:agent` locally. No service credentials are needed for these simulated calls.
2. With CALLS_ENABLED=false, set VOICE_TRANSPORT=agent-connect. Deploy and check /version for transport agent-connect and callingEnabled false. The private phone panel shows the selected mode. The browser voice test remains separate.
3. Before live testing, confirm Twilio account eligibility for bidirectional Media Streams and access to gpt-realtime-2.1-mini in the OpenAI project. Follow the first-call checklist above, keeping VOICE_TRANSPORT=agent-connect. Add TWILIO_API_KEY (the SK key SID) and TWILIO_API_SECRET from [Twilio API keys](https://www.twilio.com/docs/iam/api-keys) as host secrets alongside TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_NUMBER. TAC requires this pair for configuration. The auth token still validates signatures. Never send credentials through chat or source control.
4. Review carrier, Streams and model rates, adjust the reservation and confirm budget approval. Set the number’s inbound voice webhook to HTTPS POST /voice on the service. The app generates the WebSocket path. No separate public TAC server, Memory store or Orchestrator configuration is needed.
5. Enable calls only for an approved test. Try 101 by voice and keypad and test an interruption, then say goodbye. Check the approved outbound flow separately. Disable calls immediately afterwards. To restore the earlier phone path, set VOICE_TRANSPORT=streams and redeploy with calls disabled.

## Mobile iteration after setup
From Codex Cloud on iPhone, request the change, review the diff and passing Verify workflow in GitHub, then merge to main. Require review and checks where available. Railway should wait for CI, build using railway.toml, and pass /health before serving traffic. Compare /version.commit with the GitHub commit, inspect Railway → service → Deployments → logs, then dial the same number. No laptop tunnel. The version timestamp is process startup. Feedback capture and end-to-end rollout verification remain pending.

## Admin sessions
A longer random password is recommended. Existing passwords still work. To change the password, deploy 0.4.1 or newer first, then set ADMIN_TOKEN privately in Railway and redeploy. Avoid the sk- prefix reserved for provider keys. A password change invalidates earlier sign-ins. Use **Sign out** to revoke the current session. Recheck the minimum password length before rolling back to an older build.

## Stop and roll back
Disable the number webhook or stop the service for immediate containment. Set CALLS_ENABLED=false and redeploy. End active calls in Twilio. In Railway Deployments select the previous known-good build and roll back. Verify health, commit and settings. Revert the offending merge via a reviewed PR before the next deployment. Preserve the database and budget history. Back up before schema changes.

## Browser voice without Twilio

1. Merge the reviewed PR after Verify passes. Once Railway serves v0.4.1 or newer, open /voice-test directly in Safari or Chrome. Tap **Check mic & speaker · Free**, allow the microphone and say a short sentence. Listen for playback. No secrets, persistent storage or paid providers are required.
2. For a paid session, review [OpenAI pricing](https://openai.com/api/pricing/) and the [usage dashboard](https://platform.openai.com/usage). Confirm access to gpt-realtime-2.1-mini. Leave BROWSER_VOICE_MODEL unset to use the default. If previously pinned to gpt-realtime-mini, update the setting before deploying. The standard path requires gpt-4o-mini-transcribe, gpt-4.1-mini and gpt-4o-mini-tts. Get approval before allowing spend or sharing audio. Use one replica with a persistent Railway volume mounted at /data. Review its cost before provisioning.
3. In the Railway service Variables panel set the following together. Generate a new random password of at least 10 characters in your password manager for ADMIN_TOKEN. Keep both credentials in server secrets. Use the Railway-generated HTTPS domain or explicitly set PUBLIC_URL to your exact HTTPS origin without a trailing slash.

| Variable | Setting |
| --- | --- |
| CALLS_ENABLED | false |
| BROWSER_VOICE_ENABLED | true |
| BROWSER_VOICE_MODEL | gpt-realtime-2.1-mini (default) or standard to restore the earlier voice |
| DB_PATH | /data/wonderline.sqlite |
| OPENAI_API_KEY | Dedicated project key |
| ADMIN_TOKEN | Separate random password |

4. Deploy, refresh /voice-test, wear headphones and sign in with the admin password. Select **Remember me for 7 days** only on a private device. Leave it unchecked for access on this page for up to an hour. Check the voice shown. Tap **Start paid voice test** and confirm. Browser testing has no session quota or app spending ceiling. OpenAI charges for usage. Individual tests still use the configured duration and reply limits. Answer Pip aloud, interrupt once and tap **End test**. Check provider usage. Disable BROWSER_VOICE_ENABLED and redeploy after the test. This does not change telephone access.

If the test disconnects, check the deployed version, origin and OpenAI project permissions before retrying. Never paste keys, audio or real caller data in an issue.

For a Realtime disconnect, check Railway runtime logs for `browser_voice_end` near the test time. Entries include the setup or active stage, the side that closed and protocol codes when available. They omit audio, transcripts, credentials and provider message text.
