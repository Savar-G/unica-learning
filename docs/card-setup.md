# Card setup from a report

A parent chooses a plan on a child's report and adds a card on our payment provider's page (Stripe Checkout in setup mode, `reportCardSetupUrl` in `src/lib/stripe.ts`). Setup mode stores the card for later. It does not charge it. The plan starts later, when the first workbook arrives (see `docs/facts.md`).

## Who records a card

`card_setups.card_saved_at` is the site's copy of a card Stripe saved. These paths can write it, all through `CardStore.record` (`src/lib/saved-card-server.ts`):

- the thank-you page after Checkout (`src/app/(product)/thank-you/page.tsx`, `recordCardSaved`);
- the Stripe webhook's `checkout.session.completed` for a report's setup Checkout (`src/lib/card-checkout.ts`), for a parent who closes the tab before the thank-you page loads. It reads the session again from Stripe with its SetupIntent. A record, or a refused card's removal, that does not finish answers 500, so Stripe sends the event again. A family or child being deleted answers 204. Any other Checkout answers 204;
- the report's card check and the plan click (`checkReportCard`, `startCard` in `src/lib/next-step-server.ts`, through `checkCard`);
- the welcome sweep for a closed Checkout tab (`runWorkbookWelcomes` in `src/lib/workbook-email-server.ts`);
- the first pages email check (`src/lib/first-pages-email-store.ts`, through `checkCard`).

The Stripe webhook's card events (`CARD_EVENTS` in `src/app/api/stripe-webhook/route.ts`) only bring Stripe to the newest card of a row that is already saved (`child_card_updates`). They never write `card_saved_at`.

Deploy step: the webhook endpoint in the Stripe Dashboard must send `checkout.session.completed` (in addition to its current events). Without it, a closed tab is found only by the report's check, the plan click, the first pages email check or the welcome sweep.

## The offer is checked again when the card is recorded (UNI-360)

