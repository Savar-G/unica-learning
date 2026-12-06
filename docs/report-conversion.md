# Report conversion

The signed-in v2 results page records views once per report per UTC day. The report call link uses `/r/call`, which records an owner's click before redirecting to the configured booking page. Staff accounts are excluded. A prefetch does not count as a visit. When the rushed retake offer is added, it must return before the full results view is recorded.

The reporting key is an opaque UUID. The Stripe setup metadata carries it separately from the identifiers used to validate the checkout. The existing setup acceptance records a plan start for that report. For older setup sessions without this key, the ledger uses the child's last view within the 14 days before acceptance. The result does not depend on the parent returning to the site after Checkout.

Run [the conversion query](../supabase/queries/report_conversion.sql) in a privileged SQL session. It groups reports by the status at their first view and counts plans started within 14 days. Clear and reports that already had a plan at first view are excluded. The clicked event is the proxy for bookings until the booking webhook is enabled.
