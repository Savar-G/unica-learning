-- Unsent offers keep their original deadline. A parent request keeps the photo
-- available within the photo's existing lifetime unless the parent deletes it.
create function public.keep_requested_scan_review() returns trigger
language plpgsql set search_path = '' as $$
begin
  select s.expires_at into strict new.until_at from public.scan_photos s
    where s.id=new.photo_id and s.parent_id=new.parent_id;
  return new;
end $$;
create trigger keep_requested_scan_review before update of requested_at on public.scan_manual_reviews
for each row when (old.requested_at is null and new.requested_at is not null)
execute function public.keep_requested_scan_review();

update public.scan_manual_reviews r set until_at = s.expires_at
from public.scan_photos s where r.photo_id = s.id and r.requested_at is not null
  and r.placed_at is null and s.state = 'rejected' and s.stored_bytes > 0 and r.until_at > now();

alter table public.scan_manual_reviews
  add column retake_hint uuid references public.scan_photos(id) on delete set null,
  add column mark_after_placement boolean not null default false,
  add column dismissed_at timestamptz,
  add column dismissed_by uuid,
  add check ((dismissed_at is null) = (dismissed_by is null)),
  add check (dismissed_at is null or (requested_at is not null and placed_at is null));

create function public.dismiss_scan_manual_review(p_id uuid, p_actor uuid) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare family uuid;
begin
  if not exists (select 1 from public.admin_users where user_id = p_actor) then return null; end if;
  select parent_id into family from public.scan_manual_reviews where photo_id = p_id;
  if family is null then return null; end if;
  perform public.assert_family_writable(family);
  perform pg_advisory_xact_lock(hashtextextended('scan:' || family::text,0));
  if exists (select 1 from public.scan_manual_reviews where photo_id = p_id and dismissed_at is not null)
    then return family; end if;
  if not exists (select 1 from public.scan_manual_review_queue(p_id,true)) then return null; end if;
  if not public.discard_scan_manual_review(family,p_id) then return null; end if;
  update public.scan_manual_reviews set dismissed_at = now(), dismissed_by = p_actor where photo_id = p_id;
  return family;
end $$;
revoke all on function public.dismiss_scan_manual_review(uuid,uuid), public.keep_requested_scan_review() from public,anon,authenticated;
grant execute on function public.dismiss_scan_manual_review(uuid,uuid) to service_role;

-- Stage only a size-checked, normalized candidate in its own reservation.
create function public.stage_unmatched_scan(p_parent uuid,p_id uuid,p_reason text,p_width int,p_height int,p_bytes bigint,p_hint uuid default null)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare deadline timestamptz; owner_child uuid; hint uuid;
begin
  perform public.assert_family_writable(p_parent);
  perform pg_advisory_xact_lock(hashtextextended('scan:' || p_parent::text,0));
  update public.scan_photos set width=p_width,height=p_height
    where parent_id=p_parent and id=p_id and state='processing' and page_id is null and retake_of is null
      and lease_until>now() and expires_at>now() and p_reason in ('page','qr')
      and p_width>0 and p_height>0 and p_bytes between 1 and reserved_bytes
    returning least(expires_at, created_at+interval '23 hours'),child_id into deadline,owner_child;
  if not found then return false; end if;
  select s.id into hint from public.scan_photos s where s.id=p_hint and s.parent_id=p_parent and s.child_id=owner_child and s.state='saved';
  insert into public.scan_manual_reviews(photo_id,parent_id,until_at,retake_hint) values(p_id,p_parent,deadline,hint);
  return true;
end $$;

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
        and state = 'processing' and (page_id is not null or retake_of is not null or exists (select 1 from public.scan_manual_reviews r where r.photo_id=scan_photos.id and r.parent_id=scan_photos.parent_id and r.until_at>now())) and lease_until > now() and expires_at > now() for share;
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

