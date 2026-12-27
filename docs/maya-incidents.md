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

1. **Calls:** open `/admin/maya` and read the calls listed first. The check cannot tell families apart, so make sure the calls are not all from one home or from test accounts.
2. **Stage:** find the part that is failing.

| Signal | Limit for one call | Look at |
|---|---|---|
| Slow answers | Half the answers take over 800 ms | The voice model, or the line to it |
| Missed replies | Maya asked a child to say it again | The microphone, the line, or hearing |
| Voice errors and retries | Any voice service error | The voice service: LiveKit and the model behind it |
| Late words | Slowest 5% take over 3 s | Speech to text, or too many calls at once. The safety check waits for these words. |

3. **Release:** compare the releases in the result. If only the new one has trouble, suspect that release. If all have it, suspect the voice service. "Unknown" means that the worker had no commit in `MAYA_MONITORING_RELEASE`, or that the website closed the call.
4. **Environment:** the check reads production. Add `--environment preview` for preview.

## 3. Who does what

- **Person who runs the check:** confirms the calls, stage and release, and writes down the start time.
- **Person who deploys the voice worker:** changes the engine or puts back a release.
- **Person who manages the website settings:** closes voice calls.
- **Founder:** approves any production change first.

## 4. Make it stop

Take the smallest step that fits. Calls that have started keep their engine.

1. **Only the new release is bad:** put back the last good commit. Run `npm run voice:stage -- --ref <good commit>`, then the `lk agent deploy` command that it prints. Set `MAYA_MONITORING_RELEASE` to that commit.
2. **The live voice is bad in every release:** set `MAYA_VOICE_ENGINE=classic` on the worker and restart it, as in `docs/maya-live.md`. First make sure that `MAYA_STT` names a real service there. Without it, classic calls cannot hear the child.
3. **Both are bad, or words reach the safety check late:** set `MAYA_VOICE_ENABLED` to `off` on the website and redeploy. New calls close for families. Test accounts can still call.

## 5. Check that it worked

After step 1, export again and run the check until it says "recovered". After step 2 or 3 it cannot say so, because classic calls and closed calls send no `maya.live_report`. Read the new calls in `/admin/maya` instead.
