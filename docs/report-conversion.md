# Report conversion events

When `REPORT_V2_ENABLED=on`, an owning parent in a marked test family can record a report view or a call click from their v2 report. The ledger excludes staff, including staff marked as tests. It rechecks ownership, completion and test membership on every write. The private key table maps attempts to random UUIDs. The ledger records only that UUID, an event name, the report status, cohort flags and a timestamp.

A view is recorded after the redesigned report response, once per report per UTC day. The existing report fallback does not count. Prefetches, visits to the plan or waitlist step, and returns from a cancelled card setup do not count. The on-screen call link records intentional clicks through `/r/call` and then redirects to the configured booking page. The redirect sends the opaque report key only to Cal.com, after a successful click write and when the booking webhook is configured. Clicking again records a new click.

For later conversion measurement, use the first view as the cohort snapshot. Exclude Clear and reports where the child already had a workbook, plan or saved card when viewed. Before the new checkout schema lands, every saved card counts toward the existing-plan exclusion.

## Confirmed calls

For the results call, a Cal.com `BOOKING_CREATED` delivery uses `/api/cal-webhook` and the server-only `CAL_WEBHOOK_SECRET`. The endpoint requires the v2 flag and the secret, and verifies the signature over the raw body. Only the opaque report key and a digest of the booking UID reach the database. The booking receipt and event commit together under the report's current owner and test-family eligibility.

The endpoint returns `204` for recorded bookings or unmatched report keys, `409` for duplicates, `401` for invalid signatures, and `503` when disabled or the write is unavailable. Until the webhook is configured, call clicks are the booking proxy.

For rollout, enable the subscription only after the booking migration, the test-family report flag and the webhook secret are in place. Send one authorized test booking to verify that its opaque key survives the link. Pause the subscription before turning the report flag off to avoid retries on ordinary bookings.

## Follow-ups

- When the rushed-result interstitial lands, schedule the view after that gate so a parent who chooses a retake does not record a report view.
- After R7 lands, use a new migration for checkout attribution. Use the accepted session to associate the report key and record a plan start once per report. Preserve the 14-day attribution window and the existing verified acceptance path. At that point, distinguish a v2 checkout card from a card already saved on the legacy path. The original attribution implementation is pinned at [e3834916](https://github.com/Savar-G/unica-learning/commit/e383491667fa03b5784eb80b9ce37ed146c2393c).
