# Facts file: true claims about Unica Learning

Every agent that writes customer-facing words reads this file first: the weekly blog routine, ad copy, social posts, outreach, emails, and any page copy. Use only claims from the tables below. `scripts/policy-guard.mjs` and `scripts/surface-guard.mjs` enforce automated bans, and this file is the list of claims we can prove.

## How to use this file

- Take a claim as written. Do not make it stronger. Do not add a number, a date, a guarantee or a result that is not here.
- Each row has a source (a file and line, or a decision number) and the date a person last checked it against the code. A claim that is older than the code it cites must be checked again before use.
- A row marked `unverified: flag state` rests on a feature switch whose production value no agent could read (switches live in Vercel and in the database, and agents have no way to read their values). Do not use such a claim in an ad, an email or outreach until the user or the Platform lead confirms the switch.
- To use a new claim, add it here first, with its source. Add the source in the same pull request as the copy.
- Money is in Canadian dollars (CAD). The test `src/lib/facts.test.ts` checks the prices, the billing free window, the pause limit and the contact details in this file against the code, so a price change in `src/lib/site.ts` fails the test until this file matches.

Checked date for every row: see its Checked column. Rows dated 2026-12-25 were checked by an agent against the code and the public pages on that day.

## What the product is

| Claim you may use | Source | Checked |
|---|---|---|
| Unica Learning is a personalized math learning program for children in Grades 3 to 12 in Canada. | UNI-223, `src/lib/ai-summary.ts:46` | 2026-12-25 |
| In headlines, kickers, ads and social posts, call it "a personalized math learning program". In a blog body, "workbook" may name the paper book that arrives in the mail. | `src/app/(site)/pricing/page.tsx:22`, D-095 | 2026-12-25 |
| Unica mails paper workbooks made for your child. You scan the finished pages with your phone, Unica marks them, and an AI Teaching Assistant helps when your child is stuck. unverified: flag state (`SCAN_PAGES_ENABLED`, `SCAN_MARKING_ENABLED`, `MAYA_CHAT_ENABLED`); use the same conditions as the marking and Maya rows below. The home page already publishes this claim. | `src/lib/site.ts:48` (HERO.lead) | 2026-11-14 |
| The program is for math. Reading is planned for later. | `src/lib/faq.ts:18`, `src/lib/site.ts:12` | 2026-12-25 |
| Unica is made in Vancouver, BC. | `src/lib/ai-summary.ts:48` | 2026-12-25 |
| Unica works alongside school. It does not replace school. | `src/lib/compare.ts:126`, D-114 | 2026-12-25 |

## Ages, grades and curricula

