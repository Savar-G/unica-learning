begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- One row for each thing that is broken. The app and its crashes add a row by fingerprint and repeats add to its count;
-- the team adds a row by hand, with no fingerprint. No child, parent or call id is stored.
create table public.problems (
  id uuid primary key default gen_random_uuid(),
  fingerprint text unique constraint problems_fingerprint_check check (char_length(fingerprint) between 1 and 400),
  source text not null constraint problems_source_check check (source in ('app', 'crash', 'team')),
  area text not null constraint problems_area_check check (area in ('photos', 'workbooks', 'tests', 'maya', 'dashboard', 'payments', 'feedback', 'admin', 'website')),
  title text not null constraint problems_title_check check (char_length(title) between 1 and 160),
  what text constraint problems_what_check check (char_length(what) between 1 and 2000),
  status text not null default 'new' constraint problems_status_check check (status in ('new', 'fixing', 'fixed')),
  owner_id uuid references public.admin_users (user_id) on delete set null,
  reported_by uuid references public.admin_users (user_id) on delete set null,
  seen bigint not null default 1 constraint problems_seen_check check (seen > 0),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  fixed_at timestamptz,
  reopened_at timestamptz,
  alerted_at timestamptz,
  held integer not null default 0 constraint problems_held_check check (held >= 0),
  -- Written by whoever looks into the problem.
  affects text constraint problems_affects_check check (char_length(affects) between 1 and 500),
  cause text constraint problems_cause_check check (char_length(cause) between 1 and 2000),
  fix text constraint problems_fix_check check (char_length(fix) between 1 and 2000),
  fix_url text constraint problems_fix_url_check check (fix_url ~ '^https://github\.com/Savar-G/unica-learning/pull/[0-9]+$'),
  looked_at timestamptz,
  constraint problems_fingerprint_source_check check ((fingerprint is null) = (source = 'team')),
  constraint problems_fixed_check check ((fixed_at is not null) = (status = 'fixed'))
);
create index problems_status_last_seen on public.problems (status, last_seen_at desc);
create index problems_owner on public.problems (owner_id);
create index problems_reported_by on public.problems (reported_by);
alter table public.problems enable row level security;
revoke all on table public.problems from public, anon, authenticated;
grant select, insert, update, delete on table public.problems to service_role;

-- Counts one failure and says whether it should alert: at once for a new or returned problem, then at most once an hour,
-- or once a day while somebody is fixing it. was_held is how many were kept quiet since the last alert.
create function public.record_problem(p_fingerprint text, p_source text, p_area text, p_title text, p_what text, p_count integer default 1)
returns table (problem_id uuid, alert boolean, was_held integer)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  n integer := greatest(coalesce(p_count, 1), 1);
  r public.problems;
  loud boolean;
begin
  if p_fingerprint is null or p_source is null or p_source not in ('app', 'crash') then raise exception 'problem_source'; end if;
  insert into public.problems (fingerprint, source, area, title, what, seen, alerted_at)
  values (p_fingerprint, p_source, p_area, p_title, p_what, n, now())
  on conflict (fingerprint) do nothing returning * into r;
  if found then return query select r.id, true, 0; return; end if;

  select * into strict r from public.problems where fingerprint = p_fingerprint for update;
  loud := r.status = 'fixed' or r.alerted_at is null
    or r.alerted_at <= now() - case r.status when 'fixing' then interval '1 day' else interval '1 hour' end;
  update public.problems set
    area = p_area, title = p_title, what = p_what,
    seen = seen + n, last_seen_at = now(),
    status = case status when 'fixed' then 'new' else status end,
    fixed_at = null,
    reopened_at = case status when 'fixed' then now() else reopened_at end,
    -- A problem that came back was not fixed by the old change, so it needs a new look.
    fix_url = case status when 'fixed' then null else fix_url end,
    looked_at = case status when 'fixed' then null else looked_at end,
    alerted_at = case when loud then now() else alerted_at end,
    held = case when loud then 0 else held + 1 end
  where id = r.id;
  return query select r.id, loud, case when loud then r.held else 0 end;
end $$;
revoke all on function public.record_problem(text, text, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.record_problem(text, text, text, text, text, integer) to service_role;

-- Every open problem, and those fixed in the last 30 days.
create function public.admin_problems()
returns table (id uuid, source text, area text, title text, what text, status text, owner_id uuid, owner_name text, reporter_name text,
  seen bigint, first_seen_at timestamptz, last_seen_at timestamptz, fixed_at timestamptz, reopened_at timestamptz,
  affects text, cause text, fix text, fix_url text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;
  return query
  select p.id, p.source, p.area, p.title, p.what, p.status, p.owner_id, o.name, b.name,
    p.seen, p.first_seen_at, p.last_seen_at, p.fixed_at, p.reopened_at, p.affects, p.cause, p.fix, p.fix_url
  from public.problems p
  left join public.admin_users o on o.user_id = p.owner_id
  left join public.admin_users b on b.user_id = p.reported_by
  where p.status <> 'fixed' or p.fixed_at >= now() - interval '30 days'
  order by array_position(array['new', 'fixing', 'fixed'], p.status), coalesce(p.fixed_at, p.last_seen_at) desc, p.id
  limit 300;
end $$;
revoke all on function public.admin_problems() from public, anon;
grant execute on function public.admin_problems() to authenticated;

create function public.admin_report_problem(p_title text, p_area text, p_what text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare made uuid;
begin
  if not public.is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;
  insert into public.problems (source, area, title, what, reported_by)
  values ('team', p_area, p_title, p_what, auth.uid()) returning id into made;
  return made;
end $$;
revoke all on function public.admin_report_problem(text, text, text) from public, anon;
grant execute on function public.admin_report_problem(text, text, text) to authenticated;

-- True when the problem changed. False when it is gone, or already in the state the action leads to.
create function public.admin_update_problem(p_id uuid, p_action text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if not public.is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;
  if p_action = 'take' then
    update public.problems set status = 'fixing', owner_id = me
    where id = p_id and status <> 'fixed' and (status = 'new' or owner_id is distinct from me);
  elsif p_action = 'release' then
    update public.problems set status = 'new', owner_id = null where id = p_id and status = 'fixing';
  elsif p_action = 'fixed' then
    update public.problems set status = 'fixed', fixed_at = now(), owner_id = coalesce(owner_id, me) where id = p_id and status <> 'fixed';
  elsif p_action = 'reopen' then
    update public.problems set status = 'new', fixed_at = null, reopened_at = now(), fix_url = null, looked_at = null
    where id = p_id and status = 'fixed';
  else raise exception 'problem_action'; end if;
  return found;
end $$;
revoke all on function public.admin_update_problem(uuid, text) from public, anon;
grant execute on function public.admin_update_problem(uuid, text) to authenticated;

commit;
