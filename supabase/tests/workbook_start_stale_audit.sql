-- Read-only audit for UNI-364 (migration 20261205230338_workbook_start_once), to run before applying it.
-- Lists every open start (a start sheet on a level the child has not passed) whose sheet is missing from its level's
-- current snapshot (the newest one), or whose level has no snapshot at all. Such a legacy start blocks no freeze after
-- the migration (the guard refuses only a freeze that drops a sheet the current snapshot holds), but Workbook 1 cannot
-- be positioned from it, so each row needs a decision before v2 books are made for that child. No row: nothing to do.
-- It writes nothing and returns ids only.
select b.child_id, b.parent_id, b.level_id, b.start_sheet_id, b.level_test_state, cur.version as current_version,
  case when cur.id is null then 'no snapshot' else 'sheet missing' end as problem
from public.child_bank_state b
left join lateral (
  select s.id, s.version from public.bank_snapshots s where s.level_id = b.level_id order by s.version desc limit 1
) cur on true
where b.start_sheet_id is not null and b.level_test_state <> 'passed'
  and (cur.id is null or not exists (
    select 1 from public.bank_snapshot_items i where i.snapshot_id = cur.id and i.kind = 'sheet' and i.key = b.start_sheet_id
  ))
order by b.level_id, b.child_id;
