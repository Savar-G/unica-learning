-- UNI-330: a test-only freeze of a bank level, so the Assessment v2 placement test can use a level (its groups, key
-- topics, builds-on links and test rows) before all 200 of its workbook sheets are written, drawn and approved. The
-- full 200-sheet freeze stays the gate for books (GO5, UNI-229). Additive only:
--   * bank_snapshots.scope: 'full' (the whole workbook level, every snapshot so far, the default) or 'test' (the level
--     header and its topics only, every topic with no sheet; src/lib/workbook-v2-bank/freeze-level.ts, freezeTestLevel).
--   * bank_freeze_level as in 20261204001500_bank_freeze_hardening_v4, with p_freeze->>'scope' ('full' when absent).
--     A 'test' snapshot is refused for a live level; needs the level's 3 groups and every topic's tested flag; skips the
--     default-region check and the approval check (it copies no sheet, question, scenario or region pack, so the working
--     copy keeps its draft sheets as they are); holds only 'level' and 'topic' items, exactly frozenTestItems (the header
--     with no defaultRegion, each topic with sheets []); and runs every check of the ladder, the test rows, the tested
--     flags and the builds-on links between frozen levels, both ways, and every hash check, as a full freeze does.
--     A 'full' snapshot must hold at least one sheet: a level with no sheet is frozen with scope 'test' or not at all.
--     No topic code of the snapshot may be a topic code of the latest snapshot of another frozen level that is not
--     retired (the ladder reader refuses two topics with one code, so such a freeze would stop every placement test).
--   * bank_write_level as in 20261204193500_assessment_v2_resume_limit_and_bank_guard: a level goes live (a new level,
--     or one whose status was not 'live') only when its latest snapshot has scope 'full' and holds a sheet. A write that
--     changes the place or the status, or writes a live level, takes the freeze lock before the level's row lock, as
--     before, so it never crosses a freeze; one that finds such a change only under its row lock (the level changed
--     after the first read) is refused as stale (PT409) instead of taking the freeze lock after the row lock.
--   * bank_level_live_requires_full_freeze, a new trigger: no update of bank_levels (bank_write_level or a direct one)
--     takes a level to 'live' from another status unless its latest snapshot has scope 'full' and holds a sheet. A direct
--     insert of a 'live' row is left alone: the hosted probes insert synthetic live levels as fixtures
--     (workbook_start_once_hosted.sql), and bank_write_level, the only app writer, refuses a new live level itself.
-- Function names, arguments, results, security, search_path and grants are unchanged.
-- compat: live origin/main callers of bank_freeze_level send no "scope" and get the full freeze, with the same refusals
-- (PT409, 22023) and the same answer { snapshotId, version }. bank_write_level answers { version } as before, and its new
-- refusal uses PT409, which origin/main's supabase-store.ts already turns into a refused write (never a thrown error).
-- origin/main reads bank_snapshots by named columns, so the new column changes none of its reads.

set local lock_timeout = '5s';
set local statement_timeout = '30s';

alter table public.bank_snapshots add column if not exists scope text not null default 'full' check (scope in ('full', 'test'));

