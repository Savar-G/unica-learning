# Live voice calls with Maya

A voice call runs on one of two engines. The worker picks the engine when the call starts.

| Engine | Used for | How Maya speaks |
|---|---|---|
| `live` (default) | Questions Maya can tutor, when `MAYA_TTS=inference` | GPT-Live listens and speaks. Checks run while she talks. |
| `classic` | All other questions, and every call when `MAYA_VOICE_ENGINE=classic` | Speech to text, a checked reply, then text to speech. |

To go back to the old calls, set `MAYA_VOICE_ENGINE=classic` on the worker and restart it. A call that has started keeps its engine.

## What checks a live call

- **Safety:** a word list silences Maya as soon as a worrying phrase appears. A reader model then decides. If it is a concern, or the reader fails, the worker plays the fixed safety message and ends the call.
- **Math:** each sentence with a number is checked. Wrong math makes Maya correct herself out loud and records `maya.wrong_math`.
- **Turn taking:** 120 ms of the child's voice silences Maya.
- **Limits:** the call length, weekly minutes and spend caps are the same as for classic calls. Live calls are metered at `LIVE_USD_PER_MINUTE`.

## What we record

Our database keeps the call as text, with a report of timed events in `trace.live`. No audio is saved. LiveKit recording and session insights stay off.

- **Admin, Maya calls:** 30 days of speed, math, teaching and problem numbers, and the calls to read first.
- **Admin, one call:** speed, each moment worth reading, the text and the board replay.
- **Sentry:** `maya.live_report` with numbers only, plus `maya.wrong_math` and voice service failures.

## Practise a call

```sh
node --conditions=react-server worker/maya-voice/rehearse.mjs --credits-checked
```

This runs four spoken calls through LiveKit with a computer voice on macOS. It spends LiveKit credits, needs the `LIVEKIT_*` keys and `MAYA_VOICE_PRIVACY_CONFIRMED`, and writes `traces/maya-live/live-rehearsal.json`, which git ignores. It does not test a real child's voice, a phone speaker or a room connection.
