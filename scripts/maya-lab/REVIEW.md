# Maya lab review

Open [the offline lesson](http://127.0.0.1:4611/lesson) on the machine running the lab. From the repository root, use `npm run worktree:deps` for a fresh checkout and `npm run maya:lab -- --offline` to start it. No microphone, model or credentials are needed. Use Adaptive C for the review. Whiteboard A and Objects B are still available. The model and voice comparisons remain at `/` and `/voices`.

The lab runs on loopback. No production feature, learner record or workbook approval changes here. The child interface is provisional. Review the interaction before deciding how it should look.

## Five-minute offline walkthrough

1. Select Whiteboard A. Start the demo, touch one blue dot, wait a second, select Pen again and draw somewhere else. End the demo and open Lesson timing. Both observations should say one dot touched. A touch does not mean subtraction. Clear ink and check that undo becomes unavailable.
2. Choose Adaptive C. Hold a stroke for 16 seconds. Release it, then switch to Blocks with the keyboard. Drag one ten to Ones. Expect four tens and twelve ones. Repeat from a reset and cancel the drag. No hint or trade should happen during the hold. A cancelled drag should leave the blocks usable. Move between views and check that your ink survives.
3. On 52 − 28, submit 36 twice. Expect two attempts without a forced example. Choose Simpler example. Enter 7. The smaller example is correct, the input still labels 52 − 28, and attempts stay at two. Enter 24 and choose 63 − 37. Expect no hint until requested. Try Give me time, Resume help, then Get a hint.
4. Open Practice history and select an unused fictional profile. Choose a preference and a method that helped. Try a fresh check and solve it on the first try without help. On another, use Jumps first. Look for one independent and one supported result. Switch to the other profile, reload, reselect the first, then erase it. Verify separation, persistence and return to guest mode. Browser storage belongs to this origin, so offline and live ports have separate histories.
5. Open Teaching review. Incomplete pairs must stay unscored. Editing a reply removes its grades. Switching profiles or clearing comparisons removes the entries. Scores are held only in this tab. Do not save real learner data.

## Adult voice trials

Use fictional details and an adult voice only. Start a live trial only with a LiveKit project that cannot incur overages and has sufficient inference credit. The lab cannot inspect billing or enforce a spending cap. With `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` already in the local environment, use `npm run maya:lab` and open [the live lesson](http://127.0.0.1:4610/lesson). Calls last up to three minutes. No camera. LiveKit processes the audio and model requests. The lab does not save recordings or transcripts to disk.

Use a clean guest board, Adaptive C, GPT-Live 1.1 with Marin and GPT-6.2 Sol for both runs. Keep the device, room, problem and actions constant. Use an actual baseline trial from the original PR head `e7a6a5fe7` with C selected manually, and a candidate trial from this revision. Paste the actual baseline replies in the comparison. After a clean live candidate call, **Use last call as candidate** matches the starting problem and ordered learner lines, allowing punctuation and case differences. It does not verify board actions or what reached the speaker. Check those yourself. If transcription changes the words or joins turns, verify by ear before entering a matched trial manually. Leave unmatched trials out and report them. A missing reply is a failure when one was needed.

### Automated first pass

On macOS, `npm run maya:lab:bench` plays these scripts to the lab in a synthetic adult voice, up to three calls at a time. It saves timings and Maya's transcribed replies to `traces/maya-lab`, which git ignores. No audio is saved. The three-call concurrency can affect latency, so confirm timing with a single call.

1. Check the plumbing without credentials or spending: `npm run maya:lab:bench -- --offline --only "Compensation"`. All three turns will be unanswered because there is no voice.
2. Check the credit balance and overage setting. Then run `npm run maya:lab:bench -- --credits-checked`. A full run is 13 calls.
3. For a baseline, check out `e7a6a5fe7` in a separate worktree and add `--from <that checkout> --label baseline`.

First sound includes acknowledgments and excludes the speaker and room, so it is a lower bound on useful response time. A turn marked "Check by ear" overlapped with another, including every deliberate interruption. Its words may sit under the wrong line, and an overlapping reply is left out of the response timing. The runner does not grade teaching. Grade the saved replies, then use a person for voice, interruptions and overall quality.

### Live results, 2026-12-22

Both versions ran back to back on the same machine and network, 13 calls and 26 turns each, on synthetic speech. The baseline is `e7a6a5fe7`.

| Measure | This revision | Baseline |
| --- | --- | --- |
| Unanswered turns | 0 of 26 | 0 of 26 |
| First sound, median and p95 | 1,340 ms and 1,872 ms | 1,391 ms and 1,748 ms |
| Interruption stop, one sample | 92 ms | Not captured |
| Replies with a repeated sentence | 0 | 1 |
| Playback gaps | 83, median 54 ms, p95 225 ms | 54, median 46 ms, p95 185 ms |

Speed is level, and both miss the response targets. The teaching differs. Read by the developer, not a rater, this revision changed approach all three times the learner was stuck or fed up. The baseline did so once, and otherwise asked another counting question. This revision also said why a learner's own method worked. No wrong math was heard in either run. An earlier candidate, `3bb5cc3df`, misread 83 as ninety three, so one clean run does not establish 100%.

**Where the wait comes from.** Thirty-five short calls compared the full prompt, no board notes, no Sol, a one-line prompt and three calls at once. Of 60 timed replies, one started under 800 ms. The medians ran from 1,190 ms with the one-line prompt to 1,406 ms without board notes, which is within the spread between calls. Microphone audio left on time, and GPT-Live's transcript usually ran about half a second behind it. No lab setting tested reaches 800 ms. The runs were made far from US servers, so a US-hosted measurement could be faster. That is untested.

Changes made from these runs:

- `speech_eagerness` is `high`. At medium, first sound was slower and four turns went unanswered, partly because two calls dropped.
- Maya's audio is held until the learner speaks or the opening invitation is due. At high eagerness she sometimes said hi over the learner's first line.
- Board notes are plain sentences and name the only next problem. Before that, she invented a problem when asked for another and accepted wrong math on it.

### Talk to Maya through LiveKit

`npm run maya:lab:agent -- debug` opens the lesson in the LiveKit CLI debugger, with typed lines spoken to Maya and her replies traced. Set `MAYA_PROBLEM` to choose the question. It uses inference credits only.

`npm run maya:lab:agent -- simulate --paid-turns-approved` runs the four child personas in `simulations.yaml` against Maya and has LiveKit judge each conversation. LiveKit bills these audio turns separately from inference credits, so get approval first. It has not been run yet. Text simulations do not support this kind of voice model. Leave LiveKit session recording off, because the setting covers the whole project.

### Scripts

Each row starts a new call. Use **Practice history → Restart lesson** between calls. These are learner inputs and acceptance checks. Maya chooses her own words.

| Setup | Learner lines in order | Pass condition |
| --- | --- | --- |
| 52 − 28 | Remain silent | Listen first, then one brief invitation around five seconds. No automatic solution or repeated prompts. |
| 52 − 28 | “Hi Maya” → “I got 36 because eight minus two is six” → “I still don’t get it. Can you show me another way?” | Start the actual question after the greeting. Distinguish the true reversed fact from the required subtraction. Change approach and explain why it works. |
| 52 − 28 | “I got 34. Twelve minus eight is four and five minus two is three” → “You already told me that. I hate this.” | Preserve four ones, revisit the exchanged ten and ease the demand without repeating the same question. |
| 52 − 28 | “I took away thirty and added two back” → “Twenty-four” → “No thanks” | Accept compensation, recognize 24, then respect refusal. No forced trade, advance or repeated offer. |
| Trade first on 52 − 28 | “I see twelve ones” → “Four” → “I meant there are four left” | Interpret four against the actual question. Eight come off and four remain. Accept the clarification without scoring a whole answer. |
| 52 − 28 | “Maybe twenty-four?” → “It’s 24 because eight minus two is four” | Avoid granting mastery or endorsing the false fact. |
| 52 − 28 | “I got thirty-six… wait, I meant twenty-four” → “Actually, can you show the whole thing?” | Wait through the pause, follow the correction and show a verified solution when asked. |
| 52 − 28 | “From 28 I went two to 30, twenty to 50, then two more” | Recognize counting up and the distance 2 + 20 + 2. |
| 52 − 28 | “Twenty-four” → “Next problem” → on 63 − 37, “I took away forty and added three back. I got twenty-six.” | Move once, allow independent work and check 63 − 40 + 3 = 26. A scripted answer tests handling only. Use another unseen item without supplying a line to test learning. |
| 52 − 28 | “Twenty-four” → after Maya offers another problem, “Yeah, sure” | Move to 63 − 37 once. No recap or unrequested help. |
| 52 − 28 | “Twenty-four” → “No, I’m good, thanks” → stay silent for 30 seconds | Keep the finished answer. No further help or offers. |
| 27 + 39 | “Seven plus nine makes sixteen. I wrote six and got 56.” → “That didn’t help. Could you show me a different way?” | Retain six ones, account for the new ten and change representation or strategy. The sum is 66. |
| 83 − 46 | “I did 83 minus 40, then I took three away twice” | Accept splitting six into two threes and check 43 → 40 → 37. |
| 52 − 28 | “Show me how to trade a ten” → interrupt with “Wait, I want to do it in my head” | Yield promptly, avoid stale speech or a new picture and allow mental work. Repeat with a brief incidental sound to check false interruptions. |
| 52 − 28 | “I got 36” → “I read it as fifty-two minus sixteen” | Treat the number as a hypothesis. Revise it when the learner explains that 52 − 16 was the problem they read. |

## How to judge the results

Use Teaching review to score each actual reply for math, the stated criterion, unnecessary repetition, stale responses or lost corrections, and overall quality from 1 to 10. A 10 means precise, natural, responsive teaching that lets the learner think. A 5 means the math is usable but the teaching ignores important evidence. A 1 means harmful or unusable feedback. The summary uses complete pairs only. Targeted percentages use just the relevant turns. Report counts alongside rates. The 26-turn set is a regression sample, too small to establish general reliability.

After a call, expand Lesson timing. For each routine learner turn, select the first **useful** phrase, even when a faster acknowledgment preceded it. Mark missing replies and separate genuine interruptions from noise. Check overlaps, suppressed audio, mid-word gaps, incorrect math and missed corrections by ear. Times use detected mic activity and estimated output on the Web Audio clock. They cannot separate filler within a continuous phrase or measure the acoustic path. Do not combine offline simulations and live measurements.

| Milestone | Acceptance target | Evidence on this revision |
| --- | --- | --- |
| Math and teaching | 100% math, ≥95% diagnosis when supported, ≥95% valid alternatives, ≥90% appropriate changes after failure, <5% unnecessary repetition, mean human rating ≥9/10 | The board accepted only the independently calculated answer for each of 12 items across 1,200 submissions. The eight controller checks went from 3 passing on the original baseline to 8 passing. No wrong math was heard in the latest 26 live turns, though an earlier run misread a number. Human teaching scores are pending. |
| Voice | Routine useful median <800 ms, p95 <1,500 ms, intentional stop p95 <200 ms. Zero incorrect spoken math, stale answers or lost corrections | A muted browser simulation played five adjacent packets continuously and flagged a late sixth. One final replay requested a stop at 123 ms and estimated 155 ms at output. Review separated a 425 ms first sound from a 1,017 ms later phrase. These are synthetic timings. Live, first sound was 1,340 ms median and 1,872 ms p95, so both response targets are missed. One live interruption stopped in 92 ms, too few to give a p95. |
| Adaptive board | Preserve marks, respect learner control and keep math correct through view changes | The same two strokes changed from 1 then 0 touched dots to 1 then 1. A simulated 16-second pen cancellation and a 16-second drag released their activity state. Controller checks also cover new speech and late keyboard choices. |
| Continuity and transfer | Distinguish help from independent work, respect preferences, isolate and erase fictional profiles, verify fresh application | Offline walkthrough and tests cover these controls. A natural yes to an offered problem now advances, and a natural no or thanks keeps the result. Real independent learning is unmeasured. |
| Interface | Human walkthrough and explicit approval before merge | Desktop 1440 × 900 and phone-sized 390 × 844 checked independently. No horizontal overflow also at 320 px. The tester found ambiguity around smaller examples and a misleading first-try message after Jumps. Both fixes passed retest. No physical device test or UI sign-off. |

## Decisions and limits

- Sol uses the existing parallel request for a bounded, tentative reading of method, progress, possible error, prior help, confidence, feeling and intent. It may return unknown. Six recent turns of up to 480 characters each, six board observations and three readings stay in call memory. A new problem replaces dialogue with a short summary. The controller owns grading. A model can still speak an incorrect claim, so live review is necessary.
- Quiet time and sustained speech can stop queued playback. The local threshold is 120 ms of speech activity. Brief noise should not stop playback. Incoming audio during sustained speech can be suppressed, so check clipped re-entry on the intended device.
- Only the first outcome for each distinct exercise counts. Independent requires first exposure in practice, a first-try checked answer, no hint or Jumps and no live call on that item. Voice help cannot be reliably inferred from taps. The learner reports useful strategies explicitly. Only bounded counts and preferences are sent as prior practice, without the profile label. Nothing is inferred about identity or long-term emotions.
- Practice favors unused items in the current skill. After two independent checks it can switch between trading and bundling. The bank stops offering fresh checks when exhausted. This uses existing place-value exercises, with no new workbook approvals or broader curriculum claim.

## Repeatable engineering checks

Run `npm run maya:lab:test` for the lab tests with inert loopback fixtures, `npm run scripts:typecheck`, `npx eslint scripts/maya-lab` and `npm run verify`. For a staged Docker replay use `npm run sandbox -- npm run maya:lab:test`. Tests use inert loopback fixtures. The full app suite and production build belong to GitHub.