create or replace function public.bank_freeze_level(p_freeze jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_prev_flag text := current_setting('unica.in_bank_freeze_level', true);
  v_level_id text := p_freeze->>'levelId';
  v_expected timestamptz := (p_freeze->>'expected')::timestamptz;
  v_version integer := (p_freeze->>'version')::integer;
  v_name text := p_freeze->>'name';
  v_items jsonb := coalesce(p_freeze->'items', '[]');
  v_level public.bank_levels;
  v_next integer;
  v_problem text;
  v_manifest text;
  v_content text;
  v_snapshot uuid;
  v_written integer;
  v_groups jsonb;
  v_links jsonb;
  v_tests jsonb;
  v_flags jsonb;
  v_count integer;
  v_prev_name text;
  v_frozen jsonb;
  v_order text;
  -- compat: callers on origin/main never send "scope", so they keep the full freeze of 20261204001500 unchanged.
  v_scope text := coalesce(p_freeze->>'scope', 'full');
begin
  if v_scope not in ('full', 'test') then
    raise exception 'bank level %: the scope of a snapshot is "full" or "test"', v_level_id using errcode = '22023';
  end if;
  -- One freeze at a time, of any level: the checks against the other frozen levels below read what no other freeze can
  -- change before this one commits.
  perform pg_advisory_xact_lock(hashtext('unica.bank_freeze_level'));
  select * into v_level from public.bank_levels where id = v_level_id for update;
  if not found then
    raise exception 'bank level %: there is no such level', v_level_id using errcode = '22023';
  end if;
  -- The other levels cannot move, be renamed or be retired while this freeze reads them.
  perform 1 from public.bank_levels where id <> v_level_id order by id for share;
  if v_expected is null or v_level.updated_at <> v_expected then
    raise exception 'bank level %: it changed since it was read', v_level_id using errcode = 'PT409';
  end if;
  if public.bank_level_place(v_level.display_name) is null then
    raise exception 'bank level %: its name must be a number from 1 to 99, Calc 1 or Calc 2', v_level_id using errcode = 'PT409';
  end if;
  select coalesce(max(version), 0) + 1 into v_next from public.bank_snapshots where level_id = v_level_id;
  if v_version is distinct from v_next then
    raise exception 'bank level %: version % is taken or skipped; the next version is %', v_level_id, v_version, v_next using errcode = 'PT409';
  end if;

  -- The freeze checked this level against the latest snapshot of every other frozen level that is not retired, at its
  -- place on the ladder. When it names them, they must still be exactly those: no level frozen since, none frozen again,
  -- none retired or back, none moved.
  if p_freeze ? 'expectedOtherSnapshots' then
    if jsonb_typeof(p_freeze->'expectedOtherSnapshots') is distinct from 'array' then
      raise exception 'bank level %: expectedOtherSnapshots must be a list', v_level_id using errcode = '22023';
    end if;
    if exists (
      with actual as (
        select l.id as level_id, (select s.id::text from public.bank_snapshots s where s.level_id = l.id order by s.version desc limit 1) as snapshot_id,
          l.position::numeric as position
        from public.bank_levels l where l.id <> v_level_id and l.status <> 'retired'
      ), named as (
        select e.value->>'levelId' as level_id, e.value->>'snapshotId' as snapshot_id,
          case when jsonb_typeof(e.value->'position') = 'number' then (e.value->>'position')::numeric end as position
        from jsonb_array_elements(p_freeze->'expectedOtherSnapshots') e
      )
      select 1 from (select * from actual where snapshot_id is not null) a
      full join named n on n.level_id = a.level_id and n.snapshot_id = a.snapshot_id and n.position = a.position
      where a.level_id is null or n.level_id is null
      union all
      select 1 from named n group by n.level_id having count(*) > 1
    ) then
      raise exception 'bank level %: another level was frozen while this level was being checked; retry the freeze', v_level_id using errcode = 'PT409';
    end if;
  end if;

  -- A test-only snapshot never becomes a book: a live level's books are made from its latest snapshot, which stays full.
  if v_scope = 'test' and v_level.status = 'live' then
    raise exception '%', format('bank level %s: a live workbook level cannot take a test-only snapshot; run a full freeze', v_level_id) using errcode = 'PT409';
  end if;

  -- Every live story item belongs to the snapshot. A missing default region must be corrected before freezing. A
  -- test-only snapshot copies no story item (and no sheet), so it skips this check and the approvals below.
  if v_scope = 'full' and v_level.default_region is null and exists (
    select 1 from public.bank_live_items(v_level_id) l where l.kind <> 'sheet'
  ) then
    raise exception 'For level "%", set a default region or retire its questions, scenarios and region packs before it can freeze.', v_level_id using errcode = 'PT409';
  end if;

  -- The latest review of the current revision of every item that is not retired must be an approval.
  select string_agg(format('%s "%s" (revision %s)', l.kind, l.key, l.revision), ', ' order by l.kind, l.key) into v_problem
  from public.bank_live_items(v_level_id) l
  left join lateral (
    select r.decision from public.bank_reviews r
    where r.level_id = v_level_id and r.item_kind = l.kind and r.item_key = l.key and r.revision = l.revision
    order by r.id desc limit 1
  ) latest on true
  where v_scope = 'full' and latest.decision is distinct from 'approved';
  if v_problem is not null then
    raise exception 'bank level %: these items are not approved at their current revision: %', v_level_id, v_problem using errcode = 'PT409';
  end if;

  -- A full snapshot is a workbook level: it holds sheets. A level with none is frozen for the placement test only.
  if v_scope = 'full' and not exists (select 1 from jsonb_to_recordset(v_items) as g(kind text) where g.kind = 'sheet') then
    raise exception '%', format('bank level %s: a full freeze requires workbook sheets; use scope "test" for a test-only snapshot', v_level_id) using errcode = 'PT409';
  end if;

  -- The other frozen levels that are not retired, by every name a link may use for one: its name now and the name in its
  -- latest snapshot's header. A link into one of them goes by the places on the ladder (checked below), never the names.
  select coalesce(jsonb_agg(jsonb_build_object('name', n.name, 'position', f.position, 'snapshot_id', f.snapshot_id)), '[]'::jsonb) into v_frozen
  from (
    select l.display_name, l.position, (select s.id from public.bank_snapshots s where s.level_id = l.id order by s.version desc limit 1) as snapshot_id
    from public.bank_levels l where l.id <> v_level_id and l.status <> 'retired'
  ) f
  cross join lateral (
    select f.display_name as name
    union
    select i.content->'level'->>'name' from public.bank_snapshot_items i where i.snapshot_id = f.snapshot_id and i.kind = 'level'
  ) n
  where f.snapshot_id is not null and n.name is not null and n.name <> v_level.display_name;

  -- The ladder: exactly 3 groups of 6 to 8 topics in a row, the last ending at the last topic; at most 2 builds-on links a
  -- topic, each to a topic earlier in the ladder (an earlier level, or a smaller topic number of this level).
  v_groups := v_level.config->'ladder'->'groups';
  v_links := v_level.config->'ladder'->'buildsOn';
  if v_scope = 'test' and jsonb_typeof(v_groups) is distinct from 'array' then
    raise exception '%', format('bank level %s: a test-only snapshot needs the level''s 3 groups', v_level_id) using errcode = 'PT409';
  end if;
  if jsonb_typeof(v_groups) = 'array' then
    if jsonb_array_length(v_groups) <> 3 then
      raise exception 'bank level %: it must have exactly 3 groups', v_level_id using errcode = 'PT409';
    end if;
    if exists (
      with keys as (
        select g.ord, case when jsonb_typeof(g.value->'keyTopic') = 'number' and (g.value->>'keyTopic') ~ '^[0-9]{1,9}$'
          then (g.value->>'keyTopic')::integer end as key
        from jsonb_array_elements(v_groups) with ordinality as g(value, ord)
      ), sized as (
        select k.ord, k.key, k.key - coalesce(lag(k.key) over (order by k.ord), 0) as size from keys k
      )
      select 1 from sized s where s.size is null or s.size not between 6 and 8
        or (s.ord = 3 and s.key is distinct from (select count(*) from public.bank_topics t where t.level_id = v_level_id and t.status <> 'retired'))
    ) then
      raise exception 'bank level %: each group must hold 6 to 8 topics in a row, and the last group must end at the last topic', v_level_id using errcode = 'PT409';
    end if;
  end if;
  with topics as (
    select t.id, (row_number() over (order by t.position, t.id))::integer as num
    from public.bank_topics t where t.level_id = v_level_id and t.status <> 'retired'
  ), links as (
    select tp.num, l.value as link, l.ord from topics tp
    cross join lateral jsonb_array_elements(case when jsonb_typeof(v_links->tp.id) = 'array' then v_links->tp.id else '[]'::jsonb end) with ordinality as l(value, ord)
  )
  select string_agg(v_level.display_name || '-' || c.num, ', ' order by c.num) into v_problem
  from (select l.num from links l group by l.num having count(*) > 2) c;
  if v_problem is not null then
    raise exception 'bank level %: these topics have more than 2 builds-on links: %', v_level_id, v_problem using errcode = 'PT409';
  end if;
  with topics as (
    select t.id, (row_number() over (order by t.position, t.id))::integer as num
    from public.bank_topics t where t.level_id = v_level_id and t.status <> 'retired'
  ), links as (
    select tp.num, l.value as link, l.ord from topics tp
    cross join lateral jsonb_array_elements(case when jsonb_typeof(v_links->tp.id) = 'array' then v_links->tp.id else '[]'::jsonb end) with ordinality as l(value, ord)
  )
  select string_agg(format('%s-%s -> %s', v_level.display_name, l.num, coalesce(l.link #>> '{}', l.link::text)), ', ' order by l.num, l.ord) into v_problem
  from links l
  where case when jsonb_typeof(l.link) = 'string' and (l.link #>> '{}') ~ '^([1-9][0-9]?|Calc [12])-[1-9][0-9]?$' then not (
    (split_part(l.link #>> '{}', '-', 1) = v_level.display_name and split_part(l.link #>> '{}', '-', 2)::integer < l.num)
    or (split_part(l.link #>> '{}', '-', 1) <> v_level.display_name
      and exists (select 1 from jsonb_array_elements(v_frozen) f where f.value->>'name' = split_part(l.link #>> '{}', '-', 1)))
    or (split_part(l.link #>> '{}', '-', 1) <> v_level.display_name
      and public.bank_level_place(split_part(l.link #>> '{}', '-', 1)) < public.bank_level_place(v_level.display_name))
  ) else true end;
  if v_problem is not null then
    raise exception 'bank level %: these builds-on links do not point to an earlier topic: %', v_level_id, v_problem using errcode = 'PT409';
  end if;

  -- The test rows: never a word problem or a row of a word sheet, and a row with no shape has one answer that two different
  -- people entered alike.
  v_tests := v_level.config->'ladder'->'test';
  with topics as (
    select t.id, (row_number() over (order by t.position, t.id))::integer as num
    from public.bank_topics t where t.level_id = v_level_id and t.status <> 'retired'
  ), trows as (
    select tp.num, r.value as row, r.ord from topics tp
    cross join lateral jsonb_array_elements(case when jsonb_typeof(v_tests->tp.id) = 'array' then v_tests->tp.id else '[]'::jsonb end) with ordinality as r(value, ord)
  )
  select string_agg(format('%s-%s/%s', v_level.display_name, r.num, r.row->>'id'), ', ' order by r.num, r.ord) into v_problem
  from trows r
  where r.row->>'shape' = 'story' or (jsonb_typeof(r.row->'fromSheet') = 'string' and exists (
    select 1 from public.bank_sheets s where s.level_id = v_level_id and s.sheet_id = r.row->>'fromSheet' and s.status <> 'retired' and s.kind = 'word'
  ));
  if v_problem is not null then
    raise exception 'bank level %: these test rows are word problems or come from word sheets: %', v_level_id, v_problem using errcode = 'PT409';
  end if;
  with topics as (
    select t.id, (row_number() over (order by t.position, t.id))::integer as num
    from public.bank_topics t where t.level_id = v_level_id and t.status <> 'retired'
  ), trows as (
    select tp.num, r.value as row, r.ord from topics tp
    cross join lateral jsonb_array_elements(case when jsonb_typeof(v_tests->tp.id) = 'array' then v_tests->tp.id else '[]'::jsonb end) with ordinality as r(value, ord)
  )
  select string_agg(format('%s-%s/%s', v_level.display_name, r.num, r.row->>'id'), ', ' order by r.num, r.ord) into v_problem
  from trows r
  where jsonb_typeof(r.row) = 'object' and not (r.row ? 'shape') and not coalesce((
    select count(*) >= 2
      and count(*) filter (where jsonb_typeof(e.value) = 'object') = count(*)
      and count(*) filter (where jsonb_typeof(e.value->'by') = 'string' and btrim(e.value->>'by') <> '') = count(*)
      and count(distinct lower(btrim(e.value->>'by'))) = count(*)
      and count(*) filter (where jsonb_typeof(e.value->'answer') = 'array' and jsonb_array_length(e.value->'answer') >= 1) = count(*)
      and count(distinct e.value->'answer') = 1
    from jsonb_array_elements(case when jsonb_typeof(r.row->'entries') = 'array' then r.row->'entries' else '[]'::jsonb end) e
  ), false);
  if v_problem is not null then
    raise exception 'bank level %: these test rows have no answer that two people entered alike: %', v_level_id, v_problem using errcode = 'PT409';
  end if;

  -- The tested flags that the freeze gives the topic items, when it gives any: one on every topic, true only with test rows,
  -- true on every key topic, true on at least 18 topics, false on at most 1 topic of a group, and never false on a topic
  -- that a builds-on link of the level points to.
  -- A test-only snapshot is read only by the placement test, so every topic must carry its flag.
  if v_scope = 'test' or exists (select 1 from jsonb_to_recordset(v_items) as g(kind text, content jsonb) where g.kind = 'topic' and g.content ? 'tested') then
    with given as (
      select g.key, g.content from jsonb_to_recordset(v_items) as g(kind text, key text, content jsonb) where g.kind = 'topic'
    ), keys as (
      select k.ord, case when jsonb_typeof(k.value->'keyTopic') = 'number' and (k.value->>'keyTopic') ~ '^[0-9]{1,9}$' then (k.value->>'keyTopic')::integer end as key
      from jsonb_array_elements(case when jsonb_typeof(v_level.config->'ladder'->'groups') = 'array' then v_level.config->'ladder'->'groups' else '[]'::jsonb end) with ordinality as k(value, ord)
    ), topics as (
      select t.id, (row_number() over (order by t.position, t.id))::integer as num
      from public.bank_topics t where t.level_id = v_level_id and t.status <> 'retired'
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'num', tp.num, 'code', v_level.display_name || '-' || tp.num, 'flag', gv.content->'tested',
      'tested', case when jsonb_typeof(gv.content->'tested') = 'boolean' then (gv.content->>'tested')::boolean end,
      'test_rows', case when jsonb_typeof(v_tests->tp.id) = 'array' then (select count(*) from jsonb_array_elements(v_tests->tp.id) r where jsonb_typeof(r.value) = 'object') else 0 end,
      'links', case when jsonb_typeof(v_links->tp.id) = 'array' then v_links->tp.id else '[]'::jsonb end,
      'grp', coalesce((select min(k.ord) from keys k where tp.num <= k.key), 0)
    )), '[]'::jsonb) into v_flags
    from topics tp left join given gv on gv.key = tp.id;

    if exists (select 1 from jsonb_to_recordset(v_flags) as f(num integer, code text, flag jsonb, tested boolean, test_rows integer, links jsonb, grp integer) where jsonb_typeof(f.flag) is distinct from 'boolean') then
      raise exception 'bank level %: every topic must say whether it is tested', v_level_id using errcode = 'PT409';
    end if;
    select string_agg(f.code, ', ' order by f.num) into v_problem from jsonb_to_recordset(v_flags) as f(num integer, code text, flag jsonb, tested boolean, test_rows integer, links jsonb, grp integer) where f.tested and f.test_rows = 0;
    if v_problem is not null then
      raise exception 'bank level %: these topics are tested and have no test rows: %', v_level_id, v_problem using errcode = 'PT409';
    end if;
    select string_agg(f.code, ', ' order by f.num) into v_problem from jsonb_to_recordset(v_flags) as f(num integer, code text, flag jsonb, tested boolean, test_rows integer, links jsonb, grp integer)
    where not f.tested and f.num in (
      select (k.value->>'keyTopic')::integer
      from jsonb_array_elements(case when jsonb_typeof(v_level.config->'ladder'->'groups') = 'array' then v_level.config->'ladder'->'groups' else '[]'::jsonb end) k
      where jsonb_typeof(k.value->'keyTopic') = 'number' and (k.value->>'keyTopic') ~ '^[0-9]{1,9}$'
    );
    if v_problem is not null then
      raise exception 'bank level %: these key topics are not tested: %', v_level_id, v_problem using errcode = 'PT409';
    end if;
    select count(*) into v_count from jsonb_to_recordset(v_flags) as f(num integer, code text, flag jsonb, tested boolean, test_rows integer, links jsonb, grp integer) where f.tested;
    if v_count < 18 then
      raise exception 'bank level %: it has % tested topics, and a level needs at least 18', v_level_id, v_count using errcode = 'PT409';
    end if;
    select string_agg(c.grp::text, ', ' order by c.grp) into v_problem
    from (select f.grp from jsonb_to_recordset(v_flags) as f(num integer, code text, flag jsonb, tested boolean, test_rows integer, links jsonb, grp integer) where f.grp > 0 and not f.tested group by f.grp having count(*) > 1) c;
    if v_problem is not null then
      raise exception 'bank level %: these groups have more than 1 untested topic: %', v_level_id, v_problem using errcode = 'PT409';
    end if;
    select string_agg(format('%s -> %s', f.code, l.value #>> '{}'), ', ' order by f.num, l.ord) into v_problem
    from jsonb_to_recordset(v_flags) as f(num integer, code text, flag jsonb, tested boolean, test_rows integer, links jsonb, grp integer) cross join lateral jsonb_array_elements(f.links) with ordinality as l(value, ord)
    where exists (select 1 from jsonb_to_recordset(v_flags) as u(code text, tested boolean) where not u.tested and u.code = l.value #>> '{}');
    if v_problem is not null then
      raise exception 'bank level %: these builds-on links point to an untested topic: %', v_level_id, v_problem using errcode = 'PT409';
    end if;
  end if;

  -- Every builds-on link of this level into another frozen level points to a tested topic of that level's latest snapshot,
  -- and that level is below this one on the ladder (by position).
  with topics as (
    select t.id, (row_number() over (order by t.position, t.id))::integer as num
    from public.bank_topics t where t.level_id = v_level_id and t.status <> 'retired'
  ), links as (
    select tp.num, l.value #>> '{}' as link, l.ord from topics tp
    cross join lateral jsonb_array_elements(case when jsonb_typeof(v_links->tp.id) = 'array' then v_links->tp.id else '[]'::jsonb end) with ordinality as l(value, ord)
    where jsonb_typeof(l.value) = 'string'
  )
  select string_agg(format('%s-%s -> %s', v_level.display_name, l.num, l.link), ', ' order by l.num, l.ord) into v_problem
  from links l
  where exists (
    select 1 from jsonb_array_elements(v_frozen) f
    where f.value->>'name' = split_part(l.link, '-', 1) and (
      (f.value->>'position')::numeric >= v_level.position
      or not exists (
        select 1 from public.bank_snapshot_items i
        where i.snapshot_id = (f.value->>'snapshot_id')::uuid and i.kind = 'topic' and i.content->>'code' = l.link and i.content->'tested' = 'true'::jsonb
      )
    )
  );
  if v_problem is not null then
    raise exception 'bank level %: these builds-on links do not point to a tested topic of a frozen level below this level on the ladder: %', v_level_id, v_problem using errcode = 'PT409';
  end if;

  -- Every builds-on link of another frozen level (the latest snapshot of a level that is not retired, anywhere on the
  -- ladder) into this level points to a topic of this snapshot that is tested (src/lib/workbook-v2-bank/links-from-above.ts). A
  -- link counts when it names the level's name now or the name in its latest snapshot's header (renamed since).
  select i.content->'level'->>'name' into v_prev_name
  from public.bank_snapshots s join public.bank_snapshot_items i on i.snapshot_id = s.id and i.kind = 'level'
  where s.level_id = v_level_id order by s.version desc limit 1;
  with mine as (
    select g.content->>'code' as code, g.content->'tested' as tested
    from jsonb_to_recordset(v_items) as g(kind text, content jsonb) where g.kind = 'topic'
  ), others as (
    select l.position, (select s.id from public.bank_snapshots s where s.level_id = l.id order by s.version desc limit 1) as snapshot_id
    from public.bank_levels l
    where l.id <> v_level_id and l.status <> 'retired'
  ), links as (
    select a.position, i.position as topic_pos, i.content->>'code' as code, b.value #>> '{}' as link, b.ord
    from others a
    join public.bank_snapshot_items i on i.snapshot_id = a.snapshot_id and i.kind = 'topic'
    cross join lateral jsonb_array_elements(case when jsonb_typeof(i.content->'buildsOn') = 'array' then i.content->'buildsOn' else '[]'::jsonb end) with ordinality as b(value, ord)
    where jsonb_typeof(b.value) = 'string'
  )
  select
    string_agg(format('%s -> %s', l.code, l.link), ', ' order by l.position, l.topic_pos, l.ord) filter (where l.position <= v_level.position),
    string_agg(format('%s -> %s', l.code, l.link), ', ' order by l.position, l.topic_pos, l.ord)
      filter (where not exists (select 1 from mine m where m.code = l.link and m.tested = 'true'::jsonb))
  into v_order, v_problem
  from links l
  where l.link ~ '^([1-9][0-9]?|Calc [12])-[1-9][0-9]?$'
    and regexp_replace(l.link, '-[0-9]+$', '') in (v_level.display_name, coalesce(v_prev_name, v_level.display_name));
  if v_order is not null then
    raise exception 'bank level %: these builds-on links of other frozen levels come from a level that is not above this level on the ladder: %', v_level_id, v_order using errcode = 'PT409';
  end if;
  if v_problem is not null then
    raise exception 'bank level %: these builds-on links of other frozen levels point to a topic that this snapshot leaves untested or does not have: %', v_level_id, v_problem using errcode = 'PT409';
  end if;

  -- No topic code of this snapshot is a topic code of the latest snapshot of another frozen level that is not retired: the
  -- ladder reader refuses two topics with one code, so the placement test could read no ladder at all.
  select string_agg(distinct c.code, ', ' order by c.code), string_agg(distinct c.other, ', ' order by c.other) into v_problem, v_order
  from (
    select g.content->>'code' as code, l.id as other
    from jsonb_to_recordset(v_items) as g(kind text, content jsonb)
    join public.bank_levels l on l.id <> v_level_id and l.status <> 'retired'
    join public.bank_snapshot_items i on i.snapshot_id = (select s.id from public.bank_snapshots s where s.level_id = l.id order by s.version desc limit 1)
      and i.kind = 'topic' and i.content->>'code' = g.content->>'code'
    where g.kind = 'topic'
  ) c;
  if v_problem is not null then
    raise exception '%', format('bank level %s: these topic codes are already used by another frozen level (%s): %s', v_level_id, v_order, v_problem) using errcode = 'PT409';
  end if;
  v_order := null;

  -- A test-only snapshot holds only the level header and its topics: no sheet, question, scenario or region pack, whatever
  -- the working copy holds and whatever its review state.
  if v_scope = 'test' then
    select string_agg(format('%s/%s', r.kind, r.key), ', ' order by r.kind, r.key) into v_problem
    from jsonb_to_recordset(v_items) as r(kind text, key text) where r.kind is distinct from 'level' and r.kind is distinct from 'topic';
    if v_problem is not null then
      raise exception 'bank level %: a test-only snapshot holds only the level header and its topics: %', v_level_id, v_problem using errcode = 'PT409';
    end if;
  end if;

  -- A full snapshot holds every revised item of the working copy that is not retired.
  select string_agg(format('%s "%s"', coalesce(l.kind, i.kind), coalesce(l.key, i.key)), ', ') into v_problem
  from (select * from public.bank_live_items(v_level_id) where v_scope = 'full') l
  full join (
    select r.kind, r.key from jsonb_to_recordset(v_items) as r(kind text, key text) where r.kind in ('sheet', 'question', 'scenario', 'region_pack')
  ) i on i.kind = l.kind and i.key = l.key
  where l.key is null or i.key is null;
  if v_problem is not null then
    raise exception 'bank level %: the snapshot items do not match the working copy: %', v_level_id, v_problem using errcode = 'PT409';
  end if;

  -- Each item, the level header and topics included, is the working copy as draftFromRows and withDisplayCodes give it
  -- (src/lib/workbook-v2-bank/draft.ts, snapshot-items.ts): same kind, key, place and content (jsonb equality), a topic's
  -- tested flag aside (checked above). A test-only snapshot is frozenTestItems: the header with no default region, each
  -- topic with an empty sheets list, and nothing else.
  with topics as (
    select t.id, t.title, (row_number() over (order by t.position, t.id) - 1)::integer as pos
    from public.bank_topics t where t.level_id = v_level_id and t.status <> 'retired'
  ), sheets as (
    select s.sheet_id, s.content, tp.pos as topic_pos, row_number() over (partition by s.topic_id order by s.position, s.sheet_id) as in_topic
    from public.bank_sheets s join topics tp on tp.id = s.topic_id
    where s.level_id = v_level_id and s.status <> 'retired'
  ), placed as (
    select p.sheet_id, p.content, p.topic_pos, p.in_topic, (row_number() over (order by p.topic_pos, p.in_topic) - 1)::integer as pos from sheets p
  ), expected (kind, key, position, content) as (
    select 'level', v_level.id, 0,
      jsonb_build_object('id', v_name, 'level', jsonb_build_object('id', v_level.id, 'name', v_level.display_name)
        || case when jsonb_typeof(v_level.config->'ladder'->'groups') = 'array' then jsonb_build_object('groups', v_level.config->'ladder'->'groups') else '{}'::jsonb end)
      || case when coalesce((v_level.config->'draft') ? 'format', false) then jsonb_build_object('format', v_level.config->'draft'->'format') else '{}'::jsonb end
      || case when v_level.default_region is null or v_scope = 'test' then '{}'::jsonb else jsonb_build_object('defaultRegion', v_level.default_region) end
    union all
    select 'topic', t.id, t.pos, jsonb_build_object('id', t.id, 'code', v_level.display_name || '-' || (t.pos + 1), 'title', t.title,
      'sheets', case when v_scope = 'test' then '[]'::jsonb
        else coalesce((select jsonb_agg(p.sheet_id order by p.in_topic) from placed p where p.topic_pos = t.pos), '[]'::jsonb) end)
      || case when jsonb_typeof(v_level.config->'ladder'->'buildsOn'->t.id) = 'array'
        then jsonb_build_object('buildsOn', v_level.config->'ladder'->'buildsOn'->t.id) else '{}'::jsonb end
      || case when jsonb_typeof(v_level.config->'ladder'->'test'->t.id) = 'array'
        then jsonb_build_object('test', v_level.config->'ladder'->'test'->t.id) else '{}'::jsonb end
    from topics t
    union all
    select 'sheet', p.sheet_id, p.pos, jsonb_build_object('id', p.sheet_id, 'firstPage', 1 + 2 * p.pos, 'front', p.content->'front', 'back', p.content->'back')
    from placed p where v_scope = 'full'
    union all
    select 'question', q.id, (row_number() over (order by q.position, q.id) - 1)::integer,
      jsonb_build_object('id', q.id, 'scenarioKind', q.scenario_kind, 'slots', q.slots, 'unit', q.unit, 'solver', q.solver, 'difficulty', q.difficulty, 'phrasings', q.phrasings)
      || case when q.regions is null then '{}'::jsonb else jsonb_build_object('regions', to_jsonb(q.regions)) end
    from public.bank_questions q where v_scope = 'full' and q.level_id = v_level_id and q.status <> 'retired'
    union all
    select 'scenario', s.id, (row_number() over (order by s.position, s.id) - 1)::integer,
      jsonb_build_object('id', s.id, 'interest', s.interest, 'kind', s.kind) || s.content
    from public.bank_scenarios s where v_scope = 'full' and s.level_id = v_level_id and s.status <> 'retired'
    union all
    select 'region_pack', r.id, (row_number() over (order by r.position, r.id) - 1)::integer,
      jsonb_build_object('id', r.id, 'units', r.units, 'coins', r.coins, 'spelling', r.spelling)
    from public.bank_region_packs r where v_scope = 'full' and r.level_id = v_level_id and r.status <> 'retired'
  ), given as (
    select g.kind, g.key, g.position, case when g.kind = 'topic' then g.content - 'tested' else g.content end as content
    from jsonb_to_recordset(v_items) as g(kind text, key text, position integer, content jsonb)
  )
  select string_agg(format('%s "%s"', coalesce(e.kind, g.kind), coalesce(e.key, g.key)), ', ' order by coalesce(e.kind, g.kind), coalesce(e.key, g.key)) into v_problem
  from expected e full join given g on g.kind = e.kind and g.key = e.key
  where e.key is null or g.key is null or g.position is distinct from e.position or g.content is distinct from e.content;
  if v_problem is not null then
    raise exception 'bank level %: the content of these snapshot items is not the approved working copy: %', v_level_id, v_problem using errcode = 'PT409';
  end if;

  -- The hashes (snapshot-items.ts): each item's hash is the SHA-256 of the canonical JSON of its content; the manifest is
  -- the list of { kind, key, position, hash } in kind order, then place; the content hash is the hash of the whole
  -- snapshot, which is the header with its lists (the word-problem lists only when the header names a default region).
  with given as (
    select g.kind, g.key, g.position, g.hash, public.bank_canonical_json(g.content) as canon,
      array_position(array['level', 'topic', 'sheet', 'question', 'scenario', 'region_pack'], g.kind) as kind_order
    from jsonb_to_recordset(v_items) as g(kind text, key text, position integer, content jsonb, hash text)
  ), header as (
    select g.content from jsonb_to_recordset(v_items) as g(kind text, content jsonb) where g.kind = 'level'
  ), parts (k, v) as (
    select e.key, public.bank_canonical_json(e.value) from header h, jsonb_each(h.content) e
    where e.key not in ('topics', 'sheets', 'questions', 'scenarios', 'regionPacks')
    union all
    select l.list, '[' || coalesce((select string_agg(g.canon, ',' order by g.position) from given g where g.kind = l.kind), '') || ']'
    from (values ('topics', 'topic'), ('sheets', 'sheet'), ('questions', 'question'), ('scenarios', 'scenario'), ('regionPacks', 'region_pack')) l(list, kind)
    where l.kind in ('topic', 'sheet') or exists (select 1 from header h where h.content ? 'defaultRegion')
  )
  select
    (select string_agg(format('%s "%s"', g.kind, g.key), ', ' order by g.kind_order, g.position) from given g
      where encode(sha256(convert_to(g.canon, 'UTF8')), 'hex') is distinct from g.hash),
    (select encode(sha256(convert_to(public.bank_canonical_json(coalesce(jsonb_agg(jsonb_build_object('kind', g.kind, 'key', g.key, 'position', g.position, 'hash', g.hash)
      order by g.kind_order, g.position), '[]'::jsonb)), 'UTF8')), 'hex') from given g),
    (select encode(sha256(convert_to('{' || string_agg(to_jsonb(p.k)::text || ':' || p.v, ','
      order by public.bank_json_key_index(p.k) is null, public.bank_json_key_index(p.k), public.bank_json_utf16_sort_key(p.k) collate "C") || '}', 'UTF8')), 'hex') from parts p)
  into v_problem, v_manifest, v_content;
  if v_problem is not null then
    raise exception 'bank level %: the hash of these snapshot items is not the hash of their content: %', v_level_id, v_problem using errcode = 'PT409';
  end if;
  if v_manifest is distinct from p_freeze->>'manifestHash' then
    raise exception 'bank level %: the manifest hash is not the hash of the snapshot items', v_level_id using errcode = 'PT409';
  end if;
  if v_content is distinct from p_freeze->>'contentHash' then
    raise exception 'bank level %: the content hash is not the hash of the snapshot', v_level_id using errcode = 'PT409';
  end if;

  perform set_config('unica.in_bank_freeze_level', '1', true);
  begin
    insert into public.bank_snapshots (level_id, version, name, content_hash, manifest_hash, min_engine_version, item_count, frozen_by, scope)
    values (v_level_id, v_next, v_name, p_freeze->>'contentHash', p_freeze->>'manifestHash', p_freeze->>'minEngineVersion',
      jsonb_array_length(v_items), p_freeze->>'frozenBy', v_scope)
    returning id into v_snapshot;

    insert into public.bank_snapshot_items (snapshot_id, kind, key, position, content, hash)
    select v_snapshot, r.kind, r.key, r.position, r.content, r.hash
    from jsonb_to_recordset(v_items) as r(kind text, key text, position integer, content jsonb, hash text);
    get diagnostics v_written = row_count;
    if v_written <> jsonb_array_length(v_items) then
      raise exception 'bank level %: % of % snapshot items were written', v_level_id, v_written, jsonb_array_length(v_items) using errcode = 'PT409';
    end if;
    perform set_config('unica.in_bank_freeze_level', coalesce(v_prev_flag, ''), true);
  exception when others then
    perform set_config('unica.in_bank_freeze_level', coalesce(v_prev_flag, ''), true);
    raise;
  end;

  return jsonb_build_object('snapshotId', v_snapshot, 'version', v_next);
end $$;
revoke all on function public.bank_freeze_level(jsonb) from public, anon, authenticated;
grant execute on function public.bank_freeze_level(jsonb) to service_role;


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
  v_latest_scope text;
begin
  if v_level.id is null then
    raise exception 'bank_write_level: the level has no id' using errcode = '22023';
  end if;
  perform set_config('unica.in_bank_write_level', '1', true);
  begin
    -- A write that changes the place or state as first read, or writes a live level, takes the freeze lock before its
    -- row lock, as bank_freeze_level does, so the two never wait on each other in a cycle. A new live level takes it too
    -- (and is refused below).
    select * into v_old from public.bank_levels where id = v_level.id;
    if (not found and v_status = 'live')
      or (found and (v_old.position is distinct from v_level.position or v_old.status is distinct from v_status or v_status = 'live')) then
      perform pg_advisory_xact_lock(hashtext('unica.bank_freeze_level'));
      v_locked := true;
    end if;

    select * into v_old from public.bank_levels where id = v_level.id for update;
    v_exists := found;
    -- The freeze lock is never taken while this row lock is held: a write that needs it and did not take it above (the
    -- level changed between the two reads) is stale, and the caller reads the level again.
    if v_exists and not v_locked
      and (v_old.position is distinct from v_level.position or v_old.status is distinct from v_status or v_status = 'live') then
      raise exception '%', format('bank level %s: it changed since it was read', v_level.id) using errcode = 'PT409';
    end if;
    v_current := v_old.updated_at;
    v_now := greatest(clock_timestamp(), coalesce(v_current + interval '1 microsecond', clock_timestamp()));
    if not v_exists then
      if v_expected is not null then
        raise exception 'bank level %: it changed since it was read', v_level.id using errcode = 'PT409';
      end if;
      -- A new level has no snapshot, so no full workbook freeze: it cannot start live.
      if v_status = 'live' then
        raise exception '%', format('bank level %s: it cannot go live until it has a full workbook freeze', v_level.id) using errcode = 'PT409';
      end if;
      insert into public.bank_levels (id, display_name, position, status, config, basis, default_region, updated_at)
      values (v_level.id, v_level.display_name, v_level.position, v_status, coalesce(v_level.config, '{}'), v_level.basis, v_level.default_region, v_now);
    else
      if v_expected is null or v_current <> v_expected then
        raise exception 'bank level %: it changed since it was read', v_level.id using errcode = 'PT409';
      end if;

      select s.id, s.scope into v_snapshot, v_latest_scope from public.bank_snapshots s where s.level_id = v_level.id order by s.version desc limit 1;
      -- A level goes live only on a full workbook freeze (20261207200000): a test-only snapshot (scope 'test') holds no
      -- sheet, so no book can be made from it, and a full one must hold a sheet. The status change took the freeze lock
      -- above, before the row lock, so no freeze writes a newer snapshot in between (bank_level_live_requires_full_freeze
      -- checks the same on the update).
      if v_status = 'live' and v_old.status is distinct from 'live' and (v_latest_scope is distinct from 'full'
        or not exists (select 1 from public.bank_snapshot_items i where i.snapshot_id = v_snapshot and i.kind = 'sheet')) then
        raise exception '%', format('bank level %s: it cannot go live until it has a full workbook freeze', v_level.id) using errcode = 'PT409';
      end if;
      -- A change of place or status holds the freeze lock here (taken above, before the row lock).
      if v_snapshot is not null and (v_old.position is distinct from v_level.position or v_old.status is distinct from v_status) then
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

-- A level goes live only on a full workbook freeze, however its row is updated: bank_write_level checks it before its
-- update, and this trigger checks every update that takes a level to 'live' from another status, a direct one too.
-- Do not take the freeze advisory lock here: PostgreSQL already holds a row lock on public.bank_levels for new.id before
-- firing a BEFORE UPDATE trigger, whereas bank_freeze_level takes the advisory lock first and then locks bank_levels
-- (FOR UPDATE on its level, FOR SHARE on the rest). Taking the advisory lock here would invert that order and deadlock
-- (40P01) a direct promotion against a concurrent freeze. The row lock on new.id already serializes this trigger against
-- any bank_freeze_level on new.id (which holds FOR UPDATE on new.id before reading status or inserting bank_snapshots,
-- and is the only writer of bank_snapshots). A direct insert of a 'live' row is not checked (see the header).
create or replace function public.bank_level_live_requires_full_freeze()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_snapshot uuid;
  v_scope text;
begin
  select s.id, s.scope into v_snapshot, v_scope from public.bank_snapshots s where s.level_id = new.id order by s.version desc limit 1;
  if v_snapshot is null or v_scope is distinct from 'full'
    or not exists (select 1 from public.bank_snapshot_items i where i.snapshot_id = v_snapshot and i.kind = 'sheet') then
    raise exception '%', format('bank level %s: it cannot go live until it has a full workbook freeze', new.id) using errcode = 'PT409';
  end if;
  return new;
end $$;
create or replace trigger bank_level_live_requires_full_freeze before update of status on public.bank_levels
  for each row when (new.status = 'live' and old.status is distinct from 'live') execute function public.bank_level_live_requires_full_freeze();
-- A trigger function: no role calls it directly (Supabase's default privileges grant EXECUTE to service_role too).
revoke all on function public.bank_level_live_requires_full_freeze() from public, anon, authenticated, service_role;
