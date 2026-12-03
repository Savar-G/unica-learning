-- UNI-260: the team notice of a next v2 book that was planned from a book with less than half of its pages scanned. The
-- book job (src/lib/workbook-v2-publish/make-book.ts) writes it once per v2 book as a workbook_audit entry, action
-- 'v2-scan-coverage', which the book's admin page shows before the team approves the draft. The service role may only
-- read workbook_audit, so this service function writes it. A second call for the same book writes nothing ('existing').
-- The entry holds the position's notices (sheet ids, attempts, book numbers and page counts): no name, email or child work.
-- The family write fence of workbook_audit applies. The entry cascades with the parent and the child (family and child
-- deletion remove it); a deleted workbook row sets its workbook_id to null, as for every other audit entry.
create index workbook_audit_workbook_action_idx on public.workbook_audit (workbook_id, action) where workbook_id is not null;

create function public.note_v2_scan_coverage(p_workbook uuid, p_notices text[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare w public.workbooks;
begin
  if p_workbook is null or p_notices is null or cardinality(p_notices) not between 1 and 200
    or exists(select 1 from unnest(p_notices) n where n is null or char_length(n) not between 1 and 300) then
    return jsonb_build_object('status','refused','reason','invalid-request');
  end if;
  select * into w from public.workbooks where id = p_workbook;
  if not found or w.generator is distinct from 'v2' then return jsonb_build_object('status','refused','reason','not-v2-book'); end if;
  perform public.assert_family_writable(w.parent_id);
  if exists(select 1 from public.child_deletions where child_id = w.child_id) then
    return jsonb_build_object('status','refused','reason','child-unavailable');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('v2-scan-coverage:' || w.id::text, 0));
  if exists(select 1 from public.workbook_audit where workbook_id = w.id and action = 'v2-scan-coverage') then
    return jsonb_build_object('status','existing');
  end if;
  insert into public.workbook_audit(parent_id, child_id, workbook_id, action, detail)
    values (w.parent_id, w.child_id, w.id, 'v2-scan-coverage', jsonb_build_object('notices', to_jsonb(p_notices)));
  return jsonb_build_object('status','noted');
end $$;

revoke all on function public.note_v2_scan_coverage(uuid, text[]) from public, anon, authenticated;
grant execute on function public.note_v2_scan_coverage(uuid, text[]) to service_role;
