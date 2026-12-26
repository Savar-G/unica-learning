-- Marking holds an amount against the USD 50 monthly cap for each model call, then replaces it with the real charge.
-- The old hold priced the model's full 1,000,000-token input: USD 4.04 for Sonnet, 8.08 for Opus. Only 12 Sonnet calls fit
-- under the cap at once for all families, and 12 calls with no reported cost would stop marking until the next month.
-- The new hold is USD 0.25 for Sonnet: 4,096 output tokens at USD 10 per million, plus about 104,000 input tokens at USD 2
-- per million. The largest of 355 real calls used 11,210 input tokens and cost USD 0.0304. Opus stays at twice the Sonnet hold.
-- The cap, the half-of-cap limit for second looks and the settlement rules do not change. A charge above its hold is still
-- refused and keeps the hold. To undo: set maximum_micros back to 4040960 and 8081920.
update public.scan_marking_prices p
set maximum_micros = n.hold,
    evidence = (p.evidence::jsonb || jsonb_build_object('hold', jsonb_build_object(
      'micros', n.hold, 'previousMicros', p.maximum_micros, 'setOn', '2026-12-25',
      'basis', '4096 output tokens plus about 104000 input tokens at list price; largest real call 11210 input tokens')))::text
from (values ('anthropic/claude-sonnet-5.5', 4040960, 250000), ('anthropic/claude-opus-5.5', 8081920, 500000)) as n(model, old, hold)
where p.model = n.model and p.maximum_micros = n.old;
