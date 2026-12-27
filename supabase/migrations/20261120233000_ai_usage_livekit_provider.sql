-- D-394: Maya's turn model runs on LiveKit Inference. Its usage rows carry provider 'livekit'. Additive: the check
-- allows one more value; no row changes.
-- 2026-12-15: begin / set local lock_timeout and statement_timeout / commit added for the repo guard (#1630). It was
-- applied on 2026-12-08 in one transaction with a 5 s lock timeout; the DDL below is unchanged.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

alter table public.ai_usage_events drop constraint ai_usage_events_provider_check;
alter table public.ai_usage_events add constraint ai_usage_events_provider_check
  check (provider in ('openrouter', 'anthropic', 'subscription', 'livekit'));

commit;
