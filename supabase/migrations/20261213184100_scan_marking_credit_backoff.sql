-- A documented OpenRouter 402 arrived before generation. Keep its audit row, free its hold, and
-- stop admission across the marking key until the provider's cooldown passes.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

alter table public.scan_marking_spend add column credit_retry_at timestamptz;
create index scan_marking_spend_credit_retry_idx on public.scan_marking_spend (credit_retry_at)
  where credit_retry_at is not null;

alter table public.scan_marking_dispatches
  drop constraint scan_marking_dispatches_clean_failure_check,
  add constraint scan_marking_dispatches_clean_failure_check check (clean_failure in ('rate-limit','credit-limit')),
  drop constraint scan_marking_dispatches_attempt_check,
  add constraint scan_marking_dispatches_attempt_check check (attempt >= 1);
alter table public.scan_marking_jobs
  drop constraint scan_marking_jobs_dispatches_check,
  add constraint scan_marking_jobs_dispatches_check check (dispatches >= 0);

-- compat: the existing marking commands return the same statuses for all inputs sent by deployed callers.
-- compat: recovery still returns the same photo/parent/child rows, omitting answer work during a credit cooldown.
do $migration$
declare
  definition text := pg_get_functiondef('public.scan_marking_automatic_command(text,uuid,uuid,uuid,jsonb)'::regprocedure);
  recovery text := pg_get_functiondef('public.recover_scan_marking_oldest(integer)'::regprocedure);
  prior text[];
  revised text[];
  needle text := $old$and c.printed_revision=p.printed_revision and c.state='ready' and public.scan_marking_sheet_current(c.result)))$old$;
  i integer;
begin
  prior := array[
    $old$      if p_data->>'failure' is distinct from 'rate-limit' or p_data->'status' is distinct from '429'::jsonb
        or jsonb_typeof(p_data->'body') is distinct from 'string' or length(p_data->>'body')>20000 then return 'true'; end if;$old$,
    $old$evidence->'error'->'code' is distinct from '429'::jsonb$old$,
    $old$          or public.scan_marking_evaluation_has_generation(evidence) then return 'true'; end if;$old$,
    $old$update public.scan_marking_dispatches d set clean_failure='rate-limit'$old$,
    $old$        update public.scan_marking_spend set charged_micros=0,settled_at=now() where id=p_token and charged_micros is null;$old$,
    $old$d.id=p_token and d.clean_failure='rate-limit' and x.charged_micros=0$old$,
    $old$    -- #868: only a clean 429 does not use up one of the two dispatches. Eight dispatches in all is the backstop.
    if j.dispatches-(select count(*) from public.scan_marking_dispatches d where d.photo_id=p_photo and d.clean_failure='rate-limit')>=2
      or j.dispatches>=8 then return '"attempts"'; end if;$old$,
    $old$    budget_period := date_trunc('month',clock_timestamp() at time zone 'UTC')::date;$old$
  ];
  revised := array[
    $new$      st := p_data->>'failure';
      if not coalesce((st='rate-limit' and p_data->'status'='429'::jsonb)
                   or (st='credit-limit' and p_data->'status'='402'::jsonb),false)
        or jsonb_typeof(p_data->'body') is distinct from 'string' or length(p_data->>'body')>20000 then return 'true'; end if;$new$,
    $new$evidence->'error'->'code' is distinct from p_data->'status'$new$,
    $new$          or public.scan_marking_evaluation_has_generation(evidence) then return 'true'; end if;
        if st='credit-limit' and not coalesce(
          (evidence #>> '{error,metadata,limit_source}'='openrouter_in_flight_budget'
           and evidence #>> '{error,metadata,reason}'='in_flight_budget_exhausted')
          or evidence #>> '{error,metadata,limit_source}' in ('openrouter_credits','openrouter_key_limit'),false)
          then return 'true'; end if;$new$,
    $new$update public.scan_marking_dispatches d set clean_failure=st$new$,
    $new$        update public.scan_marking_spend
          set charged_micros=0,settled_at=now(),
              credit_retry_at=case when st='credit-limit' then clock_timestamp() + make_interval(secs => greatest(
                case when evidence #>> '{error,metadata,limit_source}'='openrouter_in_flight_budget' then 120 else 3600 end,
                case when p_data->>'retryAfterMs' ~ '^[0-9]{1,9}$' then (p_data->>'retryAfterMs')::int / 1000.0 else 0 end
              )::double precision) end
          where id=p_token and charged_micros is null;$new$,
    $new$d.id=p_token and d.clean_failure=st and x.charged_micros=0$new$,
    $new$    -- The ordinary two-attempt and eight-transport limits remain in force. A proven unbilled 402
    -- stays in the audit trail and is excluded from both counters.
    select count(*) filter (where d.clean_failure='credit-limit'), count(*) filter (where d.clean_failure='rate-limit')
      into n, held from public.scan_marking_dispatches d where d.photo_id=p_photo;
    if j.dispatches-n-held>=2 or j.dispatches-n>=8 then return '"attempts"'; end if;$new$,
    $new$    if exists (select 1 from public.scan_marking_spend x where x.credit_retry_at > clock_timestamp())
      then return '"budget"'; end if;
    budget_period := date_trunc('month',clock_timestamp() at time zone 'UTC')::date;$new$
  ];
  for i in 1..cardinality(prior) loop
    if strpos(definition,prior[i])=0
      or strpos(substr(definition,strpos(definition,prior[i])+length(prior[i])),prior[i])>0
      then raise exception 'Expected one scan credit backoff clause %', i; end if;
    definition := replace(definition,prior[i],revised[i]);
  end loop;
  execute definition;

  if strpos(recovery,needle)=0 or strpos(substr(recovery,strpos(recovery,needle)+length(needle)),needle)>0 then
    raise exception 'Expected one scan recovery eligibility clause';
  end if;
  -- Keep pending profile and outbox work eligible during a provider cooldown.
  execute replace(recovery,needle,$new$and c.printed_revision=p.printed_revision and c.state='ready' and public.scan_marking_sheet_current(c.result))
          and not exists (select 1 from public.scan_marking_spend x where x.credit_retry_at > statement_timestamp()))$new$);
end
$migration$;

COMMIT;
