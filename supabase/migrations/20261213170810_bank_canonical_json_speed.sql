-- UNI-405: the snapshot write of a full 200-sheet freeze (bank_freeze_level) ran past the 8 s statement timeout that
-- PostgREST applies to service-role requests (the authenticator role). Almost all of its time was the hash check:
-- bank_canonical_json, a recursive SQL function, ran once for every JSON value in every item, and ordered each object's
-- keys by bank_json_key_index and bank_json_utf16_sort_key, which are SQL functions with their own search_path and so
-- are never inlined: two to three more function calls per key. A function-level statement_timeout cannot help, because
-- the request's statement is already timed when the function starts.
--
-- This replaces only the body of bank_canonical_json (20261127231335_bank_freeze_integrity) and adds one helper. Its
-- name, argument, result, volatility, parallel safety, search_path and grants stay as they are, and so does its text for
-- every value: it is still canonicalJson of src/lib/workbook-v2/hash.ts, so no stored or future hash changes.
-- bank_freeze_level and every other caller are unchanged: the same locks, refusals, checks, single transaction and grants.
--   * bank_canonical_json_walk(value, depth), PL/pgSQL: compiled once, so its queries are planned once per session.
--     A string, number, boolean or null is written in place; only an object or array calls the walk again.
--   * Key order in place: array-index keys (0 to 2^32 - 2) first, as numbers (bank_json_key_index), then the other
--     keys by UTF-16 code unit, as the bytes of bank_json_utf16_sort_key: the key's convert_to(key, 'UTF8') bytes with
--     each EE byte made F5 and each EF byte made F6, compared in the "C" collation. A key whose bytes hold neither EE nor
--     EF has its own bytes as that sort key, so it is ordered by them directly; any other key still calls the helper.
--     Both are bytea, so the order needs no collation, and the test is on bytes, not on length(): in a SQL_ASCII
--     database (initdb --no-locale, as the native test fixture is) length() counts bytes and would call every key ASCII.
--   * Below 16 levels of nesting the walk calls itself. A deeper value is written without recursion: one recursive CTE
--     lists every value with its parent, and each level is joined from the level below it, deepest first. So the walk
--     never nests more than 16 calls deep, and how deep a value nests is not limited by the stack.
-- compat: callers on origin/main call bank_canonical_json(jsonb) by name and get the same text, faster. Additive: no
-- table, column or row changes, and replaying this file gives the same functions.
-- Measured on PGlite (PostgreSQL 17) by supabase/tests/bank_freeze_level_timing.mjs: the synthetic 200-sheet freeze
-- took about 2.9 s before and 0.3 s after (canonical text alone: 2.6 s and 0.27 s).

set local lock_timeout = '5s';
set local statement_timeout = '30s';

create or replace function public.bank_canonical_json_walk(p_value jsonb, p_depth integer)
returns text language plpgsql immutable parallel safe set search_path = '' as $$
declare
  v_out text;
  v_path text[];
  v_parent text[];
  v_level_of integer[];
  v_key text[];
  v_ord bigint[];
  v_kind text[];
  v_leaf text[];
  v_max integer;
  v_done_path text[] := '{}';
  v_done text[] := '{}';
  v_level integer;
