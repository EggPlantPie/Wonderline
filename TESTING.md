# Acceptance
Run npm run check, npm run build and npm test on Node 24. Tests strip provider variables, block non-loopback TCP sockets, inject fake dialling and mock inference. Never use production fixtures. CI checks /health and /version, verifies outbound calling is disabled and uploads the standalone rehearsal.

## Offline transport coverage
Mock Twilio webhook signatures, bidirectional WebSockets, transcription and speech. Verify no Relay XML in Streams mode, audio conversion across split chunks, invalid call rejection before provider access, stale transcript suppression, keypad input, clear events, outbound direct selection, disconnects, provider errors and line limits. No acoustic quality or real account entitlement is inferred from these fixtures.

## Agent Connect
Run `npm run test:agent` for the real Twilio Agent Connect SDK with a local fake Twilio client and OpenAI socket. Check signed admission, spoken and keypad routing, direct outbound greetings, two-way audio, interruption and stale audio suppression, failed setup, duplicate starts, model failures, budget enforcement and teardown. No Twilio or OpenAI traffic is required.

For the first approved call, confirm the phone status shows Twilio Agent Connect, compare startup and interruption latency over a real phone, and check provider usage. Verify that 0 returns to the switchboard. The browser voice test alone cannot verify this phone path.

## Free rehearsal
Open Try-Wonderline.html. Key 101 as text or tap Play 101. Think of a cat. Answer consistently. Try nine uncertain answers, reject the guess and play again. Check switchboard, unknown extension and goodbye. No browser audio is requested.

## First approved live test
Use only an adult verified phone. Confirm approved costs, provider restrictions, consent and the running commit. Have a second person or the founder observe the call.
1. Dial the number. Check disclosure and select by speech. Return to switchboard and key 101. Try a descriptive clue, uncertainty, silence and interruption. Check for stale speech, duplicate questions, delay, correct counting, replay and immediate goodbye.
2. On iPhone Safari open the host, unlock Private phone tests, check the masked destination, select Call me and confirm once. Expect one call directly into Pip. Confirm cancellation sends no request.
3. Check denied signatures and unapproved callers with fixtures. Test socket loss (Streams ends, Relay allows reconnection), model timeout and termination at six minutes. Compare reservations and actual charges. Check logs for personal data. Disable calling afterward.
4. Verify a small approved merge and rollback from iPhone using the same number. Record commit, timings, outcome and sanitised faults. Do not retain audio or transcripts.

Pending checks include live provider signatures, voice latency, Safari, storage persistence, deployment gates, provider costs and all future experiences. No children in initial tests.

## Browser voice
Test the local mic check, cancellation, denied permission and playback on iPhone Safari over HTTPS. In disabled mode confirm no paid controls and no audio sent off-device. With mocks verify origin, authentication, consent, limits, bidirectional audio and shutdown. Confirm the page and consent dialog both show gpt-realtime-2.1-mini with Marin at 24 kHz. Check allowance before and after a session. Checking alone must leave the count unchanged and never open the mic. Test the standard fallback separately with mocks. After approval, test actual OpenAI responses with headphones, interrupt a prompt, then say goodbye. Confirm the microphone turns off and phone access stays disabled.

## Sign-in
Use isolated fixtures over HTTPS. Check both password boundaries (nine and ten characters), wrong passwords and the failed-attempt limit. With Remember me off, reload the page and expect a new login. With it on, restart the browser and check access on both private pages. Sign out, refresh and confirm that the private actions are locked. Verify expired and revoked sessions cannot check allowance or request calls. Signing in and out must leave reservations unchanged.

The free allowance check shows the configured reply cap. With MODEL_REQUESTS=1 in a fixture, Realtime plays its greeting and closes with the reply-limit message when the player answers. A denied reservation should show the session-unavailable message before any greeting.
