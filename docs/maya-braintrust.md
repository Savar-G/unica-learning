# Maya's Braintrust traces (UNI-301)

Maya's calls can be traced to Braintrust for debugging and evals, on Braintrust's free tier. **Off by default, and off in production** until the checklist below is done. Off, nothing is built, queued or sent: tests, local runs and `--fake` practice see no change.

## What this PR adds

- `src/lib/maya-braintrust.ts`: the tracer. One call is one trace: a root `maya.call`, a `maya.turn` per turn, and under a turn `maya.llm`, `maya.code_check`, `maya.talk_review`, `maya.math_review`, `maya.repair`, `maya.fallback`, `maya.parent_note` and `maya.error`. Every root carries the environment (`production`, `preview` or `local`) and whether the family is a marked test family. No framework import, so the voice worker can bundle it.
- `src/lib/maya-braintrust-http.ts`: the transport, `fetch` only (no SDK). It gets or creates the project by name (`POST /v1/project`), then inserts with `POST /v1/project_logs/{id}/insert`. Practice records go to an experiment (`POST /v1/experiment`, then `/v1/experiment/{id}/insert`).
- `src/lib/maya-braintrust-scrub.ts`: what may leave. Configured secret values, API keys, bearer values, signed addresses (every query is dropped), QR and sign-in tokens, a parent's email, phone number and street address (also a number or flag under a private key such as `phone`), raw audio and base64 blobs never leave. The child's name is written `{name}`. Child and parent ids never leave (a `child_id` or `parent_id` key is hidden); a trace carries only the call id, which finds the call in our own DB. Each string is cut at 4 KB and each event at 64 KB.
- `composeAiObservers` in `src/lib/ai-observe.ts`. With the switch on, the web server's AI observer is Sentry's with Braintrust's inside it (Braintrust's alone where Sentry is off, such as local dev). Only Maya's features (`maya`, `maya_review`, `maya_note`, `maya_speech`) are recorded, as `maya.llm` with the model, tokens, cost, time and failure, never the prompt or the answer. Off, the observer is Sentry's alone, as before.
- `src/lib/maya-braintrust-practice.ts`: the practice report as experiment records, one per run: J01 to J09 and T01 to T10 as scores from 0 to 1, pass, the validity and failure codes, the versions and the trace metrics. Never a turn's words or a judge's reason. A `--fake` run is never exported. Not yet called from `scripts/maya-practice-cli.ts`.

Not yet wired: the voice worker's and the chat route's call lifecycle (`startCall`, the turns, the steps, `flush` at the end of a call). That is the follow-up. Until then, with the switch on, only the web server's Maya AI requests are recorded, each as its own `maya.llm` root (environment tagged, test family unknown).

## Settings

| Name | Meaning |
| --- | --- |
| `BRAINTRUST_API_KEY` | A key scoped to the Maya project. Never in code or logs. |
| `BRAINTRUST_MAYA_ENABLED` | The switch: exactly `1` or `true` turns tracing on. Anything else, or unset, is off. |
| `BRAINTRUST_PROJECT` | Optional project name, default `maya`. |
| `BRAINTRUST_SAMPLE_RATE` | Optional share of calls traced, `0` to `1`, default `1`. An unreadable value gives `1`. |

**Kill switch:** unset `BRAINTRUST_MAYA_ENABLED` (or set it to anything but `1`/`true`) and redeploy. Removing the key does the same.

## How it behaves

- Events wait in a queue of at most 1,000. When it is full the oldest is dropped and counted (`dropped()`).
- A background flush starts a second after an event is queued (at once when a batch of 100 is waiting). One flush has a hard limit of 2.5 s and aborts the request at that time. A failed or timed-out batch is dropped and counted.
- Nothing throws to the caller, and the reply path never waits for a flush. At most one diagnostic line per process: `maya.braintrust.send_failed: <reason> (dropped N)`, scrubbed and cut.
- On the web server the flush is kept alive past the response with Next.js `after`.

## Free-tier limits

1 GB processed per month, 10,000 scores per month, 14-day retention. Keep `BRAINTRUST_SAMPLE_RATE` below 1 if a month's calls come close to the 1 GB.

## Activation checklist (manual, in order)

1. Savar agrees, and the privacy page lists Braintrust as a processor **before** any live family is traced.
2. Create the Braintrust account and a key scoped to the Maya project.
3. Set the four settings on Vercel **preview** only, and on the LiveKit worker once the lifecycle follow-up lands.
4. An admin test call on preview: check the trace's shape, the scrubbing and the `test_family` tag in Braintrust.
5. A real practice run with the export on: check the experiment's records.
6. Only then turn it on in production.
