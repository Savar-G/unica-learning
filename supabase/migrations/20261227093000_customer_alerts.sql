-- Customer activity alerts for the team's Slack channel.
-- Every two minutes the cron job queues new moments, then calls /api/customer-alerts only when a message waits.
-- customer_alerts keeps ids, counts and times. It holds no names: claim_customer_alerts reads first names when it sends.
-- Nothing before the install time is ever sent. Apply this before the app that has the route deploys: until then the call gets a
-- 404 and the messages wait, for up to a day.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create table public.customer_alerts (
  key text primary key check (char_length(key) between 1 and 200),
  kind text not null check (kind ~ '^[a-z_]{1,40}$'),
  parent_id uuid references public.parents (id) on delete cascade,
  child_id uuid references public.children (id) on delete cascade,
  at timestamptz not null,
  detail jsonb not null default '{}' check (jsonb_typeof(detail) = 'object' and pg_column_size(detail) < 2000),
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  sent_at timestamptz
);
create index customer_alerts_parent_idx on public.customer_alerts (parent_id);
create index customer_alerts_child_kind_idx on public.customer_alerts (child_id, kind, at desc);
create index customer_alerts_waiting_idx on public.customer_alerts (at) where sent_at is null;
create table public.customer_alert_epoch (
  singleton boolean primary key default true check (singleton),
  installed_at timestamptz not null default clock_timestamp()
);
insert into public.customer_alert_epoch default values;

alter table public.customer_alerts enable row level security;
alter table public.customer_alert_epoch enable row level security;
revoke all on public.customer_alerts, public.customer_alert_epoch from public, anon, authenticated, service_role;
create trigger fence_family_write before insert on public.customer_alerts
  for each row execute function public.fence_family_write();
create trigger fence_child_delete_write before insert on public.customer_alerts
  for each row execute function public.fence_child_delete_write();