create function public.finish_unmatched_scan(p_parent uuid,p_id uuid,p_reason text,p_bytes bigint)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  perform public.assert_family_writable(p_parent);
  update public.scan_photos s set state='rejected',reject_reason=p_reason,terminal_at=now(),stored_bytes=p_bytes,reserved_bytes=0
    where s.id=p_id and s.parent_id=p_parent and s.state='processing' and s.page_id is null and s.retake_of is null
      and s.lease_until>now() and p_reason in ('page','qr') and p_bytes between 1 and s.reserved_bytes
      and exists(select 1 from public.scan_manual_reviews r where r.photo_id=s.id and r.until_at>now())
      and exists(select 1 from storage.objects where bucket_id='scan-photos' and name=p_parent::text||'/'||p_id::text||'/photo.jpg');
  return found;
end $$;
create or replace function public.scan_review_offers(p_parent uuid, p_child uuid)
returns table(photo_id uuid, page_number integer, requested boolean, placed boolean)
language sql stable security invoker set search_path to '' as $$
  select distinct on (coalesce(s.page_id,s.id)) s.id, p.page_number, r.requested_at is not null, r.placed_at is not null
  from public.scan_manual_reviews r
  join public.scan_photos s on s.id = r.photo_id and s.parent_id = r.parent_id
  left join public.workbook_pages p on p.id = s.page_id and p.parent_id = r.parent_id
  left join public.scan_photos earlier on earlier.id = s.retake_of and earlier.parent_id = r.parent_id
  where r.parent_id = p_parent and s.child_id = p_child and s.stored_bytes > 0
    and ((s.state = 'rejected' and r.until_at > now() and (r.requested_at is not null or s.retake_of is null or (earlier.state = 'saved' and earlier.sent_at is null)))
      or (s.state = 'saved' and s.expires_at > now() and r.placed_at is not null))
  order by coalesce(s.page_id,s.id), (r.requested_at is not null) desc, s.created_at desc, s.id desc
  limit 100
$$;
create or replace function public.request_scan_manual_review(p_parent uuid, p_id uuid)
returns boolean language plpgsql security invoker set search_path to '' as $$
begin
  perform public.assert_family_writable(p_parent);
  perform pg_advisory_xact_lock(hashtextextended('scan:' || p_parent::text,0));
  update public.scan_manual_reviews r set requested_at = coalesce(r.requested_at,now())
    where r.photo_id = p_id and r.parent_id = p_parent and r.until_at > now()
      and exists (
        select 1 from public.scan_photos s
        left join public.scan_photos earlier on earlier.id = s.retake_of and earlier.parent_id = p_parent
        where s.id = p_id and s.parent_id = p_parent and s.state = 'rejected' and s.stored_bytes > 0
        and (s.retake_of is null or (earlier.state = 'saved' and earlier.sent_at is null))
        and not exists (
          select 1 from public.scan_manual_reviews other
          join public.scan_photos next_attempt on next_attempt.id = other.photo_id and next_attempt.parent_id = p_parent
          where other.parent_id = p_parent and other.photo_id <> p_id
          and other.requested_at is not null and other.until_at > now()
          and next_attempt.state = 'rejected' and next_attempt.retake_of = s.retake_of
        )
      );
  return found;
end
$$;
create or replace function public.scan_manual_review_queue(p_id uuid default null, p_with_tests boolean default false)
returns table(photo_id uuid, parent_id uuid, page_number integer, book_number integer, requested_at timestamptz)
language sql stable security invoker set search_path to '' as $$
  select s.id, s.parent_id, p.page_number, w.number, r.requested_at
  from public.scan_manual_reviews r
  join public.scan_photos s on s.id = r.photo_id and s.parent_id = r.parent_id
  left join public.workbook_pages p on p.id = s.page_id and p.parent_id = r.parent_id
  left join public.workbooks w on w.id = s.workbook_id and w.parent_id = r.parent_id
  join public.parents f on f.id = r.parent_id and f.deletion_requested_at is null
  where (p_id is null or s.id = p_id) and r.requested_at is not null and r.until_at > now() and s.stored_bytes > 0
    and ((r.placed_at is null and s.state='rejected')
      or (r.placed_at is not null and r.mark_after_placement and s.state='saved' and s.expires_at>now()
        and s.sent_at is null))
    and not exists (select 1 from public.child_deletions d where d.child_id = s.child_id)
    and not exists (select 1 from public.family_deletions d where d.parent_id = s.parent_id)
    and (p_id is not null or p_with_tests or (
      not exists (select 1 from public.test_accounts t where t.parent_id = s.parent_id)
      and not exists (select 1 from public.admin_users u where u.user_id = s.parent_id)
    ))
  order by r.requested_at, s.id
  limit 100
