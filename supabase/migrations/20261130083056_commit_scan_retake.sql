-- An accepted retake may store its candidate before the page's unique slot is freed.
alter table public.scan_photos add column retake_of uuid;

create function public.stage_scan_retake(p_parent uuid, p_id uuid, p_old uuid)
returns boolean language plpgsql security invoker set search_path to '' as $$
begin
  perform public.assert_family_writable(p_parent);
  perform pg_advisory_xact_lock(hashtextextended('scan:' || p_parent::text, 0));
  update public.scan_photos s set retake_of = p_old
  where s.id = p_id and s.parent_id = p_parent and s.page_id is null and s.state = 'processing'
    and s.lease_until > now() and s.expires_at > now()
    and exists (
      select 1 from public.scan_photos
      where id = p_old and parent_id = p_parent and state = 'saved' and page_id is not null
    );
  return found;
end
$$;

revoke all on function public.stage_scan_retake(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.stage_scan_retake(uuid,uuid,uuid) to service_role;

create or replace function public.fence_scan_object() returns trigger
language plpgsql security definer set search_path = '' as $$
declare file text; part text[];
begin
  if tg_op = 'UPDATE' and old.bucket_id = 'scan-photos' then raise exception 'scan_objects_immutable'; end if;
  if new.bucket_id = 'scan-photos' then
    perform public.assert_family_writable(split_part(new.name, '/', 1)::uuid);
    file := split_part(new.name, '/', 3);
    if file = 'photo.jpg' then
      perform 1 from public.scan_photos where parent_id = split_part(new.name, '/', 1)::uuid
        and id = split_part(new.name, '/', 2)::uuid and new.name = parent_id::text || '/' || id::text || '/photo.jpg'
        and state = 'processing' and (page_id is not null or retake_of is not null) and lease_until > now() and expires_at > now() for share;
      if not found then raise exception 'scan_revision_unavailable'; end if;
    else
      part := regexp_match(file, '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-(straight|crop-[0-9]{1,3})\.jpg$');
      if part is null then raise exception 'scan_revision_unavailable'; end if;
      perform 1 from public.scan_photos where parent_id = split_part(new.name, '/', 1)::uuid
        and id = split_part(new.name, '/', 2)::uuid and new.name = parent_id::text || '/' || id::text || '/' || file
        and public.scan_photo_is_active(state, created_at, expires_at) for share;
      if not found then raise exception 'scan_revision_unavailable'; end if;
      perform 1 from public.scan_calibrations where photo_id = split_part(new.name, '/', 2)::uuid
        and lease_token = part[1]::uuid and state = 'running' and lease_until > now() for share;
      if not found then raise exception 'scan_revision_unavailable'; end if;
    end if;
  end if;
  return new;
end $$;

-- The replacement object and its placement are checked before this service-only call.
-- Keep the old photo if the reservation, workbook, page, or expected old photo changed.
create function public.commit_scan_retake(
  p_parent uuid, p_id uuid, p_old uuid, p_page uuid, p_kind text,
  p_token text, p_width integer, p_height integer, p_bytes bigint
) returns text language plpgsql security invoker set search_path to '' as $$
declare
  bound text;
  outcome text;
begin
  perform public.assert_family_writable(p_parent);
  perform pg_advisory_xact_lock(hashtextextended('scan:' || p_parent::text, 0));
  if not exists (
    select 1 from public.scan_photos
    where id = p_id and parent_id = p_parent and retake_of = p_old and state = 'processing' and page_id is null
  ) then return 'refused'; end if;
  if not exists (
    select 1 from public.scan_photos s
    join public.workbook_pages p on p.id = s.page_id and p.parent_id = p_parent
    join public.workbooks w on w.id = p.workbook_id and w.parent_id = p_parent
    where s.id = p_old and s.parent_id = p_parent and s.page_id = p_page
      and p.qr_token = p_token and w.status = 'shipped' and s.state = 'saved'
      and s.printed_revision is not distinct from coalesce(w.printed_revision, coalesce(w.printed_at, w.approved_at)::text)
  ) then return 'duplicate'; end if;

  if p_kind = 'unfinished' then
    return public.replace_unfinished_scan_photo(p_parent, p_id, p_token, p_width, p_height, p_bytes);
  end if;

  if p_kind is null or p_kind not in ('ready', 'refused') or not exists (
    select 1 from public.scan_calibrations
    where parent_id = p_parent and photo_id = p_old and state = p_kind
  ) then return 'duplicate'; end if;

  -- The exception block rolls back both the old-photo change and the new binding
  -- if either of the existing admission checks rejects the swap.
  begin
    if public.replace_ready_scan_photo(p_parent, p_old, p_page) <> 'deleted' then
      return 'duplicate';
    end if;
    bound := public.identify_scan_photo(p_parent, p_id, p_token, p_width, p_height);
    if bound <> 'identified' or not exists (
      select 1 from public.scan_photos where id = p_id and parent_id = p_parent and page_id = p_page
    ) then
      outcome := 'page';
      raise sqlstate 'U0001';
    end if;
    outcome := public.finish_scan_photo(p_parent, p_id, p_bytes);
    if outcome <> 'pending' then raise sqlstate 'U0001'; end if;
  exception when sqlstate 'U0001' then
    return outcome;
  end;
  return 'pending';
end
$$;

revoke all on function public.commit_scan_retake(uuid,uuid,uuid,uuid,text,text,integer,integer,bigint) from public, anon, authenticated;
grant execute on function public.commit_scan_retake(uuid,uuid,uuid,uuid,text,text,integer,integer,bigint) to service_role;
