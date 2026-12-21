# How Maya can learn to teach each child

Proposal, 19 December 2026. Repository baseline `453e85e41`. See [Maya memory](../../docs/maya-memory.md) for the implemented behaviour and release instructions.

**Give Maya a running record of how each child learns each skill.** Before a question, use it to choose a starting point, an explanation and a step to leave to the child. Afterward, check what the child managed and whether they can do it later with less help. The most useful sign that memory is working may be that Maya says less.

Start with regrouping in two-digit subtraction. The code can check each column, the question bank has comparable examples, and two children who both finish with help can need very different teaching. Build the whole cycle for that skill before expanding to addition with carrying, place value and fractions.

## What this should feel like

Two children open 83 − 46. Both say, “I got 7 in the ones. What now?”

| What Maya has learned | How Maya responds |
|---|---|
| The first child subtracts the ones independently. On different problems they have asked why the tens digit changes. Seeing the trade on the board has helped them take the next step. | Show the trade if the board is available. “We traded 1 ten for 10 ones. We started with 8 tens and traded 1 away. How many tens are left?” |
| The second child already tracks the traded ten independently. They usually want a short prompt to continue. | “You have the ones. What is 7 tens minus 4 tens?” |
| Either child says, “I know that part. Why did the 3 become 13?” | Drop the planned hint. “You had 3 ones. Trading 1 ten gave you 10 more ones, so now you have 13 ones. How many of the 8 tens are left?” |

These are proposed examples to test. Use the current question's checked numbers, preserve its teaching rules and ask one question at a time. No recital of past mistakes. If the first child later tracks the tens independently on fresh work, retire the extra explanation. If the child asks for it again, help immediately.

## What the current implementation does

I ran a two-session experiment in an isolated test environment. The first session used the tutor core, in-memory stores, a scripted model and the real event and profile rebuild code. Each history used 52 − 28. The next day the same synthetic child opened 83 − 46 and said “I need help.” I compared the complete first model input within each channel and mode.

| First session | Learning event | Call assistance | Recorded sticking point | Parent preference |
|---|---|---|---|---|
| Child gave the answer independently | right | independent | none | worked examples |
| Maya guided the ones | right_with_help | guided | ones | worked examples |
| Maya gave the answer | right_with_help | answer_given | ones | worked examples |
| Child did the ones, Maya guided the tens | right_with_help | guided | tens | worked examples |
| Same work on the tens | right_with_help | guided | tens | pictures |

**All five histories produced identical first model inputs within each of four configurations** (chat and simulated voice, each with the family tutor switch on and off). Every profile counted its event and retained the selected preference. All five events had zero hints. This establishes a missing input and shows why hint counts alone are insufficient. It says nothing about actual speech latency, live switches or learning gains.

To reproduce, use the [family call fixture](../../src/lib/maya-call-tutor-credit.test.ts) with [both subtraction packages](../../src/lib/maya-samples.ts). Share [in-memory profile and event stores](../../src/lib/child-profile-memory.ts), call store and wording history across sessions. Run `rebuildChildProfile` on completion. Keep the child, grade, second question, time and seed fixed. Capture `conversationalFake.briefs[0]` in each [family mode](../../src/lib/maya-call-tutor-families.test.ts). The temporary experiment and four existing suites passed 85 tests. Make the comparisons permanent as the first implementation step.

