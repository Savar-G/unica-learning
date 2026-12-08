-- UNI-305 batch 2, review fixes of PR #1378. Additive only: one column with a default, one new service-only function,
-- and bank_write_level replaced with the same name, argument, result, security, search_path and grants.
--   * assessment_v2_attempts.resume_email_count: how many "email me a link to finish later" emails an attempt has sent.
--   * assessment_v2_claim_resume_email: under the attempt's row lock, refuses a missing ('not_found'), expired ('expired')
--     or finished ('closed') attempt, expires one past its window ('expired'), refuses one that already sent p_max_sends
--     emails ('rate_limited'), else counts one more send ('allowed'). The server calls it before each send, so a burst of
--     requests sends at most p_max_sends emails. No address is stored (D-348).
--   * bank_write_level as in 20261204170500_bank_write_level_frozen_links_guard, with one fix to check B1: a link of the
--     level's own latest snapshot is a link to itself only when it names the snapshot's header name (v_snap_name). Before,
--     every name of the level (its name now, the name the edit gives it) was taken off the other levels' names, so after
--     renames that gave this level another level's snapshot name, a link into that level was not checked
--     (src/lib/workbook-v2-bank/links-from-above.ts, linksBrokenByEdit, gives the same answer).

alter table public.assessment_v2_attempts
  add column if not exists resume_email_count integer not null default 0;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'assessment_v2_attempts_resume_email_count_check') then
    alter table public.assessment_v2_attempts
      add constraint assessment_v2_attempts_resume_email_count_check check (resume_email_count >= 0);
  end if;
end $$;

create or replace function public.assessment_v2_claim_resume_email(p_attempt_id uuid, p_now timestamptz, p_max_sends integer default 3)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
  v_resume_until timestamptz;
  v_count integer;
begin
  select status, resume_until, resume_email_count into v_status, v_resume_until, v_count
  from public.assessment_v2_attempts where id = p_attempt_id for update;
  if not found then return 'not_found'; end if;
  if v_status = 'expired' then return 'expired'; end if;
  if v_status <> 'in_progress' then return 'closed'; end if;
  if v_resume_until < p_now then
    update public.assessment_v2_attempts set status = 'expired' where id = p_attempt_id;
    return 'expired';
  end if;
  if v_count >= p_max_sends then return 'rate_limited'; end if;
  update public.assessment_v2_attempts set resume_email_count = resume_email_count + 1 where id = p_attempt_id;
  return 'allowed';
end;
$$;

