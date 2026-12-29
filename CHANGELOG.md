# Unreleased
- Start browser Realtime rounds and replays with a category question.
- Let browser Realtime Pip guess when confident, with 20 questions as the ceiling. Phone limits are unchanged.
- Give browser Realtime Pip a dry sense of humour, a silent crystal ball rival and distinct opening, reveal and replay dialogue.

# 0.5.8 · Longer browser voice tests
- Increase the browser Realtime session limit from two to six minutes.

# 0.5.7 · Keep the screen awake during browser voice tests
- Request a screen wake lock while a paid browser voice test is active. Release it when the test ends.

# 0.5.6 · Browser Mindreader clues
- Raise the browser round maximum to 20 clue questions with the existing two-minute timer. Prompt Pip to separate plausible answers, handle uncertainty and repeat unclear questions without advancing the count.

# 0.5.5 · Two-minute browser Realtime tests
- Replace the Realtime browser reply-count cap with a two-minute session timer. Allow replay within that time.

# 0.5.4 · Browser reply length
- Use the model’s output limit for browser Realtime replies after production attempts ended with `max_output_tokens`. Keep the short-dialogue prompts and per-test limits.

# 0.5.3 · Browser voice diagnostics
- Record safe Realtime disconnect diagnostics, including client and upstream WebSocket close codes, upstream handshake HTTP status and known OpenAI error codes.

# 0.5.2 · Browser test admission
- Start browser voice tests after sign-in and confirmation, without hourly, daily, monthly or concurrent session quotas. Phone limits and per-test browser duration and reply caps still apply.

# 0.5.1 · Browser voice limits
- Distinguish a session reply cap from a denied reservation. Show the configured reply cap in the free, authenticated allowance check.

# 0.5.0 · Optional Twilio Agent Connect
- Add an opt-in phone path with the Twilio Agent Connect TypeScript SDK, Media Streams and GPT Realtime 2.1 Mini. Keep the default phone and browser settings.
- Share the Realtime Mindreader game rules and add loopback tests for signed calls, interruptions, caller controls and limits. Live phone access, cost and quality remain unverified.

# 0.4.1 · Admin sign-in
- Accept admin passwords of 10 or more characters and rate-limit failed password attempts.
- Add optional seven-day sign-in and sign-out across private tests. Unchecked sign-ins stay in page memory for up to one hour. Paid actions still require confirmation.

# 0.4.0 · Realtime 2.1 Mini browser experiment
- Default to gpt-realtime-2.1-mini with minimal reasoning effort and native 24 kHz speech from Marin for authenticated browser tests. Keep the standard pipeline selectable and leave Twilio and local checks unchanged.
- Add an authenticated allowance check, reject stale model confirmations and test the Realtime session with a loopback provider. Live voice quality and access still need testing.

# 0.3.0 · Browser voice test
- Check your microphone and speaker locally, or use a protected OpenAI voice session after setup. Telephone testing stays independent.

# 0.2.0 · Media Streams
- View server status, build version and calling availability under Private phone tests. Download the offline rehearsal from a passing GitHub build.
- Mindreader can now use Twilio Media Streams without ConversationRelay. The same switchboard, outbound controls and game rules apply.
- Added streaming transcription and playback, interruption handling and a voice line limit. Relay remains selectable.
- Simulated only. No live trial access, real audio quality, deployment or pricing verified.

# 0.1.0 · Workspace prototype
- Try Pip Quill in a free text rehearsal with twelve possible answers.
- Route extension 101 through a simulated phone switchboard, replay or leave.
- Added restricted inbound and outbound integration code, reservation limits, health and version checks, and a CI workflow. Live service pending approval and verification.
