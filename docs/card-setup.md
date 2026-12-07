# Card setup from a report

A parent chooses a plan on a child's report and adds a card on our payment provider's page (Stripe Checkout in setup mode, `reportCardSetupUrl` in `src/lib/stripe.ts`). Setup mode stores the card for later. It does not charge it. The plan starts later, when the first workbook arrives (see `docs/facts.md`).

## Who records a card

`card_setups.card_saved_at` is the site's copy of a card Stripe saved. These paths can write it, all through `CardStore.record` (`src/lib/saved-card-server.ts`):

- the thank-you page after Checkout (`src/app/(product)/thank-you/page.tsx`, `recordCardSaved`);
- the Stripe webhook's `checkout.session.completed` for a report's setup Checkout (`src/lib/card-checkout.ts`), for a parent who closes the tab before the thank-you page loads. It reads the session again from Stripe with its SetupIntent. A record that does not finish answers 500, so Stripe sends the event again. Any other Checkout answers 204;
- the report's card check and the plan click (`checkReportCard`, `startCard` in `src/lib/next-step-server.ts`, through `checkCard`);
- the welcome sweep for a closed Checkout tab (`runWorkbookWelcomes` in `src/lib/workbook-email-server.ts`);
- the first pages email check (`src/lib/first-pages-email-store.ts`, through `checkCard`).

The Stripe webhook's card events (`CARD_EVENTS` in `src/app/api/stripe-webhook/route.ts`) only bring Stripe to the newest card of a row that is already saved (`child_card_updates`). They never write `card_saved_at`.

Deploy step: the webhook endpoint in the Stripe Dashboard must send `checkout.session.completed` (in addition to its current events). Without it, a closed tab is found only by the report's check, the plan click, the first pages email check or the welcome sweep.

## The offer is checked again when the card is recorded (UNI-360)

A child's region can change in another tab while Stripe's page is open (the Account form, the report's region form, a v2 claim). The report may then stop offering the plan, for example for a US state with no price yet.

Every record:

1. reads the report's purchase decision now (`cardDecision` in `src/lib/card-offer-server.ts`, which uses `attemptPurchase` and `opensCardPage`, the one source), with the inputs it read: the v2 attempt and the child's country and province;
2. calls `record_report_card_v1` (migration `20261207050000_card_offer_recheck.sql`) with those inputs and the answer. The function locks the parent (`FOR SHARE`), the attempt (`FOR SHARE`) and the child (`FOR NO KEY UPDATE`), in the order of `supabase/migrations/LOCK_ORDER.md`, and compares the inputs with the rows. When they differ it writes nothing and answers `changed`, and the store decides again (up to 3 times, then the result is unknown). Otherwise it writes the saved mark when the plan is offered, or one `card_setup_alerts` row when it is not.

A card saved before stays saved. `card_setups.card_saved_session` keeps the Checkout Session whose card was recorded. That session reads as saved again at once. Another session's card on the same row is checked against the report on its own: when the report still offers the plan it reads as saved (the row and its plan do not change), and when it does not, that session writes its own alert and the parent sees "This card was not added." Rows saved before the column existed have no session, so every session reads as saved for them. A v1 report's call to action is stored with the report and does not move with the region.

Recovery (the report's check, the plan click, the sweep) tries every card Stripe saved for the row, oldest first, until one is recorded. An older session that is refused cannot hide a newer one the report offers.

## What the parent sees

- Recorded: "Your card is saved."
- Refused: "Your plan has not started." The page says that the report does not offer a plan right now, that no plan was started and that the card was not charged, with the support email. It does not guess at the cause.
- Refused, for a second card when the first card stays saved: "This card was not added." The page says that this card was not added or charged and that the card added before stays saved, with the support email.
- Unknown (the record did not finish): "We are still checking your card." It says nothing was charged, asks the parent not to add the card again, and gives the support email. An unknown result never says the card is saved.

## What the team sees

A refused card writes one alert per Checkout Session in `card_setup_alerts` (service-only). `/admin/health` counts open alerts as "Cards added after the report stopped offering a plan" (`card_refused` in `admin_health_v2`) and links to `/admin/card-alerts`, where an admin marks an alert resolved after contacting the family. That page shows every open alert, then up to 200 resolved in the last 30 days. Test families follow the "Show test families" switch. The pages do not poll.