$$;

revoke all on function public.stage_unmatched_scan(uuid,uuid,text,int,int,bigint,uuid),public.finish_unmatched_scan(uuid,uuid,text,bigint) from public,anon,authenticated;
grant execute on function public.stage_unmatched_scan(uuid,uuid,text,int,int,bigint,uuid),public.finish_unmatched_scan(uuid,uuid,text,bigint) to service_role;

create function public.place_review_on_page(p_id uuid,p_actor uuid,p_book integer,p_page integer)
returns table(parent_id uuid,old_photo_id uuid,child_id uuid,already_sent boolean) language plpgsql security invoker set search_path='' as $$
declare family uuid; candidate public.scan_photos; target record; previous uuid;
begin
  if not exists(select 1 from public.admin_users where user_id=p_actor) then return; end if;
  select r.parent_id into family from public.scan_manual_reviews r where r.photo_id=p_id;
  if family is null then return; end if;
  perform public.assert_family_writable(family);
  perform pg_advisory_xact_lock(hashtextextended('scan:'||family::text,0));
  select s.* into candidate from public.scan_photos s where s.id=p_id and s.parent_id=family for update;
  select p.id,p.qr_token into strict target from public.workbook_pages p
    join public.workbooks w on w.id=p.workbook_id and w.parent_id=p.parent_id
    where w.parent_id=family and w.child_id=candidate.child_id and w.status='shipped'
      and w.number=p_book and p.page_number=p_page;
  if candidate.page_id=target.id and candidate.state='saved' and candidate.sent_at is not null
    and exists(select 1 from public.scan_manual_reviews r where r.photo_id=p_id and r.mark_after_placement) then
    return query select family,null::uuid,candidate.child_id,true;
    return;
  end if;
  if not exists(select 1 from public.scan_manual_review_queue(p_id,true)) then return; end if;
  if candidate.page_id=target.id and candidate.state='saved' and exists(select 1 from public.scan_manual_reviews r
    where r.photo_id=p_id and r.placed_at is not null) then
    delete from public.scan_calibrations where photo_id=p_id and state='refused';
    return query select family,null::uuid,candidate.child_id,false;
    return;
  end if;
  if candidate.state <> 'rejected' then return; end if;
  if candidate.page_id is null then
    update public.scan_photos s set retake_of=old.id,page_id=old.page_id,workbook_id=old.workbook_id,printed_revision=old.printed_revision
      from public.scan_manual_reviews r join public.scan_photos old on old.id=r.retake_hint and old.parent_id=r.parent_id
      join public.scan_calibrations c on c.photo_id=old.id and c.parent_id=old.parent_id and c.printed_revision=old.printed_revision
      where r.photo_id=p_id and s.id=p_id and old.child_id=s.child_id and old.state='saved' and old.sent_at is null
        and old.page_id=target.id and c.state='refused';
    select s.* into candidate from public.scan_photos s where s.id=p_id;
  end if;
  update public.scan_photos set state='processing',terminal_at=null,reject_reason=null,page_id=null,workbook_id=null,
    printed_revision=null,lease_until=now()+interval '1 minute',reserved_bytes=candidate.stored_bytes,stored_bytes=0 where id=p_id;
  if candidate.page_id=target.id and exists(select 1 from public.scan_photos old
    where old.id=candidate.retake_of and old.parent_id=family and old.state='saved') then
    if public.commit_scan_retake(family,p_id,candidate.retake_of,target.id,'refused',target.qr_token,
      candidate.width,candidate.height,candidate.stored_bytes)<>'pending' then raise sqlstate 'U0002'; end if;
    previous := candidate.retake_of;
  else
    if public.identify_scan_photo(family,p_id,target.qr_token,candidate.width,candidate.height)<>'identified' then raise sqlstate 'U0002'; end if;
    if public.finish_scan_photo(family,p_id,candidate.stored_bytes)<>'pending' then raise sqlstate 'U0002'; end if;
  end if;
  -- A submitted review can outlive the normal pending-upload window. Preserve its
  -- upload time and original expiry, and save only the binding verified above.
  update public.scan_photos s set state='saved' where s.id=p_id and s.parent_id=family and s.child_id=candidate.child_id
    and s.page_id=target.id and s.state='pending' and s.expires_at>now();
  if not found then raise sqlstate 'U0002'; end if;
  update public.scan_manual_reviews set placed_at=now(),placed_by=p_actor,mark_after_placement=true where photo_id=p_id;
  return query select family,previous,candidate.child_id,false;
