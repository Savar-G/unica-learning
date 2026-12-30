begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create schema scan_alerts;
revoke all on schema scan_alerts from public, anon, authenticated, service_role;
create table scan_alerts.installation (at timestamptz not null default clock_timestamp());
insert into scan_alerts.installation default values;

create index scan_alert_uploads on public.scan_photos(created_at);
create index scan_alert_marks on public.scan_marking_items(evidence_at);

create function public.queue_scan_obstacle(p_parent uuid, p_child uuid, p_reason text)
returns void language sql security definer set search_path = '' as $$
  insert into public.customer_alerts(key, kind, parent_id, child_id, at, detail)
    select 'obstacle:' || p_child || ':' || p_reason || ':' || floor(extract(epoch from now()) / 300),
      'scan_problem', p_parent, p_child, now(), jsonb_build_object('child', p_child, 'stage', p_reason)
    from public.children c join public.parents p on p.id = c.parent_id
    where c.id = p_child and p.id = p_parent and p.deletion_requested_at is null
      and p_reason in ('size','unmatched','busy','quota','frequency','daily','admission','send_closed','send_refused')
      and not exists (select 1 from public.family_deletions d where d.parent_id = p_parent)
      and not exists (select 1 from public.child_deletions d where d.child_id = p_child)
    on conflict do nothing;