| What exists | What to change |
|---|---|
| [Call setup and completion](../../src/lib/maya-call.ts#L594) load per-child [wording history](../../src/lib/maya/variety.ts), record eligible learning events, trigger profile rebuilds and arrange parent notes. | Keep phrase variety. Add a separate read for teaching decisions when the child starts a question. |
| The [child profile](../../src/lib/child-profile.ts#L100) combines assessment records, event totals by standard and [parent choices](../../src/lib/learning-style.ts). Its optional [AI findings](../../src/lib/child-profile-ai.ts#L32) are hypotheses with evidence IDs. | Reuse verified facts, learning preferences and provenance. Keep broad achievement reporting separate from decisions about one step. Never paste the full profile, parent note or AI prose into a prompt. |
| [Tutor mode](../../src/lib/maya/tutor-prompt.ts#L10) sees 10 recent transcript entries and current progress. [Controller mode](../../src/lib/maya-model.ts#L263) sees 12 plus permitted actions. [First-time help](../../src/lib/maya/session.ts#L4093) depends on this conversation. | Give both modes one shared, optional teaching brief. A returning child who is lost still gets a concrete explanation. Preserve the code-owned opening, safety, answer checks, scope and credit. |
| A [call event](../../src/lib/maya/session.ts#L480) folds unfinished work into `blank`, sets `mistake` to null and can default to the first step when help occurred. The [call row](../../src/lib/maya-call-store.ts#L21) has more detail. | Distinguish evidence of a specific difficulty from a default step, a timeout, an answer Maya supplied and a speech correction. A request for help alone proves none of those difficulties. |
| [Workbook V2](../../src/lib/workbook-v2-publish/package-copy.ts#L35) maps both column operations to standard 3.3 with empty skill lists. [Column steps](../../src/lib/question-package-columns.ts) distinguish the operation, place, regrouping and whether a column lent a ten. | Match the checked skill and step using the actual problem structure. Never transfer a subtraction hint to addition just because both say “ones” or share a standard. |

## What Maya should remember

| Memory | Evidence to keep | Decision it changes |
|---|---|---|
| Strengths and progress | Steps the child did first, self-corrections, independent first attempts on different items, later retention and decreasing help | Let the child lead familiar work. Build on a known prerequisite and give specific credit for work done now. |
| Sticking points | Which step needed what help, a verified error pattern, uncertainty, recent counterexamples | Target the smallest missing idea. Ask a diagnostic question when two explanations fit. |
| Recurring questions | Concept plus intent, such as why the tens change, where to write the carry, how to start, or how to check. Count distinct questions and sessions, last seen and subsequent progress. | Explain a repeated “why” earlier. Separate requests for reassurance from conceptual confusion and requests to repeat misheard speech. |
| Teaching that helped or failed | What Maya actually showed or said, how much she gave away, what the child did next, and later unaided work on the same skill | Prefer a promising approach. Change approach after another request for help. Fade it after success. |
| Communication | Explicit requests for slower steps, less talk, a drawing or a chance to try. Recognized math terms such as “borrow”. Keep channel-specific needs separate. | Honor requests immediately, use familiar vocabulary, and avoid drawing when the board is unavailable. |
| Where to pick up | Last verified independent step, unresolved step and a suggested next check | On a return to the same item, check where the child is now. On fresh numbers, carry over only the teaching idea. Never import answers, credit or board state. |

Parent-selected formats can break a tie on day one. Keep them distinct from the child's current request and from measured progress. A child may like drawings, benefit from them for fractions and do better with a short verbal cue for subtraction. Treat interests as optional context only where a checked example permits it. Do not invent a different workbook problem. [Research on matching instruction to preferences](https://pubmed.ncbi.nlm.nih.gov/26162104/) gives little basis for permanent learner labels.

## How the record improves

1. **Observe the exchange.** For each confirmed child turn, record the relevant step, checked attempt, help already received, question intent, delivered teaching move and next checked response. Use the [session credit rules](../../src/lib/maya/session.ts#L3903), [child-first evidence](../../src/lib/maya/session.ts#L4171) where available and [delivery log](../../src/lib/maya-text-log.ts#L233). A planned or cancelled drawing earns no credit. Unknown delivery stays unknown. A repeated answer after a reveal is assisted.
2. **Group by meaning.** “Where did the ten go?” and “Why is the 8 a 7?” can both mean `subtract / tens_after_trade / why`. Require a compatible checked step. Count a burst of clarifications once per item and keep unresolved repeats as a signal to switch explanations. Start with a small set of math intents and an unknown option. Validate against human-labelled paraphrases, including speech mistakes, before adding an optional classifier for ambiguous turns.
3. **Test the teaching move.** Track opportunities, independent next steps, more-help requests, reveals and subsequent independent work separately for each approach. A reply of “okay” gives no success credit. If a picture and a full solution arrived together, the benefit of the picture is unknown. Compare similar steps, difficulty, help levels and channels. Harder problems naturally attract more help.
4. **Update cautiously.** As pilot rules, one encounter gives a tentative cue. Two distinct items across sessions can establish a recurring question. Prefer a method provisionally after progress on two comparable occasions. Only strengthen that preference after a later independent attempt on fresh numbers. With sparse or conflicting evidence, use the usual teaching policy or offer a choice between equally appropriate approaches. Keep successes and failures in the denominator.
5. **Let the child outgrow it.** The latest confirmed correction replaces the earlier reading immediately. One fresh independent success reduces prompting. Two such successes on different days retire an active difficulty. Keep history across school years. Recheck older cues and give new evidence priority. A request like “no drawing today” applies now. Only an explicit lasting choice or repeated evidence should change a future default. These starting thresholds need calibration.

### One child over a month

| When | What happens | How Maya changes |
|---|---|---|
| First week | On 52 − 28, the child computes the ones but asks why 5 tens became 4. A verbal explanation leads to the same question. After a board trade the child works out the remaining tens. | Save the independent ones step, the question about the tens, and the sequence of support. The combined explanation has one encouraging result. The contribution of the board is uncertain. |
| Second week | On 83 − 46, the question about the traded ten returns. This time the board trade goes first. The child finishes the tens without a further hint. | The question recurs. Try showing the trade early when needed. Leave both calculations to the child. |
| Third week | A different workbook question with a trade comes back correct on a first attempt with no recorded help and reliable marking. | Reduce prompting. Look for confirmation on another item. Do not infer which method caused the improvement. |
| Fourth week | On another day the child independently explains and completes the trade. | Retire the reminder and move this skill into recent strengths. If a later problem involves trading across a zero, treat that as a different challenge. |

## Build order

### 1. Establish the baseline and choose the first hint

Turn the five histories into a paired multi-session suite. Add no-history, unrelated skill, sibling and stale-record controls. Measure how often an eligible return actually shares a useful step. Make an offline comparison between current Maya, a brief using existing outcomes, and the richer teaching record below. This isolates the value of each addition.

Start with a bounded server query joining completed family `maya_calls` to their linked `learning_events` and verified workbook questions. Check owner, child, question identity and version. Reuse validated curriculum steps when available. Otherwise derive the few supported concepts from checked worked steps. Exclude unmatched history. Distinguish an independent solve from guidance or a reveal. With only an ambiguous prior outcome, let the child try a small step. Avoid inferring a cause or naming a preferred method. No transcript search or new model call is needed.

### 2. Capture how the child got there

Add a typed observation builder to the shared [text session](../../src/lib/maya-text.ts) used by chat and voice. Update it in memory after committed exchanges. Persist the bounded observations with the existing saved session for replay. At close, save a versioned set of safe codes keyed to the call in the same revision-checked end write, before live state is cleared. Only consume it after its event is linked. Reuse [unfinished-call recovery](../../src/lib/maya-call-sweep.ts). Deduplicate by source call, turn and step across retries and reconnects.

Separate observations from conclusions. Store no second copy of the conversation. Keep evidence references, time, skill, step, item identity, source, assistance, intent, approach, delivery and checked outcome server-side. Only let known codes through. Start with explicit moves such as showing a trade, asking for a smaller calculation or using an easier example. If deterministic rules miss important questions, test one bounded background classification pass on eligible excerpts with a strict vocabulary, source-turn IDs, abstention, spend limits and privacy review. A classifier cannot set correctness, mastery or safety.

### 3. Build a per-child teaching record and use it

Derive a rebuildable summary per child and concept alongside the [existing profile rebuild](../../src/lib/child-profile.ts#L248). Keep a small separate per-child section for explicit communication preferences. Store counts, recency, evidence references, alternative strategies and the next check. Recompute affected summaries on corrected marks, deleted evidence or corrected preferences. Guard against late rebuilds overwriting newer versions. On a stale summary, use only current verified evidence or omit memory.

Use [effective marks](../../src/lib/scan-marking.ts#L450) and [workbook help evidence](../../src/lib/workbook-progress-history.ts#L329). An assisted item later scanned correct is one assisted opportunity. A correct answer on an unseen, comparable item is stronger evidence. Include eligible assessment and workbook work so strengths can surface even when the child only contacts Maya about difficult questions. Keep existing grading, placement and workbook progression unchanged.

At [new call setup](../../src/lib/maya-call.ts#L743), after authorization and question validation, read the relevant summary in parallel with wording history. Start with one focus, one strength, one likely question and one teaching suggestion. Choose the next move in this order.

1. Obey safety, current math evidence, the child's request and available board actions.
2. Skip any planned reminder for a step the child already demonstrated. For an unresolved step, prefer a small prompt after recent independent work or a concrete explanation after repeated requests for help.
3. Among suitable approaches, favor one associated with later independent progress on similar work. Prefer recent next-step success over a static preference when the child has no current request. On a tie, use the current tutor policy. If a move just failed, try an eligible alternative.

An illustrative model-facing brief might look like this.

```json
{
  "strength": "subtract_ones_after_trade",
  "focus": "remaining_tens",
  "recurringQuestion": "why_tens_change",
  "try": "show_trade_then_ask_remaining_tens",
  "fadeWhen": "child_accounts_for_traded_ten"
}
```

Put this optional field in both stable prompt prefixes, bump prompt versions and freeze it for the session. Preserve older saved sessions. Use the live turn to suppress irrelevant advice, including after a correction. Check [prepared replies](../../src/lib/maya-prepared.ts) against the effective brief and final speech. Keep partial speech speculative. Add no remote memory lookup between speech ending and Maya replying. A missing, late or invalid brief must yield normal tutoring.

### 4. Show families what changed and expand carefully

Give parents a short, evidence-backed view of independent skills, recurring questions, what has helped and what Maya will try next. Let them correct a preference or clear personalization for one child. Distinguish a memory reset from deleting learning records and prevent a rebuild from restoring cleared advice. Only show the child earned progress in the current math conversation. Expand skill by skill after the first pilot.

## What to take from Supermemory

- [Profiles and storage](https://supermemory.ai/research/voice-agent-memory/#profile) favor a task-specific summary loaded during setup. The generic profile added no measured accuracy once search worked well. Maya already knows the selected problem, so start with a keyed read in our existing database.
- [Retrieval](https://supermemory.ai/research/voice-agent-memory/#pre) separated evidence availability from answer quality. In the cascade, increasing the limit from 15 to 100 cost roughly seven times the tokens for two more accuracy points. [Predictive caching](https://supermemory.ai/research/voice-agent-memory/#slow) helped latency but missed short follow-ups. Keep context small and measure misses before considering vector search, prefetch or a memory vendor.
- [Write policies](https://supermemory.ai/research/voice-agent-memory/#policies) favor updating during the session and reconciling at close. A second extraction duplicated 62 of 87 facts. Cancelled plans still resurfaced. Use explicit correction rules and replayable evidence.
- The [coaching preset](https://supermemory.ai/research/voice-agent-memory/#presets) suggests audio cues. The study does not establish a benefit for child tutoring. Exclude voiceprints, emotion inference, background sounds and personal stories. Use explicit requests and observable work.

## Release criteria

| Question | What to verify |
|---|---|
| Did Maya choose the right evidence? | In scripted histories, check step matches, recurring-question precision, missing evidence, corrected marks, uncertain speech and abstention. Require zero sibling, admin-test, safety or revoked-data leakage. |
| Did Maya teach better? | Blindly compare first useful hints and subsequent turns in [Maya practice](../../docs/maya-practice.md). Include a child whose preference changes and one for whom the usual explanation fails. Score unnecessary repetition, wrong assumptions, premature reveals and whether the child does the next step. Keep the [existing safety checks](../../docs/maya-gate.md). |
| Did the child learn? | Primary pilot outcome is independent first-attempt success on the next distinct, comparable workbook item. Separately check retention on another day. Assign by child, compare with current Maya, stratify by baseline skill and report missing follow-up, help and completion rates by group. Unknown help cannot count as independence. Predefine sample size and a worthwhile improvement before a family trial. |
| Did memory slow Maya down? | Proposed limits are 150 extra prompt tokens, a 75 ms setup deadline and zero additional model requests per live turn. Compare startup, chat first response, voice p50/p95 [time to actual answer](../../worker/maya-voice/src/turn-timing.ts#L136), fallback rate and cost per session. Measure acknowledgements separately. |

Simulations test behavior. A [high-school math experiment](https://pmc.ncbi.nlm.nih.gov/articles/PMC12232635/) found that better assisted practice could coexist with similar unaided exam performance. It motivates measuring later independent work here. It provides no estimate of Maya's effect.

Begin with synthetic histories and staff review. Before family use, verify the [notice](../../src/lib/maya-notice.ts), [privacy disclosures](../../src/app/%28site%29/privacy/page.tsx#L47), agreement version, deletion, access and rollout switches. Keep raw chat, personal details, family notes, safety material and account IDs out of reusable prompts and analytics. Exclude flagged, cancelled, technical and unverified sessions from personalization. Keep memory optional behind its own switch. Pilot approved chat first and validate voice separately with real timing and interruption tests. Require desktop and mobile walkthroughs and human approval before merging behavior changes. Disable memory immediately on a privacy or safety failure.