create function public.customer_alert_moments(p_from timestamptz, p_now timestamptz)
returns table (key text, kind text, parent_id uuid, child_id uuid, at timestamptz, detail jsonb)
language sql stable security definer set search_path = '' as $$
  -- New families. The two minute wait lets the first child join the same message.
  select 'account:' || p.id, 'account', p.id, c.id, p.created_at + interval '2 minutes', jsonb_strip_nulls(jsonb_build_object('grade', c.grade))
    from public.parents p
    left join lateral (select k.id, k.grade from public.children k where k.parent_id = p.id and k.created_at <= p.created_at + interval '2 minutes'
      order by k.created_at, k.id limit 1) c on true
  union all
  select 'child:' || c.id, 'child_added', c.parent_id, c.id, c.created_at, jsonb_strip_nulls(jsonb_build_object('grade', c.grade))
    from public.children c join public.parents p on p.id = c.parent_id
    where c.created_at > p.created_at + interval '2 minutes'
      or exists (select 1 from public.children k where k.parent_id = c.parent_id and (k.created_at, k.id) < (c.created_at, c.id))
  union all
  select 'waitlist:' || w.id, 'waitlist', w.parent_id, w.child_id, w.created_at, '{}' from public.waitlist_joins w
  union all
  select 'test_waitlist:' || extract(epoch from w.created_at) || ':' || w.grade, 'test_waitlist', null, null, w.created_at, jsonb_build_object('grade', w.grade)
    from public.assessment_waitlist w

  -- The free assessment. A start counts from the first saved answer, so an opened page is not a start.
  union all
  select 'test_started:' || a.id, 'test_started', a.parent_id, a.child_id, x.at, jsonb_build_object('grade', a.grade)
    from public.assessment_v2_attempts a
    join lateral (select min(y.answered_at) at from public.assessment_v2_answers y where y.attempt_id = a.id) x on x.at is not null
    where a.started_at > p_from - interval '30 days'
  union all
  select 'test_finished:' || a.id, 'test_finished', a.parent_id, a.child_id, a.completed_at, jsonb_build_object('grade', a.grade)
    from public.assessment_v2_attempts a where a.status = 'completed'
  union all
  select 'test_stopped:' || a.id, 'test_stopped', a.parent_id, a.child_id, a.last_answer_at + interval '2 hours', jsonb_build_object('grade', a.grade)
    from public.assessment_v2_attempts a
    where a.status <> 'completed' and exists (select 1 from public.assessment_v2_answers y where y.attempt_id = a.id)
  union all
  select 'test_started:' || a.id, 'test_started', a.parent_id, a.child_id, x.at, jsonb_strip_nulls(jsonb_build_object('grade', a.grade))
    from public.assessments a
    join lateral (select min(y.created_at) at from public.answers y where y.assessment_id = a.id) x on x.at is not null
    where a.created_at > p_from - interval '30 days'
  union all
  select 'test_finished:' || a.id, 'test_finished', a.parent_id, a.child_id, a.completed_at, jsonb_strip_nulls(jsonb_build_object('grade', a.grade))
    from public.assessments a where a.status = 'completed'
  union all
  select 'test_stopped:' || a.id, 'test_stopped', a.parent_id, a.child_id, a.last_answer_at + interval '2 hours', jsonb_strip_nulls(jsonb_build_object('grade', a.grade))
    from public.assessments a
    where a.status <> 'completed' and exists (select 1 from public.answers y where y.assessment_id = a.id)
  union all
  select 'report_opened:' || a.id, 'report_opened', a.parent_id, a.child_id, e.at, '{}'
    from (select v.report_key, min(v.created_at) at from public.report_events v where v.event = 'report_viewed' group by v.report_key) e
    join public.report_event_keys k on k.report_key = e.report_key
    join public.assessment_v2_attempts a on a.id = k.attempt_id
  union all
  select 'call_booked:' || e.id, 'call_booked', a.parent_id, a.child_id, e.created_at, '{}'
    from public.report_events e
    join public.report_event_keys k on k.report_key = e.report_key
    join public.assessment_v2_attempts a on a.id = k.attempt_id
    where e.event = 'report_call_booked'
  union all
  select 'report_failed:' || r.assessment_id, 'report_failed', a.parent_id, a.child_id, r.gave_up_at, '{}'
    from public.report_retries r join public.assessments a on a.id = r.assessment_id

  -- Money.
  union all
  select 'card_saved:' || c.id, 'card_saved', c.parent_id, c.child_id, c.card_saved_at, '{}' from public.card_setups c
  union all
  select 'card_problem:' || x.id, 'card_problem', x.parent_id, x.child_id, x.created_at, '{}' from public.card_setup_alerts x where x.resolved_at is null
  union all
  select 'plan_started:' || s.card_setup_id || ':' || s.generation, case s.purpose when 'restart' then 'plan_restarted' else 'plan_started' end,
      s.parent_id, c.child_id, s.finished_at, '{}'
    from public.plan_starts s join public.card_setups c on c.id = s.card_setup_id where s.state = 'started'
  union all
  select 'plan_unclear:' || s.card_setup_id || ':' || s.generation, 'plan_unclear', s.parent_id, c.child_id, s.started_at + interval '24 hours', '{}'
    from public.plan_starts s join public.card_setups c on c.id = s.card_setup_id where s.state = 'open'
  union all
  select 'plan_change:' || o.id, case o.kind when 'pause' then 'plan_paused' else 'plan_canceled' end, o.parent_id, o.child_id, o.finished_at,
      case o.kind when 'pause' then jsonb_build_object('weeks', o.weeks) else '{}' end
    from public.plan_control_operations o where o.state = 'applied'
  union all
  select 'plan_paying:' || s.child_id, 'plan_paying', s.parent_id, s.child_id, s.event_at, '{}' from public.child_plan_states s where s.kind = 'paying'
  -- Stripe retries a failed payment for days. One message a week is enough.
  union all
  select 'payment_failed:' || s.child_id || ':' || s.event_id, 'payment_failed', s.parent_id, s.child_id, s.event_at, '{}'
    from public.child_plan_states s where s.kind = 'payment_failed'
      and not exists (select 1 from public.customer_alerts x where x.child_id = s.child_id and x.kind = 'payment_failed' and x.at > s.event_at - interval '7 days')
  union all
  select 'plan_ended:' || s.child_id || ':' || s.event_id, 'plan_ended', s.parent_id, s.child_id, s.event_at, '{}'
    from public.child_plan_states s where s.kind = 'ended'
      and not exists (select 1 from public.customer_alerts x where x.child_id = s.child_id and x.kind = 'plan_ended' and x.at > s.event_at - interval '30 days')

  -- Scans. One message for each batch: two quiet minutes after the last page, and marking done or 15 minutes late.
  union all
  select 'scan:' || b.workbook_id || ':' || extract(epoch from b.at), 'scan', b.parent_id, b.child_id, b.at,
      jsonb_build_object('pages', b.pages, 'book', b.number, 'blank', b.blank, 'late', b.late, 'waiting', (
        -- The waiting rule of scan_team_waiting_count, for these pages only.
        select count(*) from public.scan_marking_items i
          where i.workbook_id = b.workbook_id and i.child_id = b.child_id and i.page_id = any (b.page_ids)
            and i.observation->>'state' in ('pending', 'parent-pending') and i.observation->>'result' is null
            and i.expected->>'method' in ('code', 'parent')
            and (i.observation->>'state' = 'parent-pending' or i.model is not null or coalesce(i.observation->>'certainty', 'not-read') <> 'not-read')))
    from (
      select f.parent_id, f.child_id, f.workbook_id, w.number, max(f.sent_at) at, array_agg(distinct f.page_id) page_ids,
          count(distinct f.page_id) pages,
          count(distinct f.page_id) filter (where j.state = 'finished' and j.blocked_reason = 'unfinished') blank,
          count(distinct f.page_id) filter (where j.state is distinct from 'finished') late
        from public.scan_photos f
        join public.workbooks w on w.id = f.workbook_id
        left join public.scan_marking_jobs j on j.photo_id = f.id
        where f.state = 'saved' and f.sent_at > p_from
          and f.sent_at > coalesce((select max(x.at) from public.customer_alerts x where x.child_id = f.child_id and x.kind = 'scan'
            and x.key like 'scan:' || f.workbook_id || ':%'), p_from)
        group by f.parent_id, f.child_id, f.workbook_id, w.number
    ) b
    where b.at < p_now - interval '2 minutes' and (b.late = 0 or b.at < p_now - interval '15 minutes')
  union all
  select 'scan_help:' || r.photo_id, 'scan_help', r.parent_id, f.child_id, r.requested_at, '{}'
    from public.scan_manual_reviews r join public.scan_photos f on f.id = r.photo_id
    where r.placed_at is null and r.dismissed_at is null

  -- Workbooks.
  union all
  select 'delivered:' || d.workbook_id, 'delivered', d.parent_id, d.child_id, d.recorded_at, jsonb_build_object('book', d.number)
    from public.workbook_delivery_receipts d
  union all
  select 'quiet:' || d.workbook_id, 'quiet', d.parent_id, d.child_id, greatest(d.delivered_at + interval '4 days', d.recorded_at), jsonb_build_object('book', d.number)
    from public.workbook_delivery_receipts d
    where not exists (select 1 from public.scan_photos f where f.workbook_id = d.workbook_id and f.state in ('pending', 'saved'))
      and not exists (select 1 from public.workbook_scan_receipts r where r.workbook_id = d.workbook_id)

  -- Maya. A session the child opened and closed without a word is not news. Technical failures go to the list of problems.
  union all
  select 'maya:' || m.id, 'maya', m.parent_id, m.child_id, m.ended_at,
      jsonb_strip_nulls(jsonb_build_object('id', m.id, 'mode', m.mode, 'solved', m.outcome_reason = 'solved', 'turns', m.child_turns,
        'seconds', coalesce(m.connected_seconds, m.call_seconds), 'trial', m.kind = 'admin_test'))
    from public.maya_calls m
    where m.status = 'ended' and m.child_turns > 0
  union all
  select 'maya_flag:' || m.id || ':' || m.flag, 'maya_flag', m.parent_id, m.child_id, m.flagged_at,
      jsonb_build_object('id', m.id, 'mode', m.mode, 'level', m.flag, 'trial', m.kind = 'admin_test')
    from public.maya_calls m where m.flag is not null

  union all
  select 'feedback:' || f.id, 'feedback', f.parent_id, f.child_id, f.created_at, jsonb_build_object('product', f.product) from public.feedback f
