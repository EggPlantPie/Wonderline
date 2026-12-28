# Wonderline
A phone arcade for fictional AI characters. Version 0.5.2 is a Phase 1 prototype. Extension 101 is playable offline. No production phone service is connected.

## Voice options
Calling is disabled by default. All phone modes need a hosted server, a voice number and approved provider access. Trial access to bidirectional Media Streams is unverified.

| VOICE_TRANSPORT | Phone experience |
| --- | --- |
| streams (default) | Twilio Media Streams with OpenAI transcription, the text game and speech synthesis |
| agent-connect | [Twilio Agent Connect](https://github.com/twilio/twilio-agent-connect-typescript) with Media Streams and native GPT Realtime 2.1 Mini speech |
| relay | Twilio ConversationRelay with the text game |

Run `npm run test:agent` after `npm ci` to exercise the Agent Connect SDK locally with simulated calls. See [phone setup](DEPLOYMENT.md#twilio-agent-connect) for the opt-in switch. The browser test connects separately to OpenAI.

## Try Pip
Download the Wonderline-rehearsal artifact from a successful [Verify run](https://github.com/EggPlantPie/Wonderline/actions/workflows/check.yml) and unzip it, or build locally. Open the generated Try-Wonderline.html in a browser and tap Play 101. Pick one of the twelve sample answers. Answer yes, no or not sure. Try typing switchboard, 101 and goodbye. The offline game uses a small decision table. Freeform inference requires live model configuration.

## Develop
Use Node 24. Run `npm ci`, `npm run check`, `npm test`, then `npm start`. The server builds the standalone rehearsal and browser module at startup and listens on port 3000. No credentials needed. Use `npm run build` to regenerate both without starting a server. Never edit generated files.

See [setup and approvals](DEPLOYMENT.md), [costs](COSTS.md), [testing](TESTING.md), [architecture](ARCHITECTURE.md), [product](PRODUCT.md), [delivery plan](ROADMAP.md) and [competition](HACKATHON.md).

## Licence
[MIT](LICENSE)

## Browser voice
Open /voice-test on HTTPS for a free three-second microphone and speaker check. It works without credentials or a telephone number. Authenticated testing uses OpenAI Realtime 2.1 Mini with the Marin voice at 24 kHz. Sign in with the admin password (10 characters minimum). On a private device, you can choose **Remember me for 7 days** for both private test pages. Sign in and confirm each paid browser test. OpenAI charges for usage. See [browser setup](DEPLOYMENT.md#browser-voice-without-twilio). Never enter an API key into Wonderline.