| Claim you may use | Source | Checked |
|---|---|---|
| The program and signup are for Grades 3 to 12. | UNI-223, `src/lib/assessment/grades.ts` (PUBLIC_GRADES) | 2026-12-25 |
| The workbooks follow the British Columbia (BC) curriculum today. | `src/lib/faq.ts:21`, `src/app/(site)/terms/page.tsx:26` | 2026-12-25 |
| The paid program is open to families across Canada and the United States. If the report offers a workbook waitlist, a family can join it with no card. | Savar, 2026-12-26; `src/lib/assessment-v2-report/purchase.ts`, `src/lib/assessment-start-copy.ts`, `src/app/(site)/pricing/page.tsx:46` | 2026-12-26 |
| The free assessment and workbook delivery cover families across Canada and the United States. | Savar, 2026-12-26; `src/lib/assessment-v2-attempt/regions.ts`, `src/lib/stripe.ts` (SHIPPING) | 2026-12-26 |
| Each book is matched to the child's level and gaps, not only their grade. A child can start behind, at or ahead of their grade. | `src/lib/faq.ts:20`, `src/lib/faq.ts:21` | 2026-12-25 |
| The curriculum page includes a guide to math skills in the existing 30-level sequence, from Kindergarten to Grade 9. | `src/lib/curriculum.ts:1` | 2026-12-25 |
| Province-specific alignment is expanding, so the books may not yet cover every topic in a local curriculum. | `src/app/(site)/pricing/page.tsx:69`, `src/lib/faq.ts:21` | 2026-12-25 |
| A workbook made by the new generator uses its level number as the name, for example Level 5. Previously printed books keep their original U-level names in history. | [UNI-222 label decision](https://github.com/Savar-G/unica-learning/pull/1275), `src/lib/parent-workbook-view.ts` (`bookLevelLabel`) | 2026-12-25 |

## The free assessment and the report

| Claim you may use | Source | Checked |
|---|---|---|
| When the public placement test is on, start with the child's first name and grade without an account. Grades outside the open range go to the assessment waitlist. The account-first flow asks the parent to confirm their email before the test. | `src/lib/assessment-v2-attempt/cutover.ts`, `src/lib/assessment-v2-attempt/live-levels.ts`, `src/app/(product)/start/page.tsx` | 2026-12-25 |
| After an account-free start, sign in or confirm the emailed code. Supply a phone number, the child's location and a math goal to save the report. | `src/components/placement-v2-parent.tsx`, `src/lib/assessment-v2-attempt/claim-route.ts` | 2026-12-25 |
| A report may offer the workbook waitlist. It depends on availability and is separate from the assessment grade waitlist. | `src/lib/assessment-v2-report/purchase.ts` | 2026-12-25 |
| The assessment is free and online. No card is needed for the assessment or the report. | `src/lib/site.ts:15`, `src/app/(site)/pricing/page.tsx:73` | 2026-12-25 |
| The child takes it on a laptop or tablet, alone. | `src/app/(site)/math-assessment/page.tsx:66`, `src/lib/faq.ts:19` | 2026-12-25 |
| The questions start at the child's school grade and adapt to their answers. It also checks number facts. | `src/app/(site)/math-assessment/page.tsx:66`, `src/app/(site)/math-assessment/page.tsx:83` | 2026-12-25 |
| It covers numbers and operations, fractions, patterns, and shapes and measurement. | `src/app/(site)/math-assessment/page.tsx:83` | 2026-12-25 |
| The report shows the child's math level and gaps. The parent gets an email with a link to it, and it stays in the parent's account. The email itself has no results. | `src/lib/assessment-v2-report/results-email.ts`, `src/lib/faq.ts:19` | 2026-12-26 |
| A sample report is public at `/sample-report`. | `src/app/(site)/sample-report/page.tsx:16` | 2026-12-25 |
| A parent can book a free 15-minute results call with a founder. unverified: flag state (`NEXT_PUBLIC_BOOKING_URL` can switch it off). | `src/lib/contact.ts:7` | 2026-11-14 |
| A progress preview on the report says "We can help [Name] reach a grade [n] level by [Month Year]". Code works out the grade and the date from the child's test and the real plan pace. Agents may quote this sentence form for a named child only from the code's number. Agents do not write their own outcome promise. | `src/lib/progress-preview.ts:115` (D-323) | 2026-12-25 |

The child takes the assessment alone, in one sitting (Savar, 2026-11-14). If the child is interrupted, the saved answers wait for them; say "pick up where they left off" only for an interruption, never as a way to split the test.

## Workbooks mailed home

| Claim you may use | Source | Checked |
|---|---|---|
| Each child gets paper workbooks made for them. Each new book is built from how the child did in the last one. | `src/lib/faq.ts:8`, `src/lib/ai-summary.ts:46` | 2026-12-25 |
| The first book starts at the level and gaps the assessment finds. | `src/lib/faq.ts:20`, `src/app/(site)/pricing/page.tsx:57` | 2026-12-25 |
| Level 2 builds the adding and subtracting that Level 3 depends on. | `src/lib/workbook-v2-from-v1-assessment.ts` (Level 2/3 cutoff) | 2026-11-29 |
| Two paper workbooks arrive each month. | `src/app/(site)/pricing/page.tsx:58` | 2026-12-25 |
| The books are mailed home. Delivery is included, across Canada and the United States. | `src/lib/faq.ts:17`, `src/lib/faq.ts:28` | 2026-12-25 |
| The next book arrives before the current one runs out. | `src/lib/faq.ts:17` | 2026-12-25 |
| A child works on paper, on their own, for about 15 to 30 minutes a day, 5 days a week. | `src/lib/ai-summary.ts:48` | 2026-12-25 |
| Daily practice is screen-free. The assessment is online. The parent scans pages on the Unica website with a phone. Nothing needs to be installed. | `src/lib/faq.ts:16`, `src/lib/ai-summary.ts:48` | 2026-12-25 |
| If a family misses a few days, the next book picks up where the child is. If no new pages arrive, the next book reviews what the child last worked on. | `src/lib/faq.ts:23`, `src/lib/faq.ts:24` | 2026-12-25 |
| If a child is struggling, the next book focuses on the gap with extra practice. | `src/lib/faq.ts:15` | 2026-12-25 |
| Children earn points for every finished workbook page and every full week of practice. They trade the points for prizes the parent approves. | `src/app/(site)/rewards/page.tsx:9` | 2026-12-25 |

Do not promise a delivery date or a delivery time. No source gives one.

## Marking pages and the parent dashboard

| Claim you may use | Source | Checked |
|---|---|---|
| The parent takes a photo of each finished page with a phone, on the Unica website. Unica marks the work, shows the gaps, and gives the solutions. unverified: flag state (`SCAN_PAGES_ENABLED`, `SCAN_MARKING_ENABLED`). The home page already publishes this claim. | `src/lib/site.ts:48` (HERO.lead), `src/lib/faq.ts:7` | 2026-11-14 |
| Answers and solutions appear only after the pages are marked. | `src/lib/faq.ts:8` | 2026-12-25 |
| Steps are written on paper, so Unica sees how the child got there, not only the answer. | `src/lib/faq.ts:8` | 2026-12-25 |
| Marking uses AI to read the handwritten answers, and code checks the numeric answers. The AI marks the pages. A parent does not mark any question. | `src/app/(site)/privacy/page.tsx:38`, `src/lib/ai-summary.ts:54` | 2026-12-25 |
| A parent dashboard on the Unica website shows page scans, answer checks, solutions and progress reports. unverified: flag state (`PARENT_DASHBOARD_ENABLED`; the Progress tab is off). | `src/app/(site)/pricing/page.tsx:60` | 2026-11-14 |

Do not say that a human teacher marks every page. Do not say a parent marks or reviews answers.

## Maya, the AI Teaching Assistant

| Claim you may use | Source | Checked |
|---|---|---|
| Maya is Unica's AI Teaching Assistant. When a child is stuck on a workbook question, Maya helps them work it out, one step at a time. | `.design/decisions.md` D-342, `src/lib/faq.ts:13` | 2026-12-25 |
| Maya starts with hints. She asks the child to try the next step. She can show an easier example on a shared board, and she sends the child back to the page. | `src/lib/faq.ts:8`, `src/lib/faq.ts:13`, D-342 | 2026-12-25 |
| Maya already has the question the child is working on. | `src/lib/faq.ts:13`, D-342 | 2026-12-25 |
| Maya is for Grade 3 and up. | D-341, `src/app/(site)/pricing/page.tsx:64` | 2026-12-25 |
| Maya is an AI, not a person or a teacher, and she can make a mistake. Maya will say when she cannot teach a question yet. | `src/app/(site)/terms/page.tsx:31`, `src/lib/faq.ts:13`, `src/lib/faq.ts:14` | 2026-12-25 |
| A parent agrees to the Maya notice before a child's first chat: by starting or restarting a plan, or by choosing I agree on the notice. No plan starts or restarts, and nothing is charged for one, without the parent's agreement to the current notice. A family already on a plan when the notice changes can keep Maya on without agreeing again. The parent's latest own choice decides: a family that asked us to turn Maya off stays off until the parent agrees again. | `src/app/(site)/terms/page.tsx:32`, `src/lib/plan-agreement.ts`, `supabase/migrations/20261222200000_maya_notice_basis.sql` (`maya_notice_turned_off`) | 2026-12-25 |
| Typed chat with Maya opens when the family's plan starts, for Grade 3 and up. A child can send up to 60 messages a day. unverified: flag state (`MAYA_CHAT_ENABLED`, and whether any real family has a started plan). | `src/app/(site)/terms/page.tsx:33` | 2026-11-14 |
| The current family notice includes memory by default for each child in Grade 3 and up. Parents can manage it in Notes from Maya. The team can review progress on similar questions, and future workbooks can include review questions. A parent can clear memory or turn it off. | `src/lib/maya-notice.ts`, `src/components/parent-maya-memory.tsx` | 2026-12-25 |
| In a chat, our code checks each reply before the child sees it. In most calls Maya answers at once, so the math check and the safety check run while she talks. Wrong math is corrected out loud, and a safety concern stops her voice and plays a fixed message. Never write that every call reply is checked first. | `src/lib/maya-notice.ts`, `worker/maya-voice/src/live.ts` | 2026-12-25 |
| Maya stops the math when a child writes something that suggests they may not be safe. | `src/app/(site)/terms/page.tsx:33` | 2026-12-25 |

Voice calls with Maya are not released to families. See "Never say" below. Do not write that a child "calls" Maya in new copy.

## Price and when a family pays

| Claim you may use | Source | Checked |
|---|---|---|
| Math is CAD 79.99 a month for the first child in Canada and USD 55.99 in the United States. | `src/lib/site.ts` (PLAN_PRICES), `src/lib/subscription-plan.ts` | 2026-12-26 |
| Each additional child is CAD 59.99 a month in Canada and USD 39.99 in the United States. | `src/lib/site.ts` (PLAN_PRICES), D-306, D-324 | 2026-12-26 |
| Delivery is included in every plan. Families in Canada pay in Canadian dollars and families in the United States pay in US dollars. | `src/app/(site)/pricing/page.tsx:23`, `src/app/(site)/terms/page.tsx:24` | 2026-12-25 |
| The first payment is taken after delivery of the first workbook is confirmed. The monthly price then repeats for each enrolled child until the parent cancels. | `src/lib/family-plan-words.ts:18` (`firstPayment`), `src/app/api/admin/cards/[id]/start/route.ts:48` (no plan starts without a delivery record), `src/app/(site)/terms/page.tsx:41` | 2026-12-25 |
| Nothing is charged when the parent adds a card. A card is added after the report, only if the family wants to continue. | `src/app/(site)/pricing/page.tsx:46`, `src/lib/faq.ts:26` | 2026-12-25 |
| Unica Learning costs less than a typical learning centre. BC learning centre pages list about CAD 170 to 220 per subject a month. | `src/lib/faq.ts:10`, D-114 | 2026-12-25 |

Do not write "money-back guarantee".

Do not promise a free month to every family (founder decision, 2026-12-22). A free month is only for families the founders choose. Families who saved a card under the earlier offer keep theirs, and only their own screens and emails may mention it. Billing follows the same rule: see "What billing does today" under "Never say".

## Cancel, pause and delete

| Claim you may use | Source | Checked |
|---|---|---|
| A parent can cancel at any time. The parent signs in and uses the Cancel plan button on the plan page, uses the link in the reminder email if the family gets one, or emails contact@unicalearning.com. | `src/app/(site)/terms/page.tsx:49`, D-222 | 2026-12-25 |
| If a parent cancels before the first charge, the parent pays nothing. A cancellation takes effect at the end of the month the family is in. | `src/app/(site)/terms/page.tsx:49`, D-222 | 2026-12-25 |
| After the first workbook arrives, a parent can pause one child from the account for up to 8 weeks a year. The next book starts where the child left off. | `src/lib/plan-pause.ts:14`, `src/lib/faq.ts:22`, `src/app/(site)/terms/page.tsx:49`, D-247 | 2026-12-26 |
| If the account page offers it, a parent can delete one child or the whole family from the account. Deleting stops the plans at once. There is no refund for time already paid. | `src/app/(site)/terms/page.tsx:36`, `src/app/(site)/terms/page.tsx:38`, D-247 | 2026-12-25 |
| A parent can ask Unica to delete the family's data at any time. | `src/lib/faq.ts:25`, `src/app/(site)/terms/page.tsx:38` | 2026-12-25 |

## Referrals

| Claim you may use | Source | Checked |
|---|---|---|
| A family can share its permanent referral code or link. A family that has never paid enters the code before its first payment. It gets 50% off one paid month for each enrolled child. After that family's first successful nonzero subscription payment, the referring family gets the same benefit. Separate referrals give separate discounted months. Rewards never expire. unverified: flag state (the Stripe webhook events and key permissions that referral payments need must be confirmed live before release). The pricing page and the FAQ already publish this claim. | `src/app/(site)/pricing/page.tsx:52`, `src/lib/faq.ts:6`, `src/app/(site)/terms/page.tsx:44` | 2026-12-22 |

Use the pricing page wording. Keep the full rules on `/terms#referrals`. Do not use referrals in an ad or in outreach until the payment path is confirmed live.

## Privacy and the child's data

| Claim you may use | Source | Checked |
|---|---|---|
| Card details are held by the payment provider. Unica does not store them. | `src/app/(site)/privacy/page.tsx:46` | 2026-12-25 |
| Unica uses a child's work to plan the next book and to show progress. Unica does not sell it. A parent can ask for it to be deleted at any time. | `src/lib/faq.ts:25` | 2026-12-25 |
| The signup collects the parent's name, email, phone number and password (or Google sign-in), and each child's first name, grade and province. | `src/app/(site)/privacy/page.tsx:24`, `src/components/account-signup.tsx` | 2026-12-25 |
| A child's drawings are stored privately. The parent and the authorized Unica team can see them after sign-in. | `src/app/(site)/privacy/page.tsx:40` (D-084) | 2026-12-25 |
| A private photo of a finished workbook page loses its location and camera details. Unica does not keep the original camera file. The parent can delete the photo at any time. | `src/app/(site)/privacy/page.tsx:37` | 2026-12-25 |
| When a family or child is deleted, v1 test copies keep no names, contact details, drawings, typed work, free text or link to the family. Saved v2 placement tests and answers are deleted without a copy. | `src/app/(site)/privacy/page.tsx:104`, D-119 | 2026-12-25 |
| Unsaved v2 placement tests become eligible for deletion after seven days. A daily job removes them. A report email goes to the confirmed account address after a save, and the saved report remains available if the email does not arrive. | `src/lib/assessment-v2-attempt/cleanup.ts`, `src/app/(site)/privacy/page.tsx:26`, `src/app/(site)/privacy/page.tsx:94` | 2026-12-25 |
| Unica counts visits to public pages with no cookie and no IP address. | `src/app/(site)/privacy/page.tsx:65` | 2026-12-25 |
| Unica does not send account names, email addresses or account identifiers to the AI that reviews a child's work. | `src/app/(site)/privacy/page.tsx:44` | 2026-12-25 |

Name no provider outside `/privacy` and `/terms`. Write "our payment provider" and "an AI service", not the company names.

## Company

| Claim you may use | Source | Checked |
|---|---|---|
| The brand is Unica Learning. | `src/lib/site.ts:1` (BRAND), `src/lib/contact.ts:1` | 2026-12-25 |
| The mailing address is 16557 87A Ave, Surrey, BC V4N 5B2. | `src/lib/contact.ts:2` (MAILING_ADDRESS) | 2026-12-25 |
| The support email is contact@unicalearning.com. The website is unicalearning.com. | `src/lib/contact.ts:5`, `src/lib/contact.ts:4` | 2026-12-25 |
| The founders are Savar and Cedric. Their names go on `/our-story` and on founder-signed emails only, not on the home page. | `src/lib/contact.ts:3` (FOUNDERS_SENDER_NAME, D-060) | 2026-12-25 |
| The company was incorporated as Unica Learning Inc. in November 2026 (federal corporation, effective 2026-11-06). The site and legal pages still say "Unica Learning" with no "Inc.". Use "Unica Learning" in all copy until `/terms` and `/privacy` name the legal entity. | vault note on the incorporation, `src/lib/contact.ts:1` | 2026-11-14 |

## Never say

### Copy rules (binding, enforced in part by `scripts/policy-guard.mjs`, `scripts/repo-guard.mjs` and `scripts/surface-guard.mjs`)

- No proof we do not have: no ratings, review counts, family counts, press logos, outcome percentages or testimonials. The one exception is the home page parent reviews strip, with exact words, a role label and no name (D-338).
- Outcome claims are allowed (D-323) only as the code-computed progress preview (`src/lib/progress-preview.ts:1`). Do not invent a result, a grade gain or a date.
- Name no competitor brand outside `/resources` and `/blog`. Compare against categories: learning centres, private tutors and online practice apps. Where a competitor is named, cite their own page, give a date, and do not disparage them. (`scripts/policy-guard.mjs`, D-064, D-074, D-152)
- Never write "Pagewise". The brand is Unica Learning. (`scripts/repo-guard.mjs`)
- Do not map one curriculum level to one grade. Show a grade only as a rough band. (`src/lib/curriculum.ts:1`)
- Do not write "money-back guarantee" (`scripts/policy-guard.mjs`). Do not promise a delivery time. Do not call the plan "workbooks" in marketing copy.
- Write in plain language. Name no ticket, decision number, file path or flag in customer words.

### What billing does today (do not advertise)

The rows below describe the code. They are not claims for public copy.

| Billing fact | Source | Checked |
|---|---|---|
| A family pays its first month when the first workbook arrives and an admin starts the plan. | `supabase/migrations/20261222190000_family_free_months.sql` (`guard_family_free_window`), `src/lib/stripe.ts` (`startPlan`) | 2026-12-22 |
| A family with a free month record is free for 30 days, and the 30 days start when the first workbook arrives and an admin starts the plan. The first charge comes when the 30 days end. A family gets the record from an admin on its family page, or because it saved a card or started a plan under the earlier offer. Before any parent page, payment page or email names the free month, the database records that this family was told. From then on, nobody can take it back. | `supabase/migrations/20261222190000_family_free_months.sql` (`family_free_months`), `src/components/admin-free-month.tsx`, `src/lib/site.ts:22` (TRIAL_DAYS) | 2026-12-22 |
| A family with a free month has one free window. A sibling who starts inside it gets only the time that is left. A sibling who starts after it pays at once. The family's first plan uses up the month, free or paid, and deleting a child does not bring it back. | `supabase/migrations/20261109041204_family_plan_history_admission.sql:74`, D-306, D-324 | 2026-12-22 |
| A child whose own finished payment page promised 30 free days gets 30 days from the day that child's plan starts, whatever a sibling did in between. A page opened before the shared family window went live on 2026-11-09 always counts as that promise. For a later page from the site before 2026-12-22, the page counts when it was opened before the family's first plan started. A page opened after that start showed the family's shared free window, and the child gets only what is left of it. The time the page was opened decides, not the time we processed it. The promise is used once and never covers a restart. | `supabase/migrations/20261222190000_family_free_months.sql` (`keep_checkout_free_month`, `child_free_month_owed`, `start_with_promised_free_month`) | 2026-12-25 |
| Before the plan starts, every price a parent reads is the most the family can pay, with the reasons it can be less: the sibling price and a referral benefit. The payment page, emails and terms say "at most CAD 79.99". The assessment page says "CAD 79.99". | `src/lib/family-plan-words.ts` (`paymentWords`), `src/lib/assessment-summary.ts`, `src/components/start-plan.tsx` | 2026-12-26 |
| A family that signed up with the St. Matthew's code gets 50% off its first paid month. The discount is a Stripe coupon that a person must create (`unica-st-matthews-half-v1`). Until it exists, and for a first plan that starts with a free month, the start is refused and nothing is charged. | `src/lib/signup-discount-server.ts`, `src/components/signup-pause.tsx` | 2026-12-22 |
| Stripe, not Unica, emails the parent 7 days before the first charge, and only when the plan starts with a free month or another delayed first charge (a trial end) with at least 7 days of free time left. | `src/lib/plan-reminder.ts:5` (`planReminderDue`), `src/lib/stripe.ts` (`trial_end`), D-222 | 2026-12-22 |

### Built in code but not released: do not advertise

Each row below has a feature that exists in the repo and is off, held for approval, or only partly open. Do not write about it as if families have it.

| Feature | Why you must not advertise it | Source |
|---|---|---|
| Voice calls with Maya | The privacy text and notice version `2026-12-22` cover calls. Each family must agree to that version first, or already be on a plan when the notice changes. D-293 put voice after chat, and D-336 later made it part of the MVP. The FAQ, the home parent note and `/llms.txt` already say "call Maya" (D-343), and `/terms` also describes voice. Treat voice as unverified: flag state (`MAYA_VOICE_ENABLED`, `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, and the voice worker). Do not repeat the claim in new copy until the user confirms it. | D-293, D-336, D-343 |
| Maya chat for every family | Chat opens for a child with a started plan, or for families an admin lists. Test families have it too. unverified: flag state (`MAYA_CHAT_ENABLED`). | `src/app/(site)/terms/page.tsx:33` |
| Progress tab in the parent dashboard | Off until the skill map review (#194). | `PROGRESS_TAB_ENABLED` |
| Parent dashboard for every family | The switch stays off until the user approves. Today families with an open plan and test families get it. unverified: flag state (`PARENT_DASHBOARD_ENABLED`). | D-249 |
| Monthly summary email | Off until the user approves real-parent email. | `MONTHLY_SUMMARY_EMAIL_ENABLED` |
| Scan reminder emails | Test-only until the family launch. The privacy page says "when scan reminders become available". | `WORKBOOK_SCAN_REMINDERS_ENABLED`, `src/app/(site)/privacy/page.tsx:39` |
| Fix mistakes with Maya after a marked page | Stays disabled until S9 and #337 are released. | #337 |
| Reading program | Planned for later. Math only today. | `src/lib/faq.ts:18` |
| Workbooks that follow a curriculum outside BC | Not made yet. Families across Canada and the United States can buy the BC-curriculum workbooks. A report from the older test still puts a family outside BC on the waitlist. | `src/lib/faq.ts:21`, `src/lib/signup.ts` (OPEN_CURRICULA) |
| Workbooks matched to US state standards | Not made. US families get the BC-curriculum workbooks. | `src/app/(site)/math-assessment/us/page.tsx` |
| A first-month discount for a referred family beyond what the pricing page says | The rules are in the terms. Do not paraphrase them. | `src/app/(site)/terms/page.tsx:44` |

## Open conflicts to settle

These are places where the code, the site copy and the decision records disagree. A person must settle them. Agents use the safer reading until then.

1. Voice: settled 2026-11-14. Savar keeps the existing voice copy on the FAQ, the home parent note, `/llms.txt` and `/terms`; do not remove it. Family voice is still not released (#992), so do not add voice to new copy until it is.
2. "One sitting": settled 2026-11-14. Savar says the assessment is done in one sitting. The assessment page now says "in one sitting" (`src/app/(site)/math-assessment/page.tsx:66`), and the old line "They can pause and return to their saved answers" is gone.
3. The legal entity: Unica Learning Inc. exists, but the site still says "Unica Learning". Safer reading: use "Unica Learning".

## Private customer activity (pending hosted setup)

- The new activity implementation records signed-in visits and scanner/Maya attempts only after optional-analytics consent. It links fixed safe labels and owned references to the family. It hides optional records after 90 days and removes up to 10,000 expired records in each daily keepalive run. Service failure or backlog can delay removal. Private team notes are separate, bounded to 2,000 characters and deleted with the linked family or child. Sources: `src/lib/customer-activity.ts`, `src/lib/customer-activity-client.ts`, `src/app/api/account/activity/route.ts`, `supabase/migrations/20261117040357_customer_activity.sql`. Status on 2026-11-16: implementation only; hosted setup and browser review pending.
