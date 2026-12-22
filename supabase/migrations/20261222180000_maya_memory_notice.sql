-- Let Maya's memory follow the notice of 2026-12-22, which covers live voice calls.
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
  version_check text := $sql$if p_notice is distinct from '2026-12-20' or p_version is null then return null; end if;$sql$;
  new_version_check text := $sql$if p_notice is null or p_notice not in ('2026-12-20','2026-12-22') or p_version is null then return null; end if;$sql$;
  renewal text := $sql$if settings.notice is distinct from p_notice then$sql$;
  new_renewal text := $sql$if settings.notice > p_notice then return null; end if;
  if settings.notice is distinct from p_notice then$sql$;
  overwrite text := $sql$where saved.notice is distinct from excluded.notice;$sql$;
  new_overwrite text := $sql$where saved.notice is null or saved.notice < excluded.notice;$sql$;
  part text;
begin
  if strpos(definition, new_version_check) > 0 then
    return;
  end if;
  foreach part in array array[version_check, renewal, overwrite] loop
    if (length(definition) - length(replace(definition, part, ''))) <> length(part) then
      raise exception 'Expected one "%" in read_maya_memory', part;
    end if;
  end loop;
  execute replace(replace(replace(definition, version_check, new_version_check), renewal, new_renewal), overwrite, new_overwrite);
end
$migration$;

commit;
