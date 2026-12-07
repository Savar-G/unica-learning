-- UNI-247. Reserve both volumes of a split paced book in one transaction.
-- The job publishes each volume later from its own reservation, so another request
-- cannot take the second key or the second volume's sheet attempts in between.
-- allocate_v2_workbook stays unchanged for one book and for stale-history replacements.
begin;

create function public.allocate_v2_workbook_pair(p_first jsonb, p_second jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  w_child uuid;
  w_parent uuid;
  w_first jsonb;
  w_second jsonb;
  w_reason text;
begin
  if jsonb_typeof(p_first) is distinct from 'object' or jsonb_typeof(p_second) is distinct from 'object' then
    return jsonb_build_object('status', 'refused', 'reason', 'each volume needs an allocation');
  end if;
  if p_first->>'childId' is null or p_first->>'childId' is distinct from p_second->>'childId' then
    return jsonb_build_object('status', 'refused', 'reason', 'both volumes must be for the same child');
  end if;
  if p_first->>'requestKey' is not distinct from p_second->>'requestKey'
    or p_first->>'workbookId' is not distinct from p_second->>'workbookId'
    or p_first->>'inputHash' is not distinct from p_second->>'inputHash' then
    return jsonb_build_object('status', 'refused', 'reason', 'the two volumes need different request keys, workbooks and inputs');
  end if;
  begin
    w_child := (p_first->>'childId')::uuid;
  exception when invalid_text_representation then
    return jsonb_build_object('status', 'refused', 'reason', 'the child is not known');
  end;

  -- Take the allocator's locks in its order once, before either volume. Its own
  -- calls below take the same locks again in this transaction and do not wait.
  select parent_id into w_parent from public.children where id = w_child;
  if not found then return jsonb_build_object('status', 'refused', 'reason', 'the child is not known'); end if;
  perform 1 from public.parents where id = w_parent for share;
  select parent_id into w_parent from public.children where id = w_child for no key update;
  if not found then return jsonb_build_object('status', 'refused', 'reason', 'the child is not known'); end if;

  begin
    -- A first volume with a reservation belongs to an earlier call. Give that
    -- reservation back alone; the job checks it and resumes the second volume itself.
    if exists (select 1 from public.workbook_v2_allocations
        where request_key = p_first->>'requestKey' or input_hash = p_first->>'inputHash') then
      w_first := public.allocate_v2_workbook(p_first);
      if w_first->>'status' = 'existing' then return jsonb_build_object('status', 'existing', 'first', w_first); end if;
      if w_first->>'status' = 'refused' then return w_first; end if;
      raise exception 'v2_pair_refused' using detail = 'the first volume is reserved already';
    end if;

    w_first := public.allocate_v2_workbook(p_first);
    if w_first->>'status' is distinct from 'allocated' then
      raise exception 'v2_pair_refused' using detail = coalesce(w_first->>'reason', 'the first volume is reserved already');
    end if;
    -- The second volume sees the first reservation: an overlap between the two is refused here too.
    w_second := public.allocate_v2_workbook(p_second);
    if w_second->>'status' is distinct from 'allocated' then
      raise exception 'v2_pair_refused' using detail = case when w_second->>'status' = 'refused'
        then w_second->>'reason' else 'the second request key was used for another book' end;
    end if;
  exception when raise_exception then
    -- Leaving this block undoes the first reservation as well.
    if sqlerrm is distinct from 'v2_pair_refused' then raise; end if;
    get stacked diagnostics w_reason = pg_exception_detail;
    return jsonb_build_object('status', 'refused', 'reason', w_reason);
  end;
  return jsonb_build_object('status', 'allocated', 'first', w_first, 'second', w_second);
end $$;

revoke all on function public.allocate_v2_workbook_pair(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.allocate_v2_workbook_pair(jsonb, jsonb) to service_role;

commit;
