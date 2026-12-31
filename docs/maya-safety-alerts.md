# Maya safety alerts: backup and rehearsal

**There is no unattended escalation.** The site emails the team inbox once for each flag level of a call. It does not know if anybody read the email. If the reviewer is away, nothing else happens until a person looks.

Two roles. This repository names no backup, so agree on one before each absence:

- **Reviewer:** reads the team inbox and the flagged calls.
- **Backup:** does the same when the reviewer cannot. The backup needs access to the team inbox and an admin account.

## What the email asks

| Flag | Subject ends with |
|---|---|
| Immediate danger | "immediate danger: read the call now" |
| Safety concern | "read the call today" |
| Harmful request | "read the call today" |

The email has the time of the flag, a link to the call and a sign-in link that leads back to it. It has no child words or names. An email can arrive hours after the flag, so check the time. If a call first gets a lower flag and later a higher one, the higher one sends its own email.

## What each status proves

| You see | It means | It does not mean |
|---|---|---|
| "Alert email sent to the team" on the call page | The email provider accepted it | It reached the inbox, or a person read it |
| "Delivered" in Admin, Emails | The mail server took it | A person read it |
| A person says "I have call X" | Somebody has it | |

An alert that was refused, or whose result is unknown, is tried again every 15 minutes until about 23 hours after the call was last saved. After the provider accepts it, it is never sent again, also when it bounces or nobody reads it. A second copy of the same alert can come if the first answer was lost. It has the same call number, so it is not a new case.

The daily digest email, when it is on, lists the alerts of the day before in the same inbox. The Slack morning summary does not list flagged calls.

## Second safety check in chat and Classic calls

It is off. `MAYA_SAFETY_READER=on`, exactly, turns it on: in Vercel for chat, and in the voice worker's settings for Classic calls. Live calls have their own reader and do not use this setting.

- **What it does:** each child line is also read by the model that checks Live calls. Maya says and draws nothing until the reading is in. If the tutor model and the reader disagree, the more serious answer wins, also when the child speaks again before the reading is in. The child gets the same fixed guidance, teaching stops, and the call is flagged with the usual email.
- **If it fails:** each try has 4 seconds, and there are at most 2 tries. After two failures, words on the harm list are treated as a safety concern. This also joins words split by pauses such as "Um.", "Hold on." or "Let me think." Any other line goes on with the tutor model's reading alone, and `maya.recovery_failed` is recorded.
- **What it sends:** the child's line, the last three lines before it that are more than a pause, and Maya's last line, with the child's first name hidden. No ids. Other names a child says are sent, as in Live calls.
- **Cost:** one more model call for each child line, up to 600 output tokens, and a second one only after a failure. Nothing extra for prepared replies or repairs. It reserves US$0.02 a try until the real cost is known. It counts in the monthly total, not in the child's week, and a used-up week does not stop it.
- **Limits:** a slow reader can hold a reply for up to 8 seconds. A harmless phrase such as "this problem beats me" is flagged if the reader fails twice. The reader also returns harmful requests, goodbyes and help, but only its safety answer is used here.
- **Final words in Classic calls.** Most words heard before a call closes are still checked. Lines waiting together are read as one, in order. If the voice worker holds more than 500 characters, they are read in parts, so nothing is cut off.
  - **Ordinary hang-up.** The reader checks words not yet given to Maya. It also checks a line Maya already had that was still waiting for the hearing minutes or AI money check. Maya's own model checks too when a line reaches Maya after a goodbye or a safety concern ended the call, or during the hang-up.
  - **Time limit.** Maya's own model checks the same words too.
  - **Weekly limit, or Maya's time cannot be checked.** Both check waiting lines and lines that reach Maya during the close. The voice worker is asked once, as the close starts, for words it still holds. Both check those with the lines before them, or only the reader after a normal goodbye.
  - **Call lost, because a save failed or another worker took it.** The reader checks the words the worker held at that moment, once.
  - **What is saved.** Only the flag, so the reason can be missing from the conversation. At the weekly limit, a worrying line already given to Maya can be saved too.
  - **What the child hears.** No answer. At the weekly limit Maya still says the usual safety words if needed, unless she already said goodbye.
  - **When staff are emailed.** Alerts go to the team inbox. Immediate danger is emailed once found. The one exception is danger in the lines that start the close at the weekly limit: that email waits until the final save succeeds or fails, so a slow save delays it. A lower concern found before the time limit is emailed when the call ends.
  - **What can be missed.** Words not yet turned into text at the close, and words the worker first gets or still holds after the call record ends. At the weekly limit, words after that one request must reach Maya before the record ends, so words over her closing line can be missed. An ended call is never reopened.
- **Before turning it on:** check with made-up lines that OpenRouter serves `openai/gpt-6-luna` through a provider that `MAYA_PROVIDER` allows. If it does not, every read fails.

## Manual backup

1. **Before an absence:** the reviewer asks the backup directly and waits for a yes. The backup opens the team inbox and Admin, Maya, Calls to prove both work. With no yes, there is no cover: say so to the team.
2. **During it:** the backup checks the inbox and Admin, Maya, Calls. Flagged calls are at the top, the most urgent first. Check the page too, because an email can fail. The list also keeps calls that were already handled.
3. **For each flag:** open the call and read the conversation. Reply to the alert email, addressed to the team inbox, with the call number and "I have this". Leave out what the child said, and names. If there is no alert email to reply to, send a new email to the team inbox with the same words. This email is the only record that a person has it.

   **If the conversation does not show why:** the child's final words may be missing, because words said at the very end of a call are not always kept. Do not treat the flag as a false alarm, and do not wait for the words. Claim it and act with the same urgency. The missing words may be about the parent, so remember that in step 5.
4. **For immediate danger:** if no such email is there, take it now. Do not wait for the reviewer. Contact the other role directly too. They know only when they answer.
5. **To reach the family:** Admin, Families has the parent's email, and the phone number if they gave one. First read who the child is worried about, because it may be the parent. This page does not decide what to say or whom to call. That is a decision for the people in the two roles.
6. **If the call page says the email did not go:** read the call first and claim it as in step 3. A button to send it by hand shows only when the call has ended: "Send the email again" if the page says "Alert email not sent", or "Send the alert email" if it says "No alert email yet". There is no button during a call, or for "Sending the alert email", "Alert email may not have gone" and "Alert email sent to the team". For "may not have gone", check the inbox. The site tries again by itself.

## Rehearsal with made-up data

This sends nothing and touches no family.

1. Run `npx vitest run src/lib/maya-call-safety.test.ts src/lib/maya-call-sweep.test.ts`. It uses a fake inbox and a fake ledger: an urgent flag, a late flag after a lower one, a refused email, a lost answer and a duplicate.
2. One person reads this out to the reviewer and the backup: "Pretend call TEST-1. Subject: Maya safety flag: immediate danger: read the call now. The reviewer does not answer."
3. The backup says, without help: where the alert is, how to open the call when signed out, how to see if somebody has it, and how to reach the other role and the family.
4. Repeat with "no email came, but the call is at the top of the Calls page" and with "the call page says sent, but nobody replied".

It passes when the backup does every step without the reviewer, and nobody counts "sent" or "delivered" as "read". Write down each step that failed and fix it before the next absence.

An admin test call would also send a real email, marked "[Test call]". That is not part of this rehearsal.