exception when no_data_found or too_many_rows or unique_violation or sqlstate 'U0002' then return;
end $$;
revoke all on function public.place_review_on_page(uuid,uuid,integer,integer) from public,anon,authenticated;
grant execute on function public.place_review_on_page(uuid,uuid,integer,integer) to service_role;

create function public.scan_review_admin_items(p_with_tests boolean default false)
returns table(photo_id uuid, child_name text, page_number integer, book_number integer,
  reason text, created_at timestamptz, requested_at timestamptz, placed boolean)
language sql stable security invoker set search_path='' as $$
  select q.photo_id,c.first_name::text,coalesce(q.page_number,p.page_number),coalesce(q.book_number,w.number),s.reject_reason,s.created_at,q.requested_at,r.placed_at is not null
  from public.scan_manual_review_queue(null,p_with_tests) q
  join public.scan_photos s on s.id=q.photo_id and s.parent_id=q.parent_id
  join public.children c on c.id=s.child_id and c.parent_id=q.parent_id
  join public.scan_manual_reviews r on r.photo_id=s.id and r.parent_id=q.parent_id
  left join public.scan_photos old on old.id=r.retake_hint and old.parent_id=s.parent_id and old.child_id=s.child_id
  left join public.workbook_pages p on p.id=old.page_id and p.parent_id=s.parent_id
  left join public.workbooks w on w.id=p.workbook_id and w.parent_id=s.parent_id and w.child_id=s.child_id
  order by q.requested_at,q.photo_id
$$;
revoke all on function public.scan_review_admin_items(boolean) from public,anon,authenticated;
grant execute on function public.scan_review_admin_items(boolean) to service_role;

-- Consent and expiry can reach the same candidate in adjacent transactions.
-- Re-read its deadline after acquiring the same family lock used by the request.
create or replace function public.retained_scan_manual_reviews(p_ids uuid[])
returns uuid[] language plpgsql security invoker set search_path='' as $$
declare family uuid;
begin
  for family in select distinct r.parent_id from public.scan_manual_reviews r
    where r.photo_id=any(p_ids) and r.until_at<=now() order by r.parent_id
  loop
    perform pg_advisory_xact_lock(hashtextextended('scan:' || family::text,0));
    update public.scan_photos s set state='expired',terminal_at=now()
      from public.scan_manual_reviews r where r.photo_id=s.id and r.parent_id=family and s.parent_id=family
        and s.id=any(p_ids) and s.state='rejected' and r.until_at<=now()
        and not exists(select 1 from public.parents f where f.id=family and f.deletion_requested_at is not null)
        and not exists(select 1 from public.child_deletions d where d.child_id=s.child_id)
        and not exists(select 1 from public.family_deletions d where d.parent_id=family);
  end loop;
  return (select coalesce(array_agg(s.id),'{}'::uuid[]) from public.scan_photos s
    join public.scan_manual_reviews r on r.photo_id=s.id and r.parent_id=s.parent_id
    where s.id=any(p_ids) and s.state not in ('deleted','expired') and (s.state<>'rejected' or r.until_at>now()));
end $$;