$$;
revoke all on function public.queue_scan_obstacle(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.queue_scan_obstacle(uuid,uuid,text) to service_role;

create view scan_alerts.photos with (security_invoker = true) as
select f.id, f.parent_id, f.child_id, f.workbook_id, w.number as book, f.created_at, f.state,
  f.sent_at, f.send_undone_at, f.expires_at, f.terminal_at, r.requested_at, r.placed_at, r.dismissed_at,
  greatest(f.created_at, r.placed_at, case when c.state = 'ready' then c.finished_at end) as available_at,
  c.state = 'ready' and c.result->>'review' is not null as review_ready,
  greatest(f.terminal_at, c.finished_at, f.created_at) as checked_at,
  case
    when coalesce(f.reject_reason, c.result->>'reason') in ('flat','retake','marks-missing','marks-inconsistent','orientation-unclear','corner-covered') then 'alignment'
    when coalesce(f.reject_reason, c.result->>'reason') in ('page','qr','page-mismatch','qr-mismatch','another-page','ambiguous-page') then 'unmatched'
    when f.reject_reason = 'duplicate' then 'duplicate'
    when f.reject_reason = 'size' then 'size'
    when f.state = 'rejected' or c.state = 'refused' then 'refused'
    when f.photo_check->>'state' = 'done' and f.photo_check->>'problem' in ('blurry','glare','shadow','faint') then 'quality'
  end as refusal,
  greatest(f.sent_at, j.created_at, m.last_mark) as marked_at, m.waiting,
  case
    when f.sent_at is null then null
    when j.photo_id is null then 'no_job'
    when j.blocked_reason = 'unfinished' then 'unfinished'
    when j.state = 'finished' and m.complete and (j.blocked_reason is null or m.manual) then 'complete'
    when j.blocked_reason = 'attempts' then 'failed'
    when j.state = 'finished' and m.waiting > 0 then 'team'
    when j.blocked_reason in ('off','budget','price-unverified') then 'blocked'
    when j.blocked_reason = 'pending' then 'deferred'
    else 'pending'
  end as marking
from public.scan_photos f
left join public.workbooks w on w.id = f.workbook_id
left join public.scan_calibrations c on c.photo_id = f.id and c.printed_revision = f.printed_revision
left join public.scan_manual_reviews r on r.photo_id = f.id
left join public.scan_marking_jobs j on j.photo_id = f.id
left join lateral (
  select max(i.evidence_at) as last_mark,
    bool_or(i.observation->>'actor' = 'admin') as manual,
    bool_and(coalesce(case i.expected->>'method'
      when 'unscored' then i.observation->>'state' = 'unscored'
      when 'code' then i.observation->>'result' is not null and case i.observation->>'state'
        when 'parent-checked' then i.observation->>'actor' in ('parent','admin')
        when 'scored' then case when jsonb_typeof(i.observation->'regions') = 'array' and jsonb_typeof(i.expected->'scoredRegions') = 'array'
          then array(select r->>'regionId' from jsonb_array_elements(i.observation->'regions') r order by 1)
             = array(select r from jsonb_array_elements_text(i.expected->'scoredRegions') r order by 1)
          else false end
        else false end
      when 'parent' then i.observation->>'state' = 'parent-checked' and i.observation->>'result' is not null
      else false end, false)) as complete,
    count(*) filter (where i.observation->>'result' is null and i.expected->>'method' in ('code','parent')
      and (i.observation->>'state' = 'parent-pending' or (i.observation->>'state' = 'pending'
        and (i.model is not null or i.observation->>'certainty' <> 'not-read')))) as waiting
  from public.scan_marking_items i
  where j.state = 'finished' and i.workbook_id = f.workbook_id and i.page_id = f.page_id
    and i.child_id = f.child_id and i.printed_revision = f.printed_revision
) m on true;

create function scan_alerts.moments(p_from timestamptz, p_now timestamptz)
returns table (key text, kind text, parent_id uuid, child_id uuid, at timestamptz, detail jsonb)
language sql stable security invoker set search_path = '' as $$
  with recent as materialized (
    select f.id from public.scan_photos f where f.created_at > p_from - interval '15 minutes' or f.sent_at > p_from - interval '15 minutes'
    union select r.photo_id from public.scan_manual_reviews r where r.requested_at > p_from or r.placed_at > p_from - interval '15 minutes' or r.dismissed_at > p_from
    union select c.photo_id from public.scan_calibrations c where c.finished_at > p_from - interval '15 minutes'
    union select f.id from public.scan_marking_items i join public.scan_photos f on f.page_id = i.page_id
      and f.printed_revision = i.printed_revision and f.sent_at is not null where i.evidence_at > p_from
  )
  select 'scan_' || e.stage || ':' || p.id, e.kind, p.parent_id, p.child_id, e.at,
    jsonb_strip_nulls(jsonb_build_object('stage', e.stage, 'book', p.book, 'child', p.child_id,
      'resolved', case when e.stage = 'requested' then p.placed_at is not null or p.dismissed_at is not null end,
      'waiting', case when e.stage in ('team','failed') then p.waiting end))
  from recent join scan_alerts.photos p using (id) cross join scan_alerts.installation start
  cross join lateral (values
    ('scan_activity', 'uploaded', p.available_at, p.state = 'pending' and p.refusal is null),
    ('scan_activity', case when p.review_ready then 'review_ready' else 'saved' end, p.available_at,
      p.state = 'saved' and p.sent_at is null and p.refusal is null and p.placed_at is null),
    ('scan_problem', p.refusal, p.checked_at, p.refusal is not null and p.placed_at is null),
    ('scan_problem', 'interrupted', p.created_at + interval '15 minutes',
      (p.state in ('processing','reserved') or (p.state = 'expired' and p.terminal_at < p.created_at + interval '1 hour'))
      and p.sent_at is null and p.expires_at > p_now),
    ('scan_problem', 'unsent', p.available_at + interval '15 minutes',
      p.state in ('saved','pending') and p.sent_at is null and p.send_undone_at is null and p.expires_at > p_now),
    ('scan_activity', 'submitted', p.sent_at, p.sent_at is not null),
    ('scan_activity', 'requested', p.requested_at, p.requested_at is not null),
    ('scan_activity', 'placed', p.placed_at, p.placed_at is not null),
    ('scan_activity', 'dismissed', p.dismissed_at, p.dismissed_at is not null),
    ('scan_problem', case when p.marking = 'no_job' then 'no_job' else 'late' end, p.sent_at + interval '15 minutes',
      p.marking in ('no_job','pending','deferred') and p.state = 'saved'),
    ('scan_activity', 'deferred', p.marked_at, p.marking = 'deferred' and p.sent_at > p_now - interval '15 minutes'),
    ('scan_problem', p.marking, p.marked_at, p.marking in ('failed','blocked')),
    ('scan_activity', p.marking, p.marked_at, p.marking in ('complete','team','unfinished'))
  ) e(kind, stage, at, applies)
  where e.applies and e.at > greatest(start.at, p_from) and e.at <= p_now
    and (p.checked_at > start.at or p.sent_at > start.at or p.requested_at > start.at
      or p.placed_at > start.at or p.dismissed_at > start.at or p.marked_at > start.at)
  union all
  select 'scan_manual:' || m.id, 'scan_activity', m.parent_id, m.child_id, m.changed_at,
    jsonb_build_object('stage', 'manual', 'book', w.number, 'child', m.child_id)
  from public.scan_mark_changes m join public.scan_marking_items i on i.id = m.item_id
    join public.workbooks w on w.id = i.workbook_id cross join scan_alerts.installation start
  where m.actor = 'admin' and m.changed_at > greatest(start.at, p_from) and m.changed_at <= p_now
$$;

do $migration$
declare
  definition text := pg_get_functiondef('public.customer_alert_moments(timestamptz,timestamptz)'::regprocedure);
  first_scan integer := strpos(definition, '-- Scans.');
  next_section integer := strpos(definition, '-- Workbooks.');
begin
  if first_scan = 0 or next_section <= first_scan then raise exception 'customer_alert_moments changed'; end if;
  execute overlay(definition placing 'union all select * from scan_alerts.moments(p_from, p_now)
  ' from first_scan for next_section - first_scan);
end $migration$;

-- compat: same arguments and columns. The old sender leaves unknown kinds unacknowledged for the next run.
create or replace function public.claim_customer_alerts()
returns table (key text, kind text, parent_id uuid, parent_name text, child_name text, test boolean, detail jsonb)
language sql security definer set search_path = '' as $$
  with waiting as materialized (
    select x.key, x.at, x.claimed_at,
      case when x.kind in ('scan_activity','scan_problem') then
        concat_ws(':', x.kind, x.parent_id, x.child_id, x.detail->>'book') else x.key end as batch
    from public.customer_alerts x
    where x.sent_at is null and x.created_at > now() - interval '24 hours'
      and (x.claimed_at is null or x.claimed_at < now() - interval '90 seconds')
      and not exists (select 1 from public.parents p where p.id = x.parent_id and p.deletion_requested_at is not null)
      and not exists (select 1 from public.family_deletions d where d.parent_id = x.parent_id)
      and not exists (select 1 from public.child_deletions d where d.child_id = x.child_id)
  ), batches as (
    select batch from waiting group by batch
    order by bool_and(claimed_at is not null), min(claimed_at) nulls first, min(at), batch limit 20
  ), picked as (
    select x.key from public.customer_alerts x join waiting w on w.key = x.key join batches b using (batch)
    where x.sent_at is null and (x.claimed_at is null or x.claimed_at < now() - interval '90 seconds')
    order by w.at, x.key limit 500 for no key update of x skip locked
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

alter view public.customer_activity_history set schema scan_alerts;
create view public.customer_activity_history with (security_invoker = true) as
  select * from scan_alerts.customer_activity_history where key not like 'photo:%'
  union all
  select 'photo:' || p.id, p.created_at, p.parent_id, p.child_id, p.workbook_id, 'scan', 'parent', null,
    case
      when p.placed_at is not null then 'Team matched the photo to a page.'
      when p.dismissed_at is not null then 'Team dismissed the photo.'
      when p.requested_at is not null then 'Family requested a photo review.'
      when p.refusal = 'alignment' then 'Retake requested. The page did not line up.'
      when p.refusal = 'unmatched' then 'Could not match the photo to a page.'
      when p.refusal is not null then 'Photo check flagged a problem. ' || p.refusal || '.'
      when p.sent_at is not null then 'Photo accepted and sent for marking.'
      when p.state = 'saved' and p.review_ready then 'Page saved for team review. The family still needs to tap Send.'
      when p.state = 'saved' then 'Page saved but not sent for marking.'
      when p.state = 'pending' then 'Photo uploaded but not saved.'
      else 'Photo upload recorded. Current state: ' || p.state end,
    '/admin/scans?child=' || p.child_id, null
  from scan_alerts.photos p
  union all
  select 'submission:' || p.id, p.sent_at, p.parent_id, p.child_id, p.workbook_id, 'mark', 'system', null,
    'Sent for marking. ' || case p.marking
      when 'complete' then 'Marking complete.' when 'team' then 'Waiting for the team.'
      when 'failed' then 'Automatic marking ran out of retries.' when 'blocked' then 'Marking blocked.'
      when 'deferred' then 'Marking deferred for retry.'
      when 'no_job' then 'No marking job yet.' when 'unfinished' then 'Page looks unfinished.'
      else 'Marking pending.' end, '/admin/scans/' || p.id, null
  from scan_alerts.photos p where p.sent_at is not null
  union all
  select 'obstacle:' || replace(substr(a.key,10), ':', '-'), a.at, a.parent_id, a.child_id, null, 'scan', 'system', null,
    case a.detail->>'stage'
      when 'send_closed' then 'Page submission blocked by marking access.'
      when 'send_refused' then 'Some photos could not be submitted for marking.'
      when 'size' then 'Photo upload failed the size check.'
      when 'unmatched' then 'No matching workbook for the photo.'
      when 'busy' then 'Photo upload was busy.'
      when 'quota' then 'Family photo storage was full.'
      when 'daily' then 'Daily photo upload limit reached.'
      when 'frequency' then 'Ten-minute photo upload limit reached.'
      else 'Photo upload could not start.' end, '/admin/parents/' || a.parent_id, null
  from public.customer_alerts a where a.kind = 'scan_problem' and a.key like 'obstacle:%';
revoke all on public.customer_activity_history from public, anon, authenticated, service_role;

commit;
