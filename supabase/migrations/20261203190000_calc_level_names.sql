-- UNI-335: Calc 1 and Calc 2 are levels, after Level 12 in the ladder (Savar, 2026-12-03). A level name is a number from
-- 1 to 99, Calc 1 or Calc 2 (src/lib/workbook-v2-bank/level-names.ts); bank_level_place gives its place in the ladder:
-- Level n at n, Calc 1 at 13 and Calc 2 at 14.
--   1. bank_freeze_level: 20261203121000_bank_freeze_test_rows with the name rule above, and a builds-on link that points
--      to another level must point to an earlier place in the ladder (Calc 1-1 -> 12-20 and Calc 2-1 -> Calc 1-20 pass;
--      12-20 -> Calc 1-1 is refused). Every other check of UNI-312 and UNI-313 is unchanged.
--   2. bank_topics.code holds 1 to 12 characters, so "Calc 1-20" fits.
--   3. workbooks.level_name keeps the level of a v2 book. A numbered level keeps its number in levels as before; Calc 1
--      and Calc 2 have no number, so their levels are empty and only level_name names them. Existing v2 books get their
--      name from their one number. publish_v2_workbook (20261202140240 otherwise unchanged) writes both.

create or replace function public.bank_level_place(p_name text)
returns integer language sql immutable set search_path = '' as $$
  select case
    when p_name ~ '^[1-9][0-9]?$' then p_name::integer
    when p_name = 'Calc 1' then 13
    when p_name = 'Calc 2' then 14
  end
$$;
revoke all on function public.bank_level_place(text) from public, anon, authenticated;
grant execute on function public.bank_level_place(text) to service_role;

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
begin
  select * into v_level from public.bank_levels where id = v_level_id for update;
  if not found then
    raise exception 'bank level %: there is no such level', v_level_id using errcode = '22023';
  end if;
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
    select count(*) >= 2 and count(distinct lower(btrim(e.value->>'by'))) = count(*) and count(distinct e.value->'answer') = 1
    from jsonb_array_elements(case when jsonb_typeof(r.row->'entries') = 'array' then r.row->'entries' else '[]'::jsonb end) e
    where jsonb_typeof(e.value) = 'object'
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

alter table public.bank_topics drop constraint bank_topics_code_check;
alter table public.bank_topics add constraint bank_topics_code_check check (char_length(code) between 1 and 12);

alter table public.workbooks add column level_name text check (level_name is null or char_length(level_name) between 1 and 8);
update public.workbooks set level_name = levels[1]::text where generator = 'v2' and cardinality(levels) = 1 and level_name is null;
alter table public.workbooks drop constraint workbooks_levels_check;
alter table public.workbooks add constraint workbooks_levels_check check (
  (cardinality(levels) between 1 and 30 and array_position(levels, null) is null and 1 <= all(levels) and 30 >= all(levels))
  or (cardinality(levels) = 0 and level_name is not null)
);

