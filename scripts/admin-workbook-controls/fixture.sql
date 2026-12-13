-- Test fixture only (supabase/tests/admin_workbook_controls.mjs, on PGlite or in its registered run's rolled-back transaction): the smallest schema that admin_workbook_controls_hosted.sql
-- and 20261213203436_admin_workbook_controls.sql need, with no data. The tables keep only the columns, keys and checks
-- these use. The function bodies below are the production bodies as pg_get_functiondef printed them on 2026-12-13
-- (assessment_v2_commit_start, record_workbook_start, lock_printed_workbook, mark_workbook), so the migration's exact
-- gate patches run against the text they will meet. The .mjs adds allocate_v2_workbook (20261202090000), is_v2_family
-- (20261208183257), bank_write_level with its live trigger (20261207200000), and the report and alert gates the
-- migration patches (report_checkout_eligible and report_checkout_latest 20261207192154, report_retake_status
-- 20261206053039, insert_report_event 20261206051518, claim_workbook_start_alerts 20261212185933) from their migrations.
-- Never run this on a hosted database.

-- The Supabase roles, unless the cluster has them (the registered run's native cluster makes them).
do $roles$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role bypassrls; end if; -- as on Supabase
end $roles$;
create schema auth;
create schema workbook_ops;
create table auth.users (id uuid primary key, email text);

create table public.parents (id uuid primary key, name text, email text, deletion_requested_at timestamptz);
create table public.test_accounts (parent_id uuid primary key references public.parents (id), marked_by uuid, marked_at timestamptz not null default now());
create table public.workbook_v2_families (parent_id uuid primary key references public.parents (id), added_by uuid, added_at timestamptz not null default now());
create table public.children (
  id uuid primary key, parent_id uuid not null references public.parents (id), first_name text, grade int, province text, country text,
  unique (id, parent_id)
);
create table public.child_deletions (child_id uuid primary key);
create table public.family_deletions (parent_id uuid primary key);
create table public.admin_users (user_id uuid primary key);
create table public.child_plan_states (child_id uuid, parent_id uuid, kind text not null);
create table public.plan_starts (card_setup_id uuid, state text not null);
create table public.card_setups (id uuid primary key default gen_random_uuid(), parent_id uuid, child_id uuid, plan text, price numeric, workbook_welcome_enabled boolean, card_saved_at timestamptz, checkout_version text);
create table public.workbook_drafts (id uuid primary key, parent_id uuid, child_id uuid, number int);
create table public.workbooks (
  id uuid primary key,
  created_at timestamptz not null default now(),
  parent_id uuid not null references public.parents (id),
  child_id uuid not null,
  number int not null check (number between 1 and 1000),
  levels smallint[] not null,
  status text not null default 'draft' constraint workbooks_status_check check (status in ('draft', 'approved', 'printed', 'shipped')),
  generator text not null default 'v1' check (generator in ('v1', 'v2')),
  pdf_path text, profile_build text, approved_at timestamptz, printed_at timestamptz, shipped_at timestamptz,
  printed_revision text, pdf_sha256 text, print_manifest jsonb,
  constraint workbooks_child_fkey foreign key (child_id, parent_id) references public.children (id, parent_id),
  constraint workbooks_child_number_key unique (child_id, number)
);
create table public.workbook_pages (workbook_id uuid not null references public.workbooks (id), page_number int not null, primary key (workbook_id, page_number));
create table public.workbook_audit (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  parent_id uuid not null references public.parents (id),
  child_id uuid not null,
  run_id uuid,
  draft_id uuid references public.workbook_drafts (id),
  workbook_id uuid references public.workbooks (id),
  actor_id uuid,
  actor_email text check (char_length(actor_email) <= 320),
  action text not null check (action ~ '^[a-z][a-z-]{1,40}$'),
  detail jsonb not null default '{}' check (jsonb_typeof(detail) = 'object')
);
create table public.workbook_runs (id uuid primary key default gen_random_uuid(), child_id uuid, number int, status text, draft_id uuid, created_at timestamptz default now());
create table public.workbook_v2_allocations (
  id uuid primary key default gen_random_uuid(), created_at timestamptz not null default now(), parent_id uuid, child_id uuid,
  workbook_id uuid, workbook_number int, request_key text unique, input_hash text unique, input_path text, allocated_at timestamptz, allocation jsonb
);
create table public.child_bank_state (
  child_id uuid not null, parent_id uuid not null references public.parents (id), level_id text not null, start_sheet_id text,
  level_test_state text not null default 'not-due', pages_request text not null default 'same',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (child_id, level_id)
);
create unique index child_bank_state_one_open_start on public.child_bank_state (child_id)
  where start_sheet_id is not null and level_test_state <> 'passed';
create table public.assessment_v2_attempts (
  id uuid primary key default gen_random_uuid(), access_token_hash text, status text not null default 'in_progress', grade int, seed int,
  rules_version text, rules jsonb, ladder_versions jsonb, resume_until timestamptz, completed_at timestamptz, result jsonb,
  parent_id uuid, child_id uuid, claimed_at timestamptz, start_outcome text, committed_start boolean, start_decided_at timestamptz,
  started_at timestamptz not null default now(), report_only boolean not null default false, retake_of uuid, rushed_seen_at timestamptz
);
create table public.assessment_v2_answers (attempt_id uuid not null, "right" boolean not null, time_ms int not null);
create table public.report_event_keys (attempt_id uuid primary key references public.assessment_v2_attempts (id), report_key uuid not null unique default gen_random_uuid());
create table public.report_events (
  id bigint generated always as identity primary key, report_key uuid not null references public.report_event_keys (report_key), event text not null,
  status text not null, modifiers text[] not null, created_at timestamptz not null default clock_timestamp()
);
create table workbook_ops.start_alert_state (
  singleton boolean primary key default true check (singleton), checked_at timestamptz, pending integer not null default 0, notified_at timestamptz
);
insert into workbook_ops.start_alert_state default values;

create table public.bank_levels (
  id text primary key, display_name text not null, position int not null, status text not null default 'draft' check (status in ('draft', 'live', 'retired')),
  config jsonb not null default '{}', basis jsonb, default_region text, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.bank_snapshots (
  id uuid primary key default gen_random_uuid(), level_id text not null references public.bank_levels (id), version int not null, name text,
  content_hash text, manifest_hash text, min_engine_version text, item_count int, frozen_by text, frozen_at timestamptz not null default now(),
  scope text not null default 'full' check (scope in ('full', 'test')), unique (level_id, version)
);
create table public.bank_snapshot_items (snapshot_id uuid not null references public.bank_snapshots (id), kind text, key text, position int, content jsonb, hash text);
create table public.bank_topics (level_id text, id text, code text, position int, title text, child_title text, standards_tags text[], basis jsonb, status text, updated_at timestamptz, primary key (level_id, id));
create table public.bank_region_packs (level_id text, id text, position int, units text, coins text, spelling text, clock_format text, date_format text, grade_names jsonb, basis jsonb, revision int, status text, updated_at timestamptz, primary key (level_id, id));
create table public.bank_scenarios (level_id text, id text, position int, interest text, level_band text, kind text, content jsonb, basis jsonb, revision int, status text, updated_at timestamptz, primary key (level_id, id));
create table public.bank_questions (level_id text, id text, position int, scenario_kind text, regions text[], slots jsonb, unit text, solver text, difficulty int, phrasings jsonb, basis jsonb, revision int, status text, updated_at timestamptz, primary key (level_id, id));
create table public.bank_sheets (sheet_id text primary key, level_id text, topic_id text, position int, first_page int, kind text, content jsonb, basis jsonb, revision int, status text, updated_at timestamptz);

CREATE OR REPLACE FUNCTION public.assessment_v2_commit_start(p_attempt_id uuid, p_start_sheet text, p_snapshot_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_attempt public.assessment_v2_attempts;
  v_parent uuid;
  v_child uuid;
  v_deleting timestamptz;
  v_level text;
  v_topic text;
  v_outcome text;
  v_snapshot uuid;
  v_hash text;
begin
  -- The owner, read without a lock: no row lock is taken before the family write lock.
  select parent_id, child_id into v_parent, v_child from public.assessment_v2_attempts where id = p_attempt_id;
  if not found or v_parent is null or v_child is null then return jsonb_build_object('status', 'not_ready'); end if;

  -- 1. The family write lock (assert_family_writable's lock, without its exception): a family being deleted decides nothing.
  select deletion_requested_at into v_deleting from public.parents where id = v_parent for share;
  if not found or v_deleting is not null then return jsonb_build_object('status', 'not_ready'); end if;

  -- 2. The attempt, revalidated under its lock.
  select * into v_attempt from public.assessment_v2_attempts where id = p_attempt_id for update;
  if not found or v_attempt.status <> 'completed' or v_attempt.parent_id is distinct from v_parent or v_attempt.child_id is distinct from v_child then
    return jsonb_build_object('status', 'not_ready');
  end if;
  if v_attempt.start_outcome is not null and not (v_attempt.start_outcome = 'not-test-family' and public.is_v2_family(v_parent)) then
    return jsonb_build_object('status', 'decided', 'committed', v_attempt.committed_start, 'outcome', v_attempt.start_outcome, 'already', true);
  end if;

  -- 3. The per-child lock (as the workbook writers take it), then the child key of record_workbook_start.
  perform 1 from public.children where id = v_child and parent_id = v_parent for no key update;
  if not found or exists (select 1 from public.child_deletions where child_id = v_child) then
    return jsonb_build_object('status', 'not_ready');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('child-bank-state:' || v_child::text, 0));

  v_level := v_attempt.result->'start'->>'levelId';
  v_topic := v_attempt.result->'start'->>'topicId';
  v_outcome := case
    when v_attempt.result->>'status' = 'clear' or v_level is null or v_topic is null then 'clear'
    when not public.is_v2_family(v_parent) then 'not-test-family'
    when exists (select 1 from public.workbooks where child_id = v_child and generator = 'v2') then 'has-v2-book'
    when exists (select 1 from public.child_bank_state where child_id = v_child) then 'has-start'
    when exists (select 1 from public.workbooks where child_id = v_child) then 'v1-child'
    -- A saved card waiting for its first workbook: every card_setups row is a v1 card until checkout versions exist.
    when exists (select 1 from public.card_setups where child_id = v_child and card_saved_at is not null) then 'v1-card'
  end;

  if v_outcome is null then
    if p_start_sheet is null or p_snapshot_hash is null then return jsonb_build_object('status', 'no_sheet'); end if;
    -- 4. The bank lock bank_freeze_level takes, last: no freeze of any level runs between this check and the insert.
    -- Every row lock the insert's and the update's fence triggers ask for (the parent FOR SHARE) is already held, so
    -- nothing after this point waits for another transaction while the bank lock is held.
    perform pg_advisory_xact_lock(hashtext('unica.bank_freeze_level'));
    select s.id, s.content_hash into v_snapshot, v_hash from public.bank_snapshots s
    where s.level_id = v_level order by s.version desc limit 1;
    if v_hash is distinct from p_snapshot_hash
      or not exists (select 1 from public.bank_levels where id = v_level and status = 'live') then
      return jsonb_build_object('status', 'snapshot_changed');
    end if;
    if not exists (
      select 1 from public.bank_snapshot_items i
      where i.snapshot_id = v_snapshot and i.kind = 'topic' and i.content->>'code' = v_topic and i.content->'sheets'->>0 = p_start_sheet
    ) or not exists (
      select 1 from public.bank_snapshot_items i where i.snapshot_id = v_snapshot and i.kind = 'sheet' and i.key = p_start_sheet
    ) then
      return jsonb_build_object('status', 'no_sheet');
    end if;
    insert into public.child_bank_state (child_id, parent_id, level_id, start_sheet_id, level_test_state, pages_request)
    values (v_child, v_parent, v_level, p_start_sheet, 'not-due', 'same')
    on conflict do nothing;
    v_outcome := case when found then 'written' else 'has-start' end;
  end if;

  update public.assessment_v2_attempts
  set committed_start = (v_outcome = 'written'), start_outcome = v_outcome, start_decided_at = now()
  where id = p_attempt_id;
  return jsonb_build_object('status', 'decided', 'committed', v_outcome = 'written', 'outcome', v_outcome, 'already', false);
end $function$;

CREATE OR REPLACE FUNCTION public.record_workbook_start(p_child uuid, p_parent uuid, p_level text, p_start_sheet text, p_level_test_state text, p_pages_request text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform pg_advisory_xact_lock(hashtextextended('child-bank-state:' || p_child::text, 0));
  if exists (select 1 from public.workbooks where child_id = p_child and generator = 'v2') then return 'has-v2-book'; end if;
  if exists (select 1 from public.child_bank_state where child_id = p_child and level_id = p_level) then return 'exists'; end if;
  if exists (select 1 from public.child_bank_state where child_id = p_child) then return 'has-start'; end if;
  if exists (select 1 from public.workbooks where child_id = p_child) then return 'v1-child'; end if;
  insert into public.child_bank_state (child_id, parent_id, level_id, start_sheet_id, level_test_state, pages_request)
  values (p_child, p_parent, p_level, p_start_sheet, p_level_test_state, p_pages_request)
  on conflict (child_id, level_id) do nothing;
  if not found then return 'exists'; end if;
  return 'written';
end $function$;

CREATE OR REPLACE FUNCTION public.lock_printed_workbook()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id uuid; v_status text;
begin
  if tg_table_name = 'workbooks' then
    if old.status in ('printed', 'shipped') and (
      new.status not in ('printed', 'shipped') or (old.status = 'shipped' and new.status <> 'shipped')
      or (new.id, new.parent_id, new.child_id, new.number, new.levels, new.pdf_path, new.profile_build, new.approved_at, new.printed_at, new.printed_revision, new.pdf_sha256, new.print_manifest)
        is distinct from (old.id, old.parent_id, old.child_id, old.number, old.levels, old.pdf_path, old.profile_build, old.approved_at, old.printed_at, old.printed_revision, old.pdf_sha256, old.print_manifest)
      or (old.status = 'shipped' and new.shipped_at is distinct from old.shipped_at)
    ) then
      raise exception 'workbook % is %: it cannot change', old.id, old.status using errcode = 'P0001';
    end if;
    return new;
  end if;
  if tg_table_name = 'workbook_draft_revisions' then
    v_id := new.draft_id;
  else
    v_id := new.workbook_id;
  end if;
  -- Share-lock the workbook row: marking it printed (an update of that row) waits for this edit to commit, and an edit
  -- that starts after the mark reads the new status (review P2-1 on #420).
  select status into v_status from public.workbooks where id = v_id for share;
  if v_status in ('printed', 'shipped') then
    raise exception 'workbook % is %: it cannot change', v_id, v_status using errcode = 'P0001';
  end if;
  return new;
end $function$;
create trigger lock_printed_workbook before update on public.workbooks for each row execute function public.lock_printed_workbook();
create trigger lock_printed_workbook before insert or update on public.workbook_pages for each row execute function public.lock_printed_workbook();

CREATE OR REPLACE FUNCTION public.mark_workbook(p_workbook uuid, p_to text, p_by uuid, p_by_email text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare w record; v_first boolean := false; v_at timestamptz := now();
begin
  if p_to is null or p_to not in ('printed', 'shipped') then
    return jsonb_build_object('status', 'refused', 'reason', 'the new status is not printed or shipped');
  end if;
  select id, parent_id, child_id, number, status into w from public.workbooks where id = p_workbook;
  if not found then return jsonb_build_object('status', 'refused', 'reason', 'the workbook is not known'); end if;
  perform 1 from public.children where id = w.child_id for no key update;
  perform 1 from public.workbook_drafts where id = p_workbook for no key update;
  select id, parent_id, child_id, number, status into w from public.workbooks where id = p_workbook for update;
  if p_to = 'printed' and w.status <> 'approved' then
    return jsonb_build_object('status', 'refused', 'reason', format('the workbook is %s, not approved', w.status));
  end if;
  if p_to = 'shipped' and w.status <> 'printed' then
    return jsonb_build_object('status', 'refused', 'reason', format('the workbook is %s, not printed', w.status));
  end if;
  declare behind record;
  begin
    select b.number, b.status into behind from public.workbooks b
      where b.child_id = w.child_id and b.number < w.number
        and b.status = any (case p_to when 'printed' then array['draft', 'approved'] else array['draft', 'approved', 'printed'] end)
        and (b.generator = 'v2' or exists (select 1 from public.workbooks v where v.id = p_workbook and v.generator = 'v2'))
      order by b.number limit 1;
    if found then
      return jsonb_build_object('status', 'refused', 'reason',
        format('workbook %s is still %s: move it to %s first', behind.number, behind.status, p_to));
    end if;
  end;
  if p_to = 'printed' then
    update public.workbooks set status = 'printed', printed_at = v_at where id = p_workbook;
  else
    v_first := not exists (select 1 from public.workbooks where child_id = w.child_id and status = 'shipped' and id <> p_workbook);
    update public.workbooks set status = 'shipped', shipped_at = v_at where id = p_workbook;
  end if;
  insert into public.workbook_audit (parent_id, child_id, draft_id, workbook_id, actor_id, actor_email, action, detail)
    values (w.parent_id, w.child_id,
      (select id from public.workbook_drafts where id = p_workbook), p_workbook, p_by, p_by_email, 'workbook-' || p_to,
      jsonb_build_object('number', w.number) || case when p_to = 'shipped' then jsonb_build_object('firstShipped', v_first) else '{}'::jsonb end);
  return jsonb_build_object('status', 'marked', 'to', p_to, 'at', v_at, 'firstShipped', v_first);
end $function$;

grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
