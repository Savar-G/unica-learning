-- Keep the draft's optional content-rules marker in the expected snapshot header.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- compat: unmarked levels keep the same header. This preserves the function's signature,
-- result, permissions, lock order and comparison of approved content.
do $migration$
declare
  definition text := pg_get_functiondef('public.bank_freeze_level_v2(jsonb)'::regprocedure);
  header text := $header$then jsonb_build_object('groups', v_level.config->'ladder'->'groups') else '{}'::jsonb end)$header$;
  marked_header text := $header$then jsonb_build_object('groups', v_level.config->'ladder'->'groups') else '{}'::jsonb end
        || case when jsonb_typeof(v_level.config->'draft'->'contentRules') = 'string'
          then jsonb_build_object('contentRules', v_level.config->'draft'->'contentRules') else '{}'::jsonb end)$header$;
  header_at integer := strpos(definition, header);
begin
  if strpos(definition, marked_header) > 0 then
    return;
  end if;
  if header_at = 0 or strpos(substr(definition, header_at + length(header)), header) > 0 then
    raise exception 'Expected one level header in bank_freeze_level_v2';
  end if;
  execute replace(definition, header, marked_header);
end
$migration$;

commit;