create or replace function public.publish_v2_workbook(p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' set statement_timeout = '30s' as $$
declare
  w jsonb := p_payload->'workbook';
  w_id uuid;
  w_child uuid;
  w_number integer;
  w_parent uuid;
  w_alloc public.workbook_v2_allocations;
  w_folder text;
  w_existing record;
  w_levels smallint[];
  w_level_name text;
  v_pages integer;
  v_questions integer;
  v_answers integer;
  v_sheets integer;
  v_time_logs integer;
  v_days integer;
  c text;
begin
  if jsonb_typeof(p_payload) is distinct from 'object' or jsonb_typeof(w) is distinct from 'object' then
    return jsonb_build_object('status', 'refused', 'reason', 'the book payload is incomplete');
  end if;
  begin
    w_id := (w->>'id')::uuid;
    w_child := (w->>'childId')::uuid;
    w_number := (w->>'number')::int;
  exception when invalid_text_representation then
    return jsonb_build_object('status', 'refused', 'reason', 'the book payload is incomplete');
  end;
  if w_id is null or w_child is null or w_number is null then
    return jsonb_build_object('status', 'refused', 'reason', 'the book payload is incomplete');
  end if;

  select parent_id into w_parent from public.children where id = w_child;
  if not found then return jsonb_build_object('status', 'refused', 'reason', 'the child is not known'); end if;
  perform 1 from public.parents where id = w_parent for share;
  select parent_id into w_parent from public.children where id = w_child for no key update;
  if not found then return jsonb_build_object('status', 'refused', 'reason', 'the child is not known'); end if;
  if not exists (select 1 from public.test_accounts where parent_id = w_parent) then
    return jsonb_build_object('status', 'refused', 'reason', 'v2 books are only for test families');
  end if;

  select * into w_alloc from public.workbook_v2_allocations a
    where a.workbook_id = w_id and a.child_id = w_child and a.parent_id = w_parent
      and a.input_hash = w->>'inputHash' and a.input_path = w->>'inputPath' and a.workbook_number = w_number;
  if not found then
    return jsonb_build_object('status', 'refused', 'reason', 'the book does not match its allocation');
  end if;

  select id, child_id, number, input_path, printed_revision into w_existing
    from public.workbooks where input_hash = w->>'inputHash';
  if found then
    if w_existing.id <> w_id or w_existing.child_id <> w_child
      or w_existing.number <> w_number or w_existing.input_path <> w->>'inputPath' then
      return jsonb_build_object('status', 'refused', 'reason', 'the book does not match its allocation');
    end if;
    return jsonb_build_object('status', 'existing', 'workbookId', w_existing.id, 'printedRevision', w_existing.printed_revision);
  end if;

  if workbook_ops.lock_v2_allocation(w_alloc.id) is not null then
    return jsonb_build_object('status', 'refused', 'reason', 'the workbook reservation was retired');
  end if;

  if jsonb_typeof(p_payload->'pages') is distinct from 'array'
    or jsonb_typeof(p_payload->'questions') is distinct from 'array'
    or jsonb_typeof(p_payload->'itemAnswers') is distinct from 'array'
    or jsonb_typeof(p_payload->'sheets') is distinct from 'array'
    or jsonb_typeof(p_payload->'timeLogs') is distinct from 'array' then
    return jsonb_build_object('status', 'refused', 'reason', 'the book payload is incomplete');
  end if;
  v_pages := jsonb_array_length(p_payload->'pages');
  v_questions := jsonb_array_length(p_payload->'questions');
  v_answers := jsonb_array_length(p_payload->'itemAnswers');
  v_sheets := jsonb_array_length(p_payload->'sheets');
  v_time_logs := jsonb_array_length(p_payload->'timeLogs');
  if v_pages < 2 or mod(v_pages, 2) <> 0 or v_sheets <> v_pages / 2
    or v_questions < 1 or v_answers <> v_questions or v_time_logs < 1 then
    return jsonb_build_object('status', 'refused', 'reason', 'the book payload is incomplete');
  end if;
  if w_alloc.allocation ? 'maxItems' or w_alloc.allocation ? 'itemCount' then
    if coalesce(w_alloc.allocation->>'maxItems','') !~ '^[1-9][0-9]{0,3}$'
      or coalesce(w_alloc.allocation->>'itemCount','') !~ '^[1-9][0-9]{0,3}$' then
      return jsonb_build_object('status','refused','reason','the allocation has an invalid item limit or count');
    end if;
    if v_questions <> (w_alloc.allocation->>'itemCount')::integer
      or v_questions > least((w_alloc.allocation->>'maxItems')::integer, 4000) then
      return jsonb_build_object('status','refused','reason','the item count does not match the allocation or exceeds its limit');
    end if;
  end if;
  if jsonb_typeof(w_alloc.allocation->'qrTokens') is distinct from 'array'
    or jsonb_array_length(w_alloc.allocation->'qrTokens') <> v_pages then
    return jsonb_build_object('status', 'refused', 'reason', 'the book does not match its allocation');
  end if;

  -- The allocation determines the protocol, even when the caller is an older deployment.
  if w_alloc.allocation ?| array['historyVersion', 'inputDigest']
    and (w_alloc.allocation->>'historyVersion')
      is distinct from public.workbook_v2_history_version(w_child, w_parent) then
    return jsonb_build_object('status', 'refused', 'reason', 'the issued workbook history changed');
  end if;

  -- One level: a numbered level from 1 to 30 as its number with its name, or Calc 1 or Calc 2 as its name with no number.
  -- A payload that names no level (before level names) has its one number, which is its name.
  if jsonb_typeof(w->'levels') is distinct from 'array'
    or exists (select 1 from jsonb_array_elements(w->'levels') e where jsonb_typeof(e) <> 'number' or (e #>> '{}') !~ '^[1-9][0-9]?$') then
    return jsonb_build_object('status', 'refused', 'reason', 'the book payload is incomplete');
  end if;
  w_levels := array(select (e #>> '{}')::smallint from jsonb_array_elements(w->'levels') e);
  w_level_name := coalesce(w->>'levelName', case when cardinality(w_levels) = 1 then w_levels[1]::text end);
  if public.bank_level_place(w_level_name) is null
    or w_levels is distinct from (case when w_level_name ~ '^[1-9][0-9]?$' then array[w_level_name::smallint] else '{}'::smallint[] end) then
    return jsonb_build_object('status', 'refused', 'reason', 'a v2 book needs one level');
  end if;

  w_folder := w_parent::text || '/' || w_id::text || '/';
  if exists (
    select 1 from (
      select w->>'pdfPath' as path union all select w->>'inputPath'
      union all select page->'image'->>'path' from jsonb_array_elements(p_payload->'pages') page
    ) f where f.path is null or left(f.path, length(w_folder)) <> w_folder or position('/' in substr(f.path, length(w_folder) + 1)) > 0
  ) then
    return jsonb_build_object('status', 'refused', 'reason', 'a file is not in the workbook''s folder');
  end if;

  begin
    insert into public.workbooks (id, parent_id, child_id, number, levels, level_name, pdf_path, printed_revision, pdf_sha256, print_manifest, generator,
      bank_snapshot_id, bank_snapshot_hash, engine_version, renderer_version, font_hashes, input_hash, input_path, pages_per_day)
    values (w_id, w_parent, w_child, w_number, w_levels, w_level_name, w->>'pdfPath',
      w->>'printedRevision', w->>'pdfSha256', w->'printManifest', 'v2', w->>'bankSnapshotId', w->>'bankSnapshotHash', w->>'engineVersion',
      w->>'rendererVersion', w->'fontHashes', w->>'inputHash', w->>'inputPath', (w->>'pagesPerDay')::smallint);

    insert into public.workbook_pages (workbook_id, parent_id, page_number, day_label, page_type, image_path, image_width, image_height, qr_token, print_contract)
    select w_id, w_parent, p.number, p."dayLabel", p.type, p.image->>'path', (p.image->>'width')::int, (p.image->>'height')::int, p."qrToken", p."printContract"
    from jsonb_to_recordset(p_payload->'pages') as p(number int, "dayLabel" text, type text, image jsonb, "qrToken" text, "printContract" jsonb);

    insert into public.workbook_questions (page_id, workbook_id, parent_id, question_number, question_key, schema_version, package, box_x, box_y, box_width, box_height, regions, teaching)
    select pg.id, w_id, w_parent, q.number, q.package->>'id', (p_payload->>'schemaVersion')::smallint, q.package,
      (q.box->>'x')::int, (q.box->>'y')::int, (q.box->>'width')::int, (q.box->>'height')::int, q.regions, null
    from jsonb_to_recordset(p_payload->'questions') as q("pageNumber" int, number int, package jsonb, box jsonb, regions jsonb)
    join public.workbook_pages pg on pg.workbook_id = w_id and pg.page_number = q."pageNumber";

    insert into public.workbook_item_answers (workbook_id, parent_id, child_id, printed_revision, page_id, page_number, item_id, question_number,
      snapshot_id, sheet_id, row_id, attempt, question_id, phrasing_id, scenario_id, engine_version, shape, shape_version, params, prompt,
      answer_kind, answer_value, accepted_forms, unit, parts, worked_steps, difficulty, item_hash)
    select w_id, w_parent, w_child, w->>'printedRevision', pg.id, a."pageNumber", a."itemId", a."questionNumber", a."snapshotId", a."sheetId",
      a."rowId", a.attempt, a."questionId", a."phrasingId", a."scenarioId", a."engineVersion", a.shape, a."shapeVersion", a.params, a.prompt,
      a."answerKind", a."answerValue", a."acceptedForms", a.unit, a.parts, a."workedSteps", a.difficulty, a."itemHash"
    from jsonb_to_recordset(p_payload->'itemAnswers') as a("pageNumber" int, "itemId" text, "questionNumber" int, "snapshotId" text, "sheetId" text,
      "rowId" text, attempt int, "questionId" text, "phrasingId" text, "scenarioId" text, "engineVersion" text, shape text, "shapeVersion" int,
      params jsonb, prompt text, "answerKind" text, "answerValue" text, "acceptedForms" jsonb, unit text, parts jsonb, "workedSteps" jsonb,
      difficulty bigint, "itemHash" text)
    join public.workbook_pages pg on pg.workbook_id = w_id and pg.page_number = a."pageNumber";

    insert into public.workbook_sheets (workbook_id, parent_id, child_id, sheet_id, attempt, day, front_page_number, back_page_number, snapshot_id, starts_day, queue_reason)
    select w_id, w_parent, w_child, s."sheetId", s.attempt, s.day, s."frontPageNumber", s."backPageNumber", s."snapshotId", s."startsDay",
      coalesce(s.reason, case when s.attempt = 1 then 'new' else null end)
    from jsonb_to_recordset(p_payload->'sheets') as s("sheetId" text, attempt int, day int, "frontPageNumber" int, "backPageNumber" int, "snapshotId" text, "startsDay" boolean, reason text);

    insert into public.workbook_time_logs (workbook_id, parent_id, child_id, day, first_sheet_id, page_id)
    select w_id, w_parent, w_child, t.day, t."firstSheetId", pg.id
    from jsonb_to_recordset(p_payload->'timeLogs') as t(day int, "firstSheetId" text, "pageNumber" int)
    join public.workbook_pages pg on pg.workbook_id = w_id and pg.page_number = t."pageNumber";

    -- Every row of the payload must land and match its counterpart across pages, questions, answers, sheets and time logs.
    if (select count(*) from public.workbook_pages where workbook_id = w_id) <> v_pages
      or (select count(*) from public.workbook_questions where workbook_id = w_id) <> v_questions
      or (select count(*) from public.workbook_item_answers where workbook_id = w_id) <> v_answers
      or (select count(*) from public.workbook_sheets where workbook_id = w_id) <> v_sheets
      or (select count(*) from public.workbook_time_logs where workbook_id = w_id) <> v_time_logs then
      raise exception 'a row names a page that the book does not have' using errcode = '23514';
    end if;

    -- Stored page numbers must form 1..v_pages and keep the exact QR token allocated to each page position.
    if (select min(page_number) from public.workbook_pages where workbook_id = w_id) <> 1
      or (select max(page_number) from public.workbook_pages where workbook_id = w_id) <> v_pages then
      raise exception 'the page numbers do not run from 1 through the page count' using errcode = '23514';
    end if;
    if exists (
      select 1 from public.workbook_pages pg
      where pg.workbook_id = w_id
        and pg.qr_token is distinct from (w_alloc.allocation->'qrTokens'->>(pg.page_number - 1))
    ) then
      raise exception 'a page QR token does not match the allocation' using errcode = '23514';
    end if;

    if exists (
      select 1 from public.workbook_item_answers a
      where a.workbook_id = w_id
        and not exists (select 1 from public.workbook_questions q where q.page_id = a.page_id and q.question_number = a.question_number)
    ) then
      raise exception 'an item answer does not match a question' using errcode = '23514';
    end if;

    -- Every sheet must occupy one disjoint (odd, even) page pair across 1..v_pages, covering every page exactly once.
    if exists (
      select 1 from public.workbook_sheets s
      where s.workbook_id = w_id
        and (s.front_page_number < 1 or s.back_page_number > v_pages or mod(s.front_page_number, 2) <> 1)
    ) then
      raise exception 'the sheets do not partition pages 1 through the page count' using errcode = '23514';
    end if;

    -- Every sheet day's first sheet (lowest front_page_number) must be the only starts_day sheet of its day and match its time log.
    select count(distinct day) into v_days from public.workbook_sheets where workbook_id = w_id;
    if (select count(*) from public.workbook_sheets where workbook_id = w_id and starts_day) <> v_days
      or v_time_logs <> v_days
      or exists (
        select 1 from (
          select distinct on (s.day) s.day, s.sheet_id, s.front_page_number, s.starts_day
          from public.workbook_sheets s
          where s.workbook_id = w_id
          order by s.day, s.front_page_number
        ) first_of_day
        where not first_of_day.starts_day
          or not exists (
            select 1 from public.workbook_time_logs t
            join public.workbook_pages pg on pg.id = t.page_id
            where t.workbook_id = w_id and t.day = first_of_day.day
              and t.first_sheet_id = first_of_day.sheet_id and pg.page_number = first_of_day.front_page_number
          )
      ) then
      raise exception 'the time logs do not match the first sheet of each day' using errcode = '23514';
    end if;
  exception
    when unique_violation then
      get stacked diagnostics c = constraint_name;
      if c = 'workbooks_input_hash_key' then
        select id, child_id, number, input_path, printed_revision into w_existing
          from public.workbooks where input_hash = w->>'inputHash';
        if found and w_existing.id = w_id and w_existing.child_id = w_child
          and w_existing.number = w_number and w_existing.input_path = w->>'inputPath' then
          return jsonb_build_object('status', 'existing', 'workbookId', w_existing.id, 'printedRevision', w_existing.printed_revision);
        end if;
        return jsonb_build_object('status', 'refused', 'reason', 'the book does not match its allocation');
      end if;
      return jsonb_build_object('status', 'refused', 'reason', format('a value is already used (%s)', c));
    when check_violation or not_null_violation or foreign_key_violation or invalid_text_representation then
      get stacked diagnostics c = constraint_name;
      return jsonb_build_object('status', 'refused', 'reason', format('the book does not pass the database check %s', coalesce(nullif(c, ''), sqlerrm)));
  end;
  return jsonb_build_object('status', 'published', 'workbookId', w_id, 'printedRevision', w->>'printedRevision');
end $$;

revoke all on function public.publish_v2_workbook(jsonb) from public, anon, authenticated;
grant execute on function public.publish_v2_workbook(jsonb) to service_role;
