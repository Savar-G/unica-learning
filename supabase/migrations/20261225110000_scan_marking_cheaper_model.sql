-- Lets GPT-6.1 Terra on Azure do the first reading of a sent page, at about 40% of the price of Claude Sonnet 5.5.
-- Nothing changes when this is applied: the site keeps asking for Sonnet until SCAN_MARKING_MODEL is set to
-- openai/gpt-6.1-terra. Apply this first, because without it every Terra call answers "price-unverified" and the page
-- stays unmarked. The hold for one call is USD 0.125: 80,000 input tokens at USD 1.25 per million (the cache write price)
-- and 4,096 output tokens at USD 5 per million need USD 0.1205. A test page used about 6,800 input tokens.
-- To go back, remove SCAN_MARKING_MODEL. The Sonnet and Opus rules stay the same.
begin;

update public.scan_marking_prices
  set maximum_micros = 125000, verified_at = now(), enabled = true,
    evidence = 'OpenRouter openai/gpt-6.1-terra on azure, read 2026-12-24: USD 1 input, 1.25 cache write and 5 output per million tokens.'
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
