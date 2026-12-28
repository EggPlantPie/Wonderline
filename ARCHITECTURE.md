# Architecture
One Node 24 process on a persistent volume. Signed Twilio webhooks select a game and return Connect/Stream or Connect/ConversationRelay TwiML. A signed WebSocket carries speech, interrupts and keypad events. Game state lives in memory, keyed by call SID. Only budget reservations and pseudonymous diagnostics belong in SQLite. The model proposes dialogue. The engine owns transitions, endings and limits.

## Call path
1. Twilio posts to /voice. Validate its signature against the configured public HTTPS origin and exact path, then check account, direction, number, caller and budget.
2. A private outbound request instead uses a bearer token, explicit confirmation and an index into a server-side list. The Twilio REST client receives the verified destination. A signed /answer/{ticket} callback must match its SID.
3. TwiML connects to wss on /streams/{ticket} by default or /relay/{ticket} when explicitly selected. Validate the upgrade signature using the HTTPS handshake URL and require a matching setup SID. Verify this URL convention and proxy handling with Twilio before launch. Each random ticket maps to a single active socket. Only Relay supports reconnection here. Reconnection repeats the current line within a 15-second grace period.
4. Final prompts and DTMF reach Game. Interrupts cancel pending inference. The OpenAI adapter sends bounded clue history with storage disabled, times out after 4.5 seconds and falls back to the offline deck. Responses are short, buffered text. Test real latency before considering streaming.
5. End events or duration timers close the active sockets. TwiML ends with Hangup. Outbound calls also have a provider time limit. Verify inbound termination and billing in staging.

## Media Streams
The start event must match the reserved account, call and mono 8 kHz mu-law format before opening an OpenAI connection. Realtime transcription receives the inbound audio in memory. Server voice detection clears Twilio playback and aborts stale generation on interruption. Completed transcripts are matched to speech start IDs. Keypad events invalidate pending speech. The same Game and Brain run for both transports.

OpenAI speech synthesis reads the game line. The server converts streaming 24 kHz PCM into 8 kHz G.711 mu-law for Twilio. A provider error, stalled setup, stream loss or exhausted voice limit ends the call. Redial after a disconnect. No automatic switch to a second billable provider.

## Boundaries
Only 101 is wired. Add an experience registry behind Game for Phase 3, keyed by extension, aliases and optional destination number. Reuse the transport and budget. Keep one replica. Restarts lose games and retain volume-backed reservations. The app does not persist dialogue, audio or raw numbers. SQLite stores inbound SIDs or random IDs, keyed caller hashes, timestamps and reservations. Entries older than 32 days are purged on admission attempts. Stop the service and remove the relevant rows or volume for deletion, considering backups and budget reset. Review Twilio and OpenAI retention separately. Caller ID can be spoofed. Never treat it as admin authentication.

## Browser voice
The free device check buffers three seconds of 8 kHz mu-law on the client only. Paid browser sessions use a separate same-origin WebSocket. The first message authenticates and confirms the session. A SQLite reservation precedes any provider request. An AudioWorklet sends 20 ms binary frames and Web Audio plays the replies. The same speech, interruption and game logic runs on the server as for Media Streams. No browser credentials travel in URLs. No provider keys travel to the browser.