$$;

create function public.queue_customer_alerts()
returns boolean language plpgsql security definer set search_path = '' as $$
declare t timestamptz := clock_timestamp(); since timestamptz;
begin
  if not pg_try_advisory_xact_lock(hashtext('customer_alerts')) then return false; end if;
  select greatest(e.installed_at, t - interval '24 hours') into since from public.customer_alert_epoch e;
  insert into public.customer_alerts (key, kind, parent_id, child_id, at, detail)
  select m.key, m.kind, m.parent_id, m.child_id, m.at, m.detail
    from public.customer_alert_moments(since, t) m
    where m.at > since and m.at <= t
      and not exists (select 1 from public.customer_alerts x where x.key = m.key)
      and not exists (select 1 from public.parents p where p.id = m.parent_id and p.deletion_requested_at is not null)
      and not exists (select 1 from public.family_deletions d where d.parent_id = m.parent_id)
      and not exists (select 1 from public.child_deletions d where d.child_id = m.child_id)
  on conflict do nothing;
  return exists (select 1 from public.customer_alerts x where x.sent_at is null and x.created_at > t - interval '24 hours');
end $$;

create function public.claim_customer_alerts()
returns table (key text, kind text, parent_id uuid, parent_name text, child_name text, test boolean, detail jsonb)
language sql security definer set search_path = '' as $$
  with picked as (
    select x.key from public.customer_alerts x
      where x.sent_at is null and x.created_at > now() - interval '24 hours'
        and (x.claimed_at is null or x.claimed_at < now() - interval '90 seconds')
        and not exists (select 1 from public.parents p where p.id = x.parent_id and p.deletion_requested_at is not null)
        and not exists (select 1 from public.child_deletions d where d.child_id = x.child_id)
      order by x.claimed_at nulls first, x.at, x.key limit 20 for no key update skip locked
  ), claimed as (
    update public.customer_alerts x set claimed_at = now() from picked where x.key = picked.key returning x.*
  )
  select c.key, c.kind, c.parent_id, split_part(btrim(p.name), ' ', 1), split_part(btrim(k.first_name), ' ', 1),
      coalesce((c.detail->>'trial')::boolean, false)
        or exists (select 1 from public.test_accounts t where t.parent_id = c.parent_id)
        or exists (select 1 from public.admin_users a where a.user_id = c.parent_id),
      c.detail
    from claimed c left join public.parents p on p.id = c.parent_id left join public.children k on k.id = c.child_id
    order by c.at, c.key;
