-- Template for a manual sheet edit. Prefer public.bank_write_level. Replace the sample IDs, revision and content, and run one
-- statement at a time. Lock the level first and leave sheet_id out of SET, or a comment in another session can deadlock (40P01).
begin;
select id from public.bank_levels where id = 'sample-level' for update;

update public.bank_sheets
set content = jsonb_set(content, '{front,instruction}', '"Add the numbers."'),
    revision = revision + 1,
    updated_at = clock_timestamp()
where level_id = 'sample-level' and sheet_id = 'sample-sheet' and revision = 1
returning sheet_id, revision;
-- Commit only if that returned your sheet with the new revision. If it returned no row, nothing changed: roll back and reload.
commit;
