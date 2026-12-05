-- UNI-305 review round 4 (PR #1374): bank_freeze_level as in 20261203235000_bank_freeze_hardening_v3, with two fixes.
--   1. A missing level is refused right after its row is read: the share lock of the other level rows (a PERFORM) set
--      FOUND again, so a level that was not there passed on to the next checks whenever there was no other level row.
--   2. One direction rule for builds-on links between two frozen levels that are not retired, read from both ends
--      (src/lib/workbook-v2-bank/links-from-above.ts): a link source -> target needs position(target) < position(source)
--      on the ladder, never the level names, and a tested topic target in the target level's latest snapshot. It is checked
--      for the level's own links into other frozen levels (by their name now or the name in their latest snapshot) and for
--      the links of other frozen levels into the level. A link into a level with no frozen snapshot keeps the order of
--      level names, and a link inside the level keeps the order of topic numbers.
-- The function name, its argument, its result, security definer, search_path and grants are unchanged.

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
begin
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

  -- Every live story item belongs to the snapshot. A missing default region must be corrected before freezing.
  if v_level.default_region is null and exists (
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
  where latest.decision is distinct from 'approved';
  if v_problem is not null then
    raise exception 'bank level %: these items are not approved at their current revision: %', v_level_id, v_problem using errcode = 'PT409';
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
  if exists (select 1 from jsonb_to_recordset(v_items) as g(kind text, content jsonb) where g.kind = 'topic' and g.content ? 'tested') then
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

  -- The snapshot holds every revised item of the working copy that is not retired.
  select string_agg(format('%s "%s"', coalesce(l.kind, i.kind), coalesce(l.key, i.key)), ', ') into v_problem
  from public.bank_live_items(v_level_id) l
  full join (
    select r.kind, r.key from jsonb_to_recordset(v_items) as r(kind text, key text) where r.kind in ('sheet', 'question', 'scenario', 'region_pack')
  ) i on i.kind = l.kind and i.key = l.key
  where l.key is null or i.key is null;
  if v_problem is not null then
    raise exception 'bank level %: the snapshot items do not match the working copy: %', v_level_id, v_problem using errcode = 'PT409';
  end if;

  -- Each item, the level header and topics included, is the working copy as draftFromRows and withDisplayCodes give it
  -- (src/lib/workbook-v2-bank/draft.ts, snapshot-items.ts): same kind, key, place and content (jsonb equality), a topic's
  -- tested flag aside (checked above).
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
      || case when v_level.default_region is null then '{}'::jsonb else jsonb_build_object('defaultRegion', v_level.default_region) end
    union all
    select 'topic', t.id, t.pos, jsonb_build_object('id', t.id, 'code', v_level.display_name || '-' || (t.pos + 1), 'title', t.title,
      'sheets', coalesce((select jsonb_agg(p.sheet_id order by p.in_topic) from placed p where p.topic_pos = t.pos), '[]'::jsonb))
      || case when jsonb_typeof(v_level.config->'ladder'->'buildsOn'->t.id) = 'array'
        then jsonb_build_object('buildsOn', v_level.config->'ladder'->'buildsOn'->t.id) else '{}'::jsonb end
      || case when jsonb_typeof(v_level.config->'ladder'->'test'->t.id) = 'array'
        then jsonb_build_object('test', v_level.config->'ladder'->'test'->t.id) else '{}'::jsonb end
    from topics t
    union all
    select 'sheet', p.sheet_id, p.pos, jsonb_build_object('id', p.sheet_id, 'firstPage', 1 + 2 * p.pos, 'front', p.content->'front', 'back', p.content->'back')
    from placed p
    union all
    select 'question', q.id, (row_number() over (order by q.position, q.id) - 1)::integer,
      jsonb_build_object('id', q.id, 'scenarioKind', q.scenario_kind, 'slots', q.slots, 'unit', q.unit, 'solver', q.solver, 'difficulty', q.difficulty, 'phrasings', q.phrasings)
      || case when q.regions is null then '{}'::jsonb else jsonb_build_object('regions', to_jsonb(q.regions)) end
    from public.bank_questions q where q.level_id = v_level_id and q.status <> 'retired'
    union all
    select 'scenario', s.id, (row_number() over (order by s.position, s.id) - 1)::integer,
      jsonb_build_object('id', s.id, 'interest', s.interest, 'kind', s.kind) || s.content
    from public.bank_scenarios s where s.level_id = v_level_id and s.status <> 'retired'
    union all
    select 'region_pack', r.id, (row_number() over (order by r.position, r.id) - 1)::integer,
      jsonb_build_object('id', r.id, 'units', r.units, 'coins', r.coins, 'spelling', r.spelling)
    from public.bank_region_packs r where r.level_id = v_level_id and r.status <> 'retired'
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
    insert into public.bank_snapshots (level_id, version, name, content_hash, manifest_hash, min_engine_version, item_count, frozen_by)
    values (v_level_id, v_next, v_name, p_freeze->>'contentHash', p_freeze->>'manifestHash', p_freeze->>'minEngineVersion',
      jsonb_array_length(v_items), p_freeze->>'frozenBy')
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