$$;

create function public.finish_customer_alerts(p_keys text[])
returns integer language sql security definer set search_path = '' as $$
  with done as (update public.customer_alerts set sent_at = now() where key = any (p_keys) and sent_at is null returning 1)
  select count(*)::integer from done;
$$;

revoke all on function public.customer_alert_moments(timestamptz, timestamptz), public.queue_customer_alerts(),
  public.claim_customer_alerts(), public.finish_customer_alerts(text[]) from public, anon, authenticated, service_role;
grant execute on function public.claim_customer_alerts(), public.finish_customer_alerts(text[]) to service_role;

-- The first version, with test accounts counted apart from real families. That one stays until nothing calls it.
create function public.claim_workbook_job_alerts_v2()
returns table (reason text, job_count integer, test boolean)
language sql security definer set search_path = ''
as $$
  with jobs as (
    select 'generation' as job_type, id, child_id, runner, status, created_at, heartbeat_at, finished_at
    from public.workbook_runs where stopped_by_email is null
    union all
    select 'edit', id, child_id, runner, status, created_at, heartbeat_at, finished_at
    from public.workbook_edits
    union all
    select 'first_pages', id, child_id, runner, status, created_at, heartbeat_at, finished_at
    from public.workbook_first_pages
  ), classified as (
    select j.job_type, j.id, j.child_id, case
      -- Never send old terminal results when the new check starts.
      when j.status in ('failed', 'stale')
        and j.finished_at >= greatest(timestamptz '2026-11-20 03:51:21+00', now() - interval '24 hours')
        then case when j.status = 'failed' then 'failed' else 'stalled' end
      -- Match STALE_SECONDS in workbook-job.ts.
      when j.status = 'running' and coalesce(j.heartbeat_at, j.created_at) < now() - interval '6 minutes'
        then 'stalled'
      when j.status = 'queued' and greatest(j.heartbeat_at, j.created_at) <= now() - interval '30 minutes'
        and (j.runner = 'server' or not exists (
          -- Match the 90-second online window in workbook-worker.ts.
          select 1 from public.workbook_workers w
          where w.note is distinct from 'stopped' and w.seen_at >= now() - interval '90 seconds'
        )) then 'waiting'
      end as reason
    from jobs j
  ), claimed as (
    insert into public.workbook_job_alerts as a (child_id, job_type, job_id, reason)
    select c.child_id, c.job_type, c.id, c.reason
    from classified c
    join public.children ch on ch.id = c.child_id
    join public.parents p on p.id = ch.parent_id
    where c.reason is not null and p.deletion_requested_at is null
      and not exists (select 1 from public.child_deletions d where d.child_id = c.child_id)
      and not exists (
        select 1 from public.workbook_job_alerts sent
        where (sent.job_type, sent.job_id, sent.reason) = (c.job_type, c.id, c.reason)
      )
    order by c.child_id, c.job_type, c.id, c.reason
    on conflict do nothing
    returning a.reason, a.child_id
  )
  select m.reason, count(*)::integer, m.test
  from (
    select c.reason, exists (select 1 from public.test_accounts t where t.parent_id = ch.parent_id)
      or exists (select 1 from public.admin_users a where a.user_id = ch.parent_id) as test
    from claimed c join public.children ch on ch.id = c.child_id
  ) m group by m.reason, m.test;
