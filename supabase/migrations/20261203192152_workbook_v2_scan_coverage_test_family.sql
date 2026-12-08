-- UNI-260: note_v2_scan_coverage also refuses a workbook whose family is not in public.test_accounts ('not-test-family').
-- publish_v2_workbook already issues v2 books only to test families; this keeps the notice to the same families even if a
-- family leaves test_accounts later. Same signature, grants and limits as 20261203191841_workbook_v2_scan_coverage_notice.
create or replace function public.note_v2_scan_coverage(p_workbook uuid, p_notices text[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  w public.workbooks;
  v_detail jsonb;
begin
  if p_workbook is null or p_notices is null or cardinality(p_notices) not between 1 and 50
    or exists(select 1 from unnest(p_notices) n where n is null or octet_length(n) not between 1 and 240) then
    return jsonb_build_object('status','refused','reason','invalid-request');
  end if;
  v_detail := jsonb_build_object('notices', to_jsonb(p_notices));
  if pg_column_size(v_detail) >= 16000 then return jsonb_build_object('status','refused','reason','invalid-request'); end if;
  select * into w from public.workbooks where id = p_workbook;
  if not found or w.generator is distinct from 'v2' then return jsonb_build_object('status','refused','reason','not-v2-book'); end if;
  if not exists(select 1 from public.test_accounts where parent_id = w.parent_id) then
    return jsonb_build_object('status','refused','reason','not-test-family');
  end if;
  perform public.assert_family_writable(w.parent_id);
  if exists(select 1 from public.child_deletions where child_id = w.child_id) then
    return jsonb_build_object('status','refused','reason','child-unavailable');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('next-book-scan-coverage:' || w.id::text, 0));
  if exists(select 1 from public.workbook_audit where workbook_id = w.id and action = 'next-book-scan-coverage') then
    return jsonb_build_object('status','existing');
  end if;
  insert into public.workbook_audit(parent_id, child_id, workbook_id, action, detail)
    values (w.parent_id, w.child_id, w.id, 'next-book-scan-coverage', v_detail);
  return jsonb_build_object('status','noted');
end $$;

revoke all on function public.note_v2_scan_coverage(uuid, text[]) from public, anon, authenticated;
grant execute on function public.note_v2_scan_coverage(uuid, text[]) to service_role;
