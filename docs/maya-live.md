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
  - When a call ends for any reason, it waits for the child's last words and checks them all before it closes. It waits 20 seconds when the child hung up, the line dropped or the worker is stopping, or when the child spoke and the words have not come yet. Otherwise it waits at least 6 seconds. A quiet voice counts too, and so do words that arrive while it waits. If the child speaks while the last checks run, the wait starts again. After 25 seconds it stops listening and finishes the checks it has, so the whole step takes at most about 45 seconds. A child who hangs up does not have to wait for it.
  - Words that are not checked yet are saved with the call, in full, within a second of arriving, even while the child is still in the middle of a sentence. If the worker stops, the next worker holds money for the call, then checks them, with the lines before them, before Maya speaks. It already listens to the child while it does this.
  - If a call ends with words nobody could check, it is flagged so that a person reads it. Only lines made of numbers and plain sum words are left out. This does not depend on the list of worrying words. If no worker returns, the regular clean-up of abandoned calls does the same.
  - A flag is saved and sent as soon as it is found, even if the lesson has not started or another worker has taken over. A flag can only go up. If another worker has taken over, the old worker also saves the words a person must read, with the three lines before them, in `maya_calls.late_words`, and the call's admin page shows them. What the child says after the first flag is kept and checked too.
  - The reader never gets the child's saved name.
- **Math:** every sentence is checked, except greetings, patient words and a plain question about how the child got their own number. The checker (`src/lib/maya-live-math.ts`) gets the question, the fresh question, their steps and the last lines of the call. It works out what the child was answering and whether Maya judged it right, so a right step or another right sum is not measured against the whole question. If words the child said earlier arrive after Maya's sentence, that sentence is checked again with them in place. If it looks wrong, a second check runs. If both say it is wrong, Maya corrects herself out loud, without giving away an answer the child is still looking for, and `maya.wrong_math` is recorded. If Maya is silenced or already correcting something at that moment, she says the correction as soon as she can, and a line that drops does not lose it. She is asked to start the correction with "Actually", so the worker can tell it from the rest of what she was saying. A correction counts only when she finishes the sentence. If it has not come 4 seconds after the last sound, or 10 seconds after the request, she is asked once more. It must say the same sum with the right number, or take back that sentence, so an unrelated "Actually" or another sum with the same number does not count. One sentence corrects one mistake. Checks that have not answered yet, and finished sentences that are still waiting for the child's words, are saved with the call. A new worker runs them once money is held for the call, and not at all if that money is refused. It also asks Maya to put right any recent wrong sentence, and does not treat an unchecked one as true. If they disagree, it is recorded as `unread_math`. The call does not close on her goodbye until these checks and corrections are done, which can take up to 19 seconds when a check is slow. A sentence the child heard only part of is saved with "…" where the sound was cut, and is recorded as `unread_math` if it was about the math.
- **Help:** an answer is "on their own" only when everything Maya said before it was plainly neutral: greetings, patience, the question read out, or asking what they think. `src/lib/maya/neutral-talk.ts` holds the words that are allowed, and any other word or number counts as help. The same rule covers the fresh question at the end, which counts only the child's first clear answer. "22 or 23" and "23, not 24" are not clear answers. A child can get too little credit this way but not too much.
- **Turn taking:** 120 ms of the child's voice silences Maya. The order of what each side said comes from the times GPT-Live gives its words, not from how loud the sound was or when the words arrived. This decides whether two short answers are one number, and whether a hint came before an answer. If Maya began a sentence between the two halves of a number, they count as two answers, so a child can get too little credit but never too much.
- **Limits:** the call length, weekly minutes and spend caps are the same as for classic calls. The money for each minute is reserved before the last minute is settled. If the money runs out, or nobody can tell within 8 seconds, Maya stops, the last words are checked, and the call closes as out of time. The money for those last seconds, a safety message and the last checks is reserved too, minute by minute, until the voice stops. An earlier reservation that is stuck does not hold this up. A safety message or closing line waits at most 1 second for its reservation, because a child must not wait for our bookkeeping. If the ledger answers nothing at all, the voice can stay open for up to about 45 seconds so that the child's last words are still checked. A money check that never answers cannot keep a call open. Live calls are metered at `LIVE_USD_PER_MINUTE`, which covers the voice and the checks.

## What we record

Our database keeps the call as text, with a report of timed events in `trace.live`. No audio is saved. LiveKit recording and session insights stay off, and the voice kit's logs leave out spoken words.

- **Admin, Maya calls:** 30 days of speed, math, teaching and problem numbers, how late the child's words reach the safety check, and the calls to read first.
- **Admin, one call:** speed, each moment worth reading, the text and the board replay.
- **Sentry:** `maya.live_report` with numbers only, plus `maya.wrong_math` and voice service failures.

## Practise a call

```sh
node --conditions=react-server worker/maya-voice/rehearse.mjs --credits-checked
```

This runs four spoken calls through LiveKit, two at a time, with a computer voice on macOS. Four at once made the child's words arrive 5 to 20 seconds late on LiveKit's Build plan, against 2 seconds for one call, so raise that plan's limit before many families call at the same time. It spends LiveKit credits, needs the `LIVEKIT_*` keys and `MAYA_VOICE_PRIVACY_CONFIRMED`, and writes `traces/maya-live/live-rehearsal.json`, which git ignores. It exits with 1 if a call does not end as planned. Add `--room` to run the real call job in a real LiveKit room, with results in `live-rehearsal-room.json`, or `--only=safety` for one call. It does not test a real child's voice or a phone speaker.