$$;

revoke all on function public.claim_workbook_job_alerts_v2() from public, anon, authenticated;
grant execute on function public.claim_workbook_job_alerts_v2() to service_role;

-- A family that already pays must not look like a new paying customer at its next renewal.
insert into public.customer_alerts (key, kind, parent_id, child_id, at, sent_at)
select 'plan_paying:' || s.child_id, 'plan_paying', s.parent_id, s.child_id, now(), now()
  from public.child_plan_states s join public.parents p on p.id = s.parent_id
  where s.kind in ('paying', 'payment_failed', 'paused', 'ending', 'ended') and p.deletion_requested_at is null
    and not exists (select 1 from public.child_deletions d where d.child_id = s.child_id);

commit;

select cron.schedule(
  'customer-alerts',
  '*/2 * * * *',
  $job$
  select net.http_post(
    url := regexp_replace(s.url, '/api/reminders.*$', '/api/customer-alerts'),
    headers := jsonb_strip_nulls(jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || s.secret,
      'x-vercel-protection-bypass', s.bypass
    )),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  )
  from (
    select
      (select decrypted_secret from vault.decrypted_secrets where name = 'reminders_url') as url,
      (select decrypted_secret from vault.decrypted_secrets where name = 'reminders_cron_secret') as secret,
      (select decrypted_secret from vault.decrypted_secrets where name = 'reminders_vercel_bypass') as bypass
  ) s
  where public.queue_customer_alerts() and s.url is not null and s.secret is not null;
  $job$
);