revoke all on function public.assessment_v2_claim_resume_email(uuid, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.assessment_v2_claim_resume_email(uuid, timestamptz, integer) to service_role;

create or replace function public.bank_write_level(p_write jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_prev_flag text := current_setting('unica.in_bank_write_level', true);
  v_level public.bank_levels := jsonb_populate_record(null::public.bank_levels, p_write->'level');
  v_expected timestamptz := (p_write->>'expected')::timestamptz;
  v_current timestamptz;
  v_now timestamptz;
  v_taken text;
  v_sheet_count integer := jsonb_array_length(coalesce(p_write->'sheets', '[]'));
  v_written_sheets integer := 0;
  v_status text := coalesce(v_level.status, 'draft');
  v_old public.bank_levels;
  v_exists boolean;
  v_locked boolean := false;
  v_snapshot uuid;
  v_names text[];
  v_snap_name text;
  v_unretire boolean;
  v_problem text;
begin
  if v_level.id is null then
    raise exception 'bank_write_level: the level has no id' using errcode = '22023';
  end if;
  perform set_config('unica.in_bank_write_level', '1', true);
  begin
    -- A write that changes the place or state as first read takes the freeze lock before its row lock, as
    -- bank_freeze_level does, so the two never wait on each other in a cycle.
    select * into v_old from public.bank_levels where id = v_level.id;
    if found and (v_old.position is distinct from v_level.position or v_old.status is distinct from v_status) then
      perform pg_advisory_xact_lock(hashtext('unica.bank_freeze_level'));
      v_locked := true;
    end if;

    select * into v_old from public.bank_levels where id = v_level.id for update;
    v_exists := found;
    v_current := v_old.updated_at;
    v_now := greatest(clock_timestamp(), coalesce(v_current + interval '1 microsecond', clock_timestamp()));
    if not v_exists then
      if v_expected is not null then
        raise exception 'bank level %: it changed since it was read', v_level.id using errcode = 'PT409';
      end if;
      insert into public.bank_levels (id, display_name, position, status, config, basis, default_region, updated_at)
      values (v_level.id, v_level.display_name, v_level.position, v_status, coalesce(v_level.config, '{}'), v_level.basis, v_level.default_region, v_now);
    else
      if v_expected is null or v_current <> v_expected then
        raise exception 'bank level %: it changed since it was read', v_level.id using errcode = 'PT409';
      end if;

      select s.id into v_snapshot from public.bank_snapshots s where s.level_id = v_level.id order by s.version desc limit 1;
      if v_snapshot is not null and (v_old.position is distinct from v_level.position or v_old.status is distinct from v_status) then
        if not v_locked then
          perform pg_advisory_xact_lock(hashtext('unica.bank_freeze_level'));
          v_locked := true;
        end if;
        -- The other levels cannot move, be renamed, be retired or be frozen while this edit reads them.
        perform 1 from public.bank_levels where id <> v_level.id order by id for share;

        -- The name this level was frozen under (its latest snapshot's header), and every name a link of another level
        -- may use for it.
        v_snap_name := (select i.content->'level'->>'name' from public.bank_snapshot_items i where i.snapshot_id = v_snapshot and i.kind = 'level');
        v_names := array_remove(array[v_old.display_name, v_level.display_name, v_snap_name], null);
        v_unretire := v_old.status = 'retired';

        if v_status = 'retired' and not v_unretire then
          -- A. Every builds-on link of another frozen level that is not retired into this level.
          with frozen as (
            select l.position, (select s.id from public.bank_snapshots s where s.level_id = l.id order by s.version desc limit 1) as snapshot_id
            from public.bank_levels l where l.id <> v_level.id and l.status <> 'retired'
          )
          select string_agg(format('%s -> %s', i.content->>'code', b.value #>> '{}'), ', ' order by f.position, i.position, b.ord) into v_problem
          from frozen f
          join public.bank_snapshot_items i on i.snapshot_id = f.snapshot_id and i.kind = 'topic'
          cross join lateral jsonb_array_elements(case when jsonb_typeof(i.content->'buildsOn') = 'array' then i.content->'buildsOn' else '[]'::jsonb end) with ordinality as b(value, ord)
          where jsonb_typeof(b.value) = 'string'
            and (b.value #>> '{}') ~ '^([1-9][0-9]?|Calc [12])-[1-9][0-9]?$'
            and regexp_replace(b.value #>> '{}', '-[0-9]+$', '') = any(v_names);
          if v_problem is not null then
            raise exception 'bank level %: it cannot be retired while frozen levels build on it: %', v_level.id, v_problem using errcode = 'PT409';
          end if;

        elsif v_status <> 'retired' and (v_old.position is distinct from v_level.position or v_unretire) then
          -- B1. This level's own links (its latest snapshot) into another frozen level that is not retired, by that level's
          -- name now or the name in its latest snapshot's header: the target must be below this level's new place and,
          -- when it comes back from retired, the linked topic tested there. A link is to this level itself only when it
          -- names v_snap_name, the name the snapshot was frozen under; every other link is matched against every other
          -- frozen level, even when a rename since gave this level the same name.
          with frozen as (
            select l.display_name, l.position, (select s.id from public.bank_snapshots s where s.level_id = l.id order by s.version desc limit 1) as snapshot_id
            from public.bank_levels l where l.id <> v_level.id and l.status <> 'retired'
          ), targets as (
            select n.name, f.position, f.snapshot_id
            from frozen f
            cross join lateral (
              select f.display_name as name
              union
              select i.content->'level'->>'name' from public.bank_snapshot_items i where i.snapshot_id = f.snapshot_id and i.kind = 'level'
            ) n
            where f.snapshot_id is not null and n.name is not null
          ), links as (
            select i.position as topic_pos, i.content->>'code' as code, b.value #>> '{}' as link, b.ord
            from public.bank_snapshot_items i
            cross join lateral jsonb_array_elements(case when jsonb_typeof(i.content->'buildsOn') = 'array' then i.content->'buildsOn' else '[]'::jsonb end) with ordinality as b(value, ord)
            where i.snapshot_id = v_snapshot and i.kind = 'topic' and jsonb_typeof(b.value) = 'string'
              and (b.value #>> '{}') ~ '^([1-9][0-9]?|Calc [12])-[1-9][0-9]?$'
              and regexp_replace(b.value #>> '{}', '-[0-9]+$', '') is distinct from v_snap_name
          )
          select string_agg(format('%s -> %s', l.code, l.link), ', ' order by l.topic_pos, l.ord) into v_problem
          from links l
          where exists (
            select 1 from targets t
            where t.name = regexp_replace(l.link, '-[0-9]+$', '') and (
              t.position >= v_level.position
              or (v_unretire and not exists (
                select 1 from public.bank_snapshot_items ti
                where ti.snapshot_id = t.snapshot_id and ti.kind = 'topic' and ti.content->>'code' = l.link and ti.content->'tested' = 'true'::jsonb
              ))
            )
          );
          if v_problem is not null then
            raise exception 'bank level %: at this place on the ladder, these builds-on links do not point to a tested topic of a frozen level below it: %', v_level.id, v_problem using errcode = 'PT409';
          end if;

          -- B2. The links of every other frozen level that is not retired (its latest snapshot) into this level: the source
          -- must be above this level's new place and, when it comes back from retired, the linked topic tested in this
          -- level's latest snapshot.
          with frozen as (
            select l.position, (select s.id from public.bank_snapshots s where s.level_id = l.id order by s.version desc limit 1) as snapshot_id
            from public.bank_levels l where l.id <> v_level.id and l.status <> 'retired'
          ), links as (
            select f.position, i.position as topic_pos, i.content->>'code' as code, b.value #>> '{}' as link, b.ord
            from frozen f
            join public.bank_snapshot_items i on i.snapshot_id = f.snapshot_id and i.kind = 'topic'
            cross join lateral jsonb_array_elements(case when jsonb_typeof(i.content->'buildsOn') = 'array' then i.content->'buildsOn' else '[]'::jsonb end) with ordinality as b(value, ord)
            where jsonb_typeof(b.value) = 'string'
              and (b.value #>> '{}') ~ '^([1-9][0-9]?|Calc [12])-[1-9][0-9]?$'
              and regexp_replace(b.value #>> '{}', '-[0-9]+$', '') = any(v_names)
          )
          select string_agg(format('%s -> %s', l.code, l.link), ', ' order by l.position, l.topic_pos, l.ord) into v_problem
          from links l
          where l.position <= v_level.position
            or (v_unretire and not exists (
              select 1 from public.bank_snapshot_items mi
              where mi.snapshot_id = v_snapshot and mi.kind = 'topic' and mi.content->>'code' = l.link and mi.content->'tested' = 'true'::jsonb
            ));
          if v_problem is not null then
            raise exception 'bank level %: at this place on the ladder, these builds-on links of other frozen levels do not come from above it to a tested topic: %', v_level.id, v_problem using errcode = 'PT409';
          end if;
        end if;
      end if;

      update public.bank_levels
      set display_name = v_level.display_name, position = v_level.position, status = v_status, config = coalesce(v_level.config, '{}'),
        basis = v_level.basis, default_region = v_level.default_region, updated_at = v_now
      where id = v_level.id;
    end if;

    select string_agg(s.sheet_id, ', ' order by s.sheet_id) into v_taken
    from jsonb_populate_recordset(null::public.bank_sheets, coalesce(p_write->'sheets', '[]')) r
    join public.bank_sheets s on s.sheet_id = r.sheet_id
    where s.level_id <> v_level.id;
    if v_taken is not null then
      raise exception 'bank level %: the sheet ids % belong to another level', v_level.id, v_taken using errcode = '23505';
    end if;

    insert into public.bank_topics (level_id, id, code, position, title, child_title, standards_tags, basis, status, updated_at)
    select v_level.id, r.id, r.code, r.position, r.title, r.child_title, coalesce(r.standards_tags, '{}'), r.basis, r.status, v_now
    from jsonb_populate_recordset(null::public.bank_topics, coalesce(p_write->'topics', '[]')) r
    on conflict (level_id, id) do update set code = excluded.code, position = excluded.position, title = excluded.title, child_title = excluded.child_title,
      standards_tags = excluded.standards_tags, basis = excluded.basis, status = excluded.status, updated_at = excluded.updated_at;

    insert into public.bank_region_packs (level_id, id, position, units, coins, spelling, clock_format, date_format, grade_names, basis, revision, status, updated_at)
    select v_level.id, r.id, r.position, r.units, r.coins, r.spelling, r.clock_format, r.date_format, r.grade_names, r.basis, r.revision, r.status, v_now
    from jsonb_populate_recordset(null::public.bank_region_packs, coalesce(p_write->'regionPacks', '[]')) r
    on conflict (level_id, id) do update set position = excluded.position, units = excluded.units, coins = excluded.coins, spelling = excluded.spelling,
      clock_format = excluded.clock_format, date_format = excluded.date_format, grade_names = excluded.grade_names, basis = excluded.basis,
      revision = excluded.revision, status = excluded.status, updated_at = excluded.updated_at;

    insert into public.bank_scenarios (level_id, id, position, interest, level_band, kind, content, basis, revision, status, updated_at)
    select v_level.id, r.id, r.position, r.interest, r.level_band, r.kind, r.content, r.basis, r.revision, r.status, v_now
    from jsonb_populate_recordset(null::public.bank_scenarios, coalesce(p_write->'scenarios', '[]')) r
    on conflict (level_id, id) do update set position = excluded.position, interest = excluded.interest, level_band = excluded.level_band, kind = excluded.kind,
      content = excluded.content, basis = excluded.basis, revision = excluded.revision, status = excluded.status, updated_at = excluded.updated_at;

    insert into public.bank_questions (level_id, id, position, scenario_kind, regions, slots, unit, solver, difficulty, phrasings, basis, revision, status, updated_at)
    select v_level.id, r.id, r.position, r.scenario_kind, r.regions, r.slots, r.unit, r.solver, r.difficulty, r.phrasings, r.basis, r.revision, r.status, v_now
    from jsonb_populate_recordset(null::public.bank_questions, coalesce(p_write->'questions', '[]')) r
    on conflict (level_id, id) do update set position = excluded.position, scenario_kind = excluded.scenario_kind, regions = excluded.regions, slots = excluded.slots,
      unit = excluded.unit, solver = excluded.solver, difficulty = excluded.difficulty, phrasings = excluded.phrasings, basis = excluded.basis,
      revision = excluded.revision, status = excluded.status, updated_at = excluded.updated_at;

    insert into public.bank_sheets (sheet_id, level_id, topic_id, position, first_page, kind, content, basis, revision, status, updated_at)
    select r.sheet_id, v_level.id, r.topic_id, r.position, r.first_page, r.kind, r.content, coalesce(r.basis, '{}'), r.revision, r.status, v_now
    from jsonb_populate_recordset(null::public.bank_sheets, coalesce(p_write->'sheets', '[]')) r
    on conflict (sheet_id) do update set topic_id = excluded.topic_id, position = excluded.position, first_page = excluded.first_page, kind = excluded.kind,
      content = excluded.content, basis = excluded.basis, revision = excluded.revision, status = excluded.status, updated_at = excluded.updated_at
    where public.bank_sheets.level_id = excluded.level_id;

    get diagnostics v_written_sheets = row_count;
    if v_written_sheets <> v_sheet_count then
      raise exception 'bank level %: one or more sheet ids belong to another level', v_level.id using errcode = '23505';
    end if;

    perform set_config('unica.in_bank_write_level', coalesce(v_prev_flag, ''), true);
  exception when others then
    perform set_config('unica.in_bank_write_level', coalesce(v_prev_flag, ''), true);
    raise;
  end;

  return jsonb_build_object('version', v_now);
end $$;

revoke all on function public.bank_write_level(jsonb) from public, anon, authenticated;
grant execute on function public.bank_write_level(jsonb) to service_role;