begin
  if jsonb_typeof(p_value) is distinct from 'object' and jsonb_typeof(p_value) is distinct from 'array' then
    return case jsonb_typeof(p_value) when 'number' then trim_scale(p_value::text::numeric)::text else p_value::text end;
  end if;

  if p_depth < 16 then
    if jsonb_typeof(p_value) = 'object' then
      select '{' || coalesce(string_agg(to_jsonb(e.key)::text || ':' || case jsonb_typeof(e.value)
          when 'object' then public.bank_canonical_json_walk(e.value, p_depth + 1)
          when 'array' then public.bank_canonical_json_walk(e.value, p_depth + 1)
          when 'number' then trim_scale(e.value::text::numeric)::text
          else e.value::text end, ','
        order by
          case when e.key ~ '^(0|[1-9][0-9]{0,9})$' then case when e.key::bigint <= 4294967294 then e.key::bigint end end nulls last,
          case when position(decode('ee', 'hex') in convert_to(e.key, 'UTF8')) = 0 and position(decode('ef', 'hex') in convert_to(e.key, 'UTF8')) = 0
            then convert_to(e.key, 'UTF8')
            else decode(replace(public.bank_json_utf16_sort_key(e.key), ' ', ''), 'hex') end), '') || '}'
      into v_out
      from jsonb_each(p_value) e;
    else
      select '[' || coalesce(string_agg(case jsonb_typeof(a.value)
          when 'object' then public.bank_canonical_json_walk(a.value, p_depth + 1)
          when 'array' then public.bank_canonical_json_walk(a.value, p_depth + 1)
          when 'number' then trim_scale(a.value::text::numeric)::text
          else a.value::text end, ',' order by a.ord), '') || ']'
      into v_out
      from jsonb_array_elements(p_value) with ordinality a(value, ord);
    end if;
    return v_out;
  end if;

  -- Deep: every value under this one, with its path, its parent's path, its level, its key or place, and its own text
  -- when it is not an object or array.
  with recursive n(path, parent, depth, key, ord, value) as (
    select ''::text, null::text, 0, null::text, 0::bigint, p_value
    union all
    select n.path || '/' || c.ord, n.path, n.depth + 1, c.key, c.ord, c.value
    from n cross join lateral (
      select e.key, e.ord, e.value
      from jsonb_each(case when jsonb_typeof(n.value) = 'object' then n.value else '{}'::jsonb end) with ordinality e(key, value, ord)
      union all
      select null, a.ord, a.value
      from jsonb_array_elements(case when jsonb_typeof(n.value) = 'array' then n.value else '[]'::jsonb end) with ordinality a(value, ord)
    ) c
  )
  select array_agg(n.path), array_agg(n.parent), array_agg(n.depth), array_agg(n.key), array_agg(n.ord), array_agg(jsonb_typeof(n.value)),
    array_agg(case jsonb_typeof(n.value) when 'object' then null when 'array' then null
      when 'number' then trim_scale(n.value::text::numeric)::text else n.value::text end),
    max(n.depth)
  into v_path, v_parent, v_level_of, v_key, v_ord, v_kind, v_leaf, v_max
  from n;

  -- Deepest level first: each object or array of a level is joined from its children, whose text is their own or the
  -- text the level below gave them. An object's children always have a key; an array's never do.
  for v_level in reverse v_max .. 0 loop
    select coalesce(array_agg(p.path), '{}'),
      coalesce(array_agg(case p.kind when 'object' then '{' || coalesce(g.obj, '') || '}' else '[' || coalesce(g.arr, '') || ']' end), '{}')
    into v_done_path, v_done
    from (select u.path, u.kind from unnest(v_path, v_level_of, v_kind) u(path, depth, kind) where u.depth = v_level and u.kind in ('object', 'array')) p
    left join (
      select c.parent,
        string_agg(to_jsonb(c.key)::text || ':' || c.canon, ','
          order by case when c.key ~ '^(0|[1-9][0-9]{0,9})$' then case when c.key::bigint <= 4294967294 then c.key::bigint end end nulls last,
            case when position(decode('ee', 'hex') in convert_to(c.key, 'UTF8')) = 0 and position(decode('ef', 'hex') in convert_to(c.key, 'UTF8')) = 0
              then convert_to(c.key, 'UTF8')
              else decode(replace(public.bank_json_utf16_sort_key(c.key), ' ', ''), 'hex') end) filter (where c.key is not null) as obj,
        string_agg(c.canon, ',' order by c.ord) filter (where c.key is null) as arr
      from (
        select u.parent, u.key, u.ord, coalesce(u.leaf, d.canon) as canon
        from unnest(v_path, v_parent, v_level_of, v_key, v_ord, v_leaf) u(path, parent, depth, key, ord, leaf)
        left join unnest(v_done_path, v_done) d(path, canon) on d.path = u.path
        where u.depth = v_level + 1
      ) c
      group by c.parent
    ) g on g.parent = p.path;
  end loop;
  return v_done[1];
end $$;
revoke all on function public.bank_canonical_json_walk(jsonb, integer) from public, anon, authenticated;
grant execute on function public.bank_canonical_json_walk(jsonb, integer) to service_role;

create or replace function public.bank_canonical_json(p_value jsonb)
returns text language plpgsql immutable parallel safe set search_path = '' as $$
begin
  return public.bank_canonical_json_walk(p_value, 0);
end $$;
revoke all on function public.bank_canonical_json(jsonb) from public, anon, authenticated;
grant execute on function public.bank_canonical_json(jsonb) to service_role;

