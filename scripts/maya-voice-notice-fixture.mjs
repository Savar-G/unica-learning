export const VOICE_NOTICE = `-- Let Maya's memory follow the notice of 2026-12-22, which covers live voice calls.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- compat: a deployment that still sends 2026-12-20 keeps working until it is replaced.
-- Once a child's memory follows a newer agreement, an older one can no longer read or reset it,
-- even when both ask at the same moment.
-- The signature, permissions, lock order and result stay the same.
do $migration$
declare
  definition text := pg_get_functiondef('public.read_maya_memory(uuid,uuid,text,text,jsonb)'::regprocedure);
  edits constant text[] := array[
    $sql$if p_notice is distinct from '2026-12-20' or p_version is null then return null; end if;$sql$,
    $sql$if p_notice is null or p_notice not in ('2026-12-20','2026-12-22') or p_version is null then return null; end if;$sql$,
    $sql$if settings.notice is distinct from p_notice then$sql$,
    $sql$if settings.notice > p_notice then return null; end if;
  if settings.notice is distinct from p_notice then$sql$,
    $sql$where saved.notice is distinct from excluded.notice;$sql$,
    $sql$where saved.notice is null or saved.notice < excluded.notice;$sql$
  ];
  changed boolean := false;
begin
  for i in 1 .. array_length(edits, 1) by 2 loop
    continue when strpos(definition, edits[i + 1]) > 0;
    if (length(definition) - length(replace(definition, edits[i], ''))) <> length(edits[i]) then
      raise exception 'Expected one "%" in read_maya_memory', edits[i];
    end if;
    definition := replace(definition, edits[i], edits[i + 1]);
    changed := true;
  end loop;
  if changed then execute definition; end if;
end
$migration$;

commit;
`;
