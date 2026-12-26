-- Lets GPT-6.1 Terra on Azure do the first reading of a sent page, at about 40% of the price of Claude Sonnet 5.5.
-- Apply before deploying the Terra default. Without this rule every Terra call answers "price-unverified" and the page
-- stays unmarked. The hold for one call is USD 0.125: 80,000 input tokens at USD 1.25 per million (the cache write price)
-- and 4,096 output tokens at USD 5 per million need USD 0.1205. A test page used about 6,800 input tokens.
-- To go back, set SCAN_MARKING_MODEL=anthropic/claude-sonnet-5.5 and redeploy. The Sonnet and Opus rules stay the same.
begin;

update public.scan_marking_prices
  set maximum_micros = 125000, verified_at = now(), enabled = true,
    evidence = jsonb_build_object(
      'model', 'openai/gpt-6.1-terra', 'endpoint', 'azure',
      'source', 'OpenRouter /api/v1/models/openai/gpt-6.1-terra/endpoints, 2026-12-25',
      'pricing', jsonb_build_object('promptUsdPerToken', '0.000001', 'cacheWriteUsdPerToken', '0.00000125', 'completionUsdPerToken', '0.000005'),
      'hold', jsonb_build_object('micros', 125000, 'basis', '80000 cache-write input tokens plus 4096 output tokens')
    )::text
  where model = 'openai/gpt-6.1-terra';

do $migration$
declare
  definition text := pg_get_functiondef('public.scan_marking_automatic_command(text,uuid,uuid,uuid,jsonb)'::regprocedure);
  before constant text := $sql$if price.model <> 'anthropic/claude-sonnet-5.5' and p_data->>'evaluation'$sql$;
  after constant text := $sql$if price.model not in ('anthropic/claude-sonnet-5.5', 'openai/gpt-6.1-terra') and p_data->>'evaluation'$sql$;
begin
  if not exists (select 1 from public.scan_marking_prices where model = 'openai/gpt-6.1-terra' and enabled) then
    raise exception 'The Terra price row is missing';
  end if;
  if length(definition) - length(replace(definition, before, '')) <> length(before) then
    raise exception 'Expected one first-reading model rule in scan_marking_automatic_command';
  end if;
  execute replace(definition, before, after);
end
$migration$;

commit;
