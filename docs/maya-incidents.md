# When Maya voice calls keep going wrong

A crash or a dropped voice connection already sends an alert and shows in `/admin/health`. This check finds trouble that sends no alert: calls that work, but badly, one after another. It reads a file on your computer. It sends nothing and changes nothing.

## 1. Run the check

Save the `maya.live_report` logs from Sentry as a JSON list, one row for each call, with these names: `timestamp`, `product_event`, `component`, `sentry.environment`, `sentry.release`, `callId`, `childTurns`, `replyMedianMs`, `unheard`, `modelErrors`, `wordsP95Ms`. Numbers must be numbers, not text. Keep the file out of the repo.

Each call counts once. If a call has more than one row, the latest row counts. A row without a valid `callId` is skipped, because it could be a repeat. The result shows how many rows were skipped.

```sh
npm run maya:incident -- <rows.json> --hours 24
```

| Result | Exit code | Meaning |
|---|---|---|
| Sustained trouble | 1 | At least 3 of 5 calls in a row were over the limit, and it has not recovered. |
| Recovered, or no sustained trouble | 0 | It recovers when at most 1 of the last 5 calls is over the limit. |
| Not enough calls | 2 | Fewer than 5 calls to judge. This does not mean healthy. Use a longer `--hours`. |

A file that cannot be read also gives exit code 2.

## 2. Confirm it

1. **Calls:** the check cannot tell families apart, so make sure the calls are not all from one home or from test families. Do not pick from the top of `/admin/maya`: that list puts safety calls first and can hide test families.
   - In your file, find the rows from "Began" to "last seen" that are over the limit for that signal.
   - Open `/admin/maya/<callId>` for each one.
   - To see if it is a test family, choose "Open the profile", then "Open" with the child's name. A test family has a "test" tag there. "Family call" on the call page does not rule out a test family.
   - Keep call IDs, names and what was said out of the incident report. Write only counts, times and releases.
2. **Stage:** find the part that is failing.

| Signal | Limit for one call | Look at |
|---|---|---|
| Slow answers | Half the answers take over 800 ms | The voice model, or the line to it |
| Missed replies | Maya asked a child to say it again | The microphone, the line, or hearing |
| Voice errors and retries | Any voice service error | The voice service: LiveKit and the model behind it |
| Late words | Slowest 5% take over 3 s | Speech to text, or too many calls at once. The safety check waits for these words. |

3. **Release:** compare the releases in the result. Each signal lists every release it measured, even a healthy one: `0 of 6` means 6 calls, none over the limit. If only the new one has trouble, suspect that release. If all have it, suspect the voice service. "Unknown" means that the worker had no commit in `MAYA_MONITORING_RELEASE`, or that the website closed the call.
4. **Environment:** the check reads production. Add `--environment preview` for preview.

## 3. Who does what

- **Person who runs the check:** confirms the calls, stage and release, and writes down the start time.
- **Person who deploys the voice worker:** changes the engine or puts back a release.
- **Person who manages the website settings:** closes voice calls.
- **Founder:** approves any production change first.

## 4. Make it stop

Take the smallest step that fits. Calls that have started keep their engine.

1. **Only the new release is bad:** put back the last good commit. Run `npm run voice:stage -- --ref <good commit>`, then the `lk agent deploy` command that it prints. Set `MAYA_MONITORING_RELEASE` to that commit.
2. **The live voice is bad in every release:** set `MAYA_VOICE_ENGINE=classic` on the worker and restart it, as in `docs/maya-live.md`. First make sure that `MAYA_STT` names a real service there (`inference` or `assemblyai`, not `fake`), with its key and privacy approval. Without it, classic calls cannot hear the child. Leave `MAYA_TTS=inference`, so that live calls in progress can move to a new worker. `docs/maya-release-rehearsal.md` has the steps.
3. **Both are bad, or words reach the safety check late:** set `MAYA_VOICE_ENABLED` to `off` on the website and redeploy. New calls close for families. Test accounts can still call.

## 5. Check that it worked

After step 1, do both checks:

1. **The trouble ended:** export the calls from before the trouble began until now, so that the file has the bad calls and the new ones. Set `--hours` to reach back that far (720 at most). Look for "recovered". Without the bad calls, the check cannot say "recovered".
2. **Check the restored release.** For each signal separately, take the latest 5 distinct calls on that release that started after the fix and have a usable reading. Keep the latest row per call. Skip missing readings. For missed replies and voice errors, a zero counts only if the child spoke. Run the check on those 5 rows and read that signal's count. Each signal needs 5 measured calls with at most 1 over the limit. If fewer qualify, wait for more calls. The release totals cover the whole file, so 2 early misses followed by 5 healthy calls show 2 of 7 overall but 0 of the latest 5.

After step 2 or 3 the check cannot tell you, because classic calls and closed calls send no `maya.live_report`. In `/admin/maya`, find the calls that started after the change by their time, not by their place in the list.
