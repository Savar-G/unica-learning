# Live voice calls with Maya

A voice call runs on one of two engines. The worker picks the engine when the call starts.

| Engine | Used for | How Maya speaks |
|---|---|---|
| `live` (default) | Questions Maya can tutor, when `MAYA_TTS=inference` | GPT-Live listens and speaks. Checks run while she talks. |
| `classic` | All other questions, and every call when `MAYA_VOICE_ENGINE=classic` | Speech to text, a checked reply, then text to speech. |

To go back to the old calls, set `MAYA_VOICE_ENGINE=classic` on the worker and restart it. A call that has started keeps its engine.

## What checks a live call

- **Safety:** a reader model checks everything the child says, with the few lines before it. A word list also silences Maya as soon as a worrying phrase appears.
  - Maya stays silent until every worrying line is cleared.
  - If the reader finds a concern, the worker plays the fixed safety message, flags the call and alerts the team.
  - If the reader fails twice, the worker treats a worrying phrase as a concern. For any other words, it ends the call as a technical problem.
  - When the child hangs up, the call waits for the last words to be checked before it closes. If a concern arrives later, the call is still flagged.
- **Math:** each sentence with a number, or that judges the child's answer, is checked. If it looks wrong, a second check runs. If both say it is wrong, Maya corrects herself out loud and `maya.wrong_math` is recorded. If they disagree, it is recorded as `unread_math`. Maya finishes these checks before she says goodbye.
- **Turn taking:** 120 ms of the child's voice silences Maya.
- **Limits:** the call length, weekly minutes and spend caps are the same as for classic calls. The money is reserved before the voice opens. Live calls are metered at `LIVE_USD_PER_MINUTE`, which covers the voice and the checks.

## What we record

Our database keeps the call as text, with a report of timed events in `trace.live`. No audio is saved. LiveKit recording and session insights stay off, and the voice kit's logs leave out spoken words.

- **Admin, Maya calls:** 30 days of speed, math, teaching and problem numbers, how late the child's words reach the safety check, and the calls to read first.
- **Admin, one call:** speed, each moment worth reading, the text and the board replay.
- **Sentry:** `maya.live_report` with numbers only, plus `maya.wrong_math` and voice service failures.

## Practise a call

```sh
node --conditions=react-server worker/maya-voice/rehearse.mjs --credits-checked
```

This runs four spoken calls through LiveKit with a computer voice on macOS. It spends LiveKit credits, needs the `LIVEKIT_*` keys and `MAYA_VOICE_PRIVACY_CONFIRMED`, and writes `traces/maya-live/live-rehearsal.json`, which git ignores. It exits with 1 if a call does not end as planned. Add `--room` to run the real call job in a real LiveKit room, with results in `live-rehearsal-room.json`, or `--only=safety` for one call. It does not test a real child's voice or a phone speaker.