A child's region can change in another tab while Stripe's page is open (the Account form, the report's region form, a v2 claim). The report may then stop offering the plan, for example for a US state with no price yet.

V2 report Checkout uses `record_report_checkout` (UNI-367). The database verifies the registered session and current offer, then commits acceptance with any new start. A verified ineligible session writes its alert in the same transaction. A return to an older accepted report opens the current report without removing the winning card.

The UNI-360 writer is retained for legacy and v1 completion:

1. reads the report's purchase decision now (`cardDecision` in `src/lib/card-offer-server.ts`, which uses `attemptPurchase` and `opensCardPage`, the one source), with the inputs it read: the v2 attempt and the child's country and province;
2. calls `record_report_card_v1` (migration `20261207180000_card_offer_recheck.sql`) with those inputs and the answer. The function locks the parent (`FOR SHARE`), the attempt (`FOR SHARE`) and the child (`FOR NO KEY UPDATE`), in the order of `supabase/migrations/LOCK_ORDER.md`, and compares the inputs with the rows. When they differ it writes nothing and answers `changed`, and the store decides again (up to 3 times, then the result is unknown). Otherwise it writes the saved mark when the plan is offered, or one `card_setup_alerts` row when it is not.

A card saved before stays saved. `card_setups.card_saved_session` keeps the Checkout Session whose card was recorded. That session reads as saved again at once. Another session's card on the same row is checked against the report on its own: when the report still offers the plan it reads as saved (the row and its plan do not change), and when it does not, that session writes its own alert and the parent sees "This card was not added." A v1 report's call to action is stored with the report and does not move with the region.

Rows saved before the column existed have no session (three rows at the time of UNI-360). For them it is not known which session saved the row, so the row never changes and no card is removed. A new session is still checked against the report: when the report offers the plan it reads as saved; when it does not, that session writes its alert for the team (`legacy_unverified` in the answer) and the parent still sees "Your card is saved."

## A refused card is removed from the customer

Stripe attaches the card to the customer when Checkout finishes, before the site checks the offer. A plan start charges the customer's default card, else the newest card on the customer (`planCard` in `src/lib/stripe.ts`). So a refused card would stay attached and could become the card a later plan start charges.

When either report Checkout writer answers `refused` (a first card, or a second card on a saved row), every path removes that session's card from the customer (`paymentMethods.detach`, `CardProvider.release` in `src/lib/saved-card-server.ts`, called from `recordConfirmedCard` in `src/lib/saved-card.ts`). It removes only the payment method of that session's SetupIntent. It keeps the card, and says nothing about removing it, when it is the customer's default, the default of a subscription that is not canceled, or a card the site recorded for a plan (a plan start in `plan_starts` or a card update in `child_card_updates`, read with `report_card_methods_in_use_v1`). The page then shows "We are still checking your card." and the alert stays for the team.

A card already removed counts as done, so the webhook, the thank-you page and the sweep can all meet the same session. A removal that fails for another reason gives an unknown result: the webhook answers 500, so Stripe sends the event again, and the thank-you page shows "We are still checking your card."

A refused session stays refused. Its card was removed, so it is never recorded later, even when the report offers the plan again (its alert marks it). The parent adds the card again from the report, and that new session is checked on its own.

Recovery (the report's check, the plan click, the sweep) tries every card Stripe saved for the row, oldest first, until one is recorded. An older session that is refused cannot hide a newer one the report offers.

## What the parent sees

- Recorded: "Your card is saved." A stale v2 return can open the current report.
- Refused: "Your plan has not started." The page says that the report does not offer a plan right now, that no plan was started and that the card was removed and not charged, with the support email. It does not guess at the cause.
- Refused, for a second card when the first card stays saved: "This card was not added." The page says that this card was removed and not charged and that the card added before stays saved, with the support email.
- Unknown (the record or the removal did not finish), or a refused card that a plan uses, so it stays: "We are still checking your card." It says nothing was charged, asks the parent not to add the card again, and gives the support email. An unknown result never says the card is saved or removed.
- The family or child is being deleted: the generic words ("Thank you for your interest."). Nothing is recorded, and the webhook takes the event with 204.

## What the team sees

A refused card writes one alert per Checkout Session in `card_setup_alerts` (service-only). `/admin/health` counts open alerts as "Cards added after the report stopped offering a plan" (`card_refused` in `admin_health_v2`) and links to `/admin/card-alerts`, where an admin marks an alert resolved after contacting the family. That page shows every open alert, then up to 200 resolved in the last 30 days. Test families follow the "Show test families" switch. The pages do not poll.

## Who may settle a plan start

A plan start is one numbered generation in `plan_starts` with one Stripe idempotency key. These rules hold for a first plan, a sibling's plan and a restart, whoever pressed the button.

1. `claim_plan_start` creates the generation and gives it to one request in one transaction, under the family's lock. The price and the free days are checked in the same transaction, so a start whose terms changed leaves nothing behind.
2. Right before the only request that creates the subscription, `send_plan_start` marks the generation as sent. It answers no when another request holds the generation, when it is closed or when it is 23 hours old. On a no, nothing is sent.
3. A generation that nobody sent is closed by its own request, or by the next claim after 60 seconds. The first request can then never send it.
4. A generation that was sent becomes `started` only when Stripe holds a subscription with its exact key. Only the request that sent it, while it still holds it, may close it as `refused` on Stripe's answer. Another request may take it over after 60 seconds, but only to send the same key again.
5. While a generation is open, there is no next one. When no answer ever comes, an admin ends it after 24 hours, after a look in Stripe. The family can then start again.

| Path | What it may do |
|---|---|
| Admin start, first child or sibling; restart; "Check restart" | claim, send, refuse its own, take over after 60 seconds |
| Webhook and daily check (`checkOpenStart`) | settle as `started` by the exact key, or alert the team after 24 hours |
| Admin's "end this start" (`team_end_plan_start`) | end it after 24 hours |
| The site before migration 20261222190000 | settle its own starts; it cannot refuse one that a newer request holds |

`supabase/tests/family_free_month.mjs` tests the database side with two connections, and `src/lib/card-reconcile.test.ts` tests overlapping requests.
