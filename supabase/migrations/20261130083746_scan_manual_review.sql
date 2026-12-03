-- Only QR-matched retakes rejected by placement can enter this queue.
create table public.scan_manual_reviews (
  photo_id uuid primary key,
  parent_id uuid not null,
  until_at timestamptz not null,
  requested_at timestamptz,
  placed_at timestamptz,
  placed_by uuid,
  foreign key (photo_id, parent_id) references public.scan_photos(id, parent_id) on delete cascade,
  check ((placed_at is null) = (placed_by is null)),
  check (placed_at is null or requested_at is not null)
);
alter table public.scan_manual_reviews enable row level security;
revoke all on public.scan_manual_reviews from public, anon, authenticated;
grant select, insert, update on public.scan_manual_reviews to service_role;

create function public.retain_scan_manual_review(
  p_parent uuid, p_id uuid, p_old uuid, p_page uuid, p_token text,
  p_width integer, p_height integer, p_bytes bigint
) returns boolean language plpgsql security invoker set search_path to '' as $$
declare previous public.scan_photos; deadline timestamptz;
begin
  perform public.assert_family_writable(p_parent);
  perform pg_advisory_xact_lock(hashtextextended('scan:' || p_parent::text,0));
  select s.* into previous from public.scan_photos s
    join public.workbook_pages p on p.id = s.page_id and p.parent_id = p_parent
    join public.workbooks w on w.id = s.workbook_id and w.parent_id = p_parent
    join public.scan_calibrations c on c.photo_id = s.id and c.parent_id = p_parent
    where s.id = p_old and s.parent_id = p_parent and s.page_id = p_page and p.qr_token = p_token
      and w.status = 'shipped' and s.state = 'saved' and s.sent_at is null
      and public.scan_photo_is_active(s.state,s.created_at,s.expires_at)
      and c.state = 'refused' and c.printed_revision = s.printed_revision
      and s.printed_revision = w.printed_revision
    for update of s;
  if not found or not exists (
    select 1 from storage.objects where bucket_id = 'scan-photos'
    and name = p_parent::text || '/' || p_id::text || '/photo.jpg'
  ) then return false; end if;
  update public.scan_photos set state = 'rejected', reject_reason = 'flat', terminal_at = now(),
    page_id = p_page, workbook_id = previous.workbook_id, child_id = previous.child_id,
    printed_revision = previous.printed_revision, width = p_width, height = p_height,
    stored_bytes = p_bytes, reserved_bytes = 0
    where id = p_id and parent_id = p_parent and state = 'processing' and page_id is null
      and lease_until > now() and expires_at > now() and retake_of = p_old
      and p_bytes between 1 and reserved_bytes and p_width > 0 and p_height > 0
    returning least(created_at + interval '23 hours', previous.expires_at) into deadline;
  if not found then return false; end if;
  insert into public.scan_manual_reviews(photo_id,parent_id,until_at)
    -- Keep a margin for the cleanup job, which runs every 15 minutes.
    values(p_id,p_parent,deadline);
  return true;
end
$$;

create function public.scan_review_offers(p_parent uuid, p_child uuid)
returns table(photo_id uuid, page_number integer, requested boolean, placed boolean)
language sql stable security invoker set search_path to '' as $$
  select distinct on (s.page_id) s.id, p.page_number, r.requested_at is not null, r.placed_at is not null
  from public.scan_manual_reviews r
  join public.scan_photos s on s.id = r.photo_id and s.parent_id = r.parent_id
  join public.workbook_pages p on p.id = s.page_id and p.parent_id = r.parent_id
  left join public.scan_photos earlier on earlier.id = s.retake_of and earlier.parent_id = r.parent_id
  where r.parent_id = p_parent and s.child_id = p_child and s.stored_bytes > 0
    and ((s.state = 'rejected' and r.until_at > now() and earlier.state = 'saved' and earlier.sent_at is null)
      or (s.state = 'saved' and s.expires_at > now() and r.placed_at is not null))
  order by s.page_id, (r.requested_at is not null) desc, s.created_at desc, s.id desc
  limit 100
$$;

create function public.request_scan_manual_review(p_parent uuid, p_id uuid)
returns boolean language plpgsql security invoker set search_path to '' as $$
begin
  perform public.assert_family_writable(p_parent);
  perform pg_advisory_xact_lock(hashtextextended('scan:' || p_parent::text,0));
  update public.scan_manual_reviews r set requested_at = coalesce(r.requested_at,now())
    where r.photo_id = p_id and r.parent_id = p_parent and r.until_at > now()
      and exists (
        select 1 from public.scan_photos s
        join public.scan_photos earlier on earlier.id = s.retake_of and earlier.parent_id = p_parent
        where s.id = p_id and s.parent_id = p_parent and s.state = 'rejected' and s.stored_bytes > 0
        and earlier.state = 'saved' and earlier.sent_at is null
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

create function public.scan_manual_review_queue(p_id uuid default null, p_with_tests boolean default false)
returns table(photo_id uuid, parent_id uuid, page_number integer, book_number integer, requested_at timestamptz)
language sql stable security invoker set search_path to '' as $$
  select s.id, s.parent_id, p.page_number, w.number, r.requested_at
  from public.scan_manual_reviews r
  join public.scan_photos s on s.id = r.photo_id and s.parent_id = r.parent_id
  join public.scan_photos earlier on earlier.id = s.retake_of and earlier.parent_id = r.parent_id
  join public.workbook_pages p on p.id = s.page_id and p.parent_id = r.parent_id
  join public.workbooks w on w.id = s.workbook_id and w.parent_id = r.parent_id
  join public.parents f on f.id = r.parent_id and f.deletion_requested_at is null
  where (p_id is null or s.id = p_id) and r.requested_at is not null and r.placed_at is null
    and r.until_at > now() and s.state = 'rejected' and s.stored_bytes > 0
    and earlier.state = 'saved' and earlier.sent_at is null and w.status = 'shipped'
    and not exists (select 1 from public.child_deletions d where d.child_id = s.child_id)
    and not exists (select 1 from public.family_deletions d where d.parent_id = s.parent_id)
    and (p_id is not null or p_with_tests or (
      not exists (select 1 from public.test_accounts t where t.parent_id = s.parent_id)
      and not exists (select 1 from public.admin_users u where u.user_id = s.parent_id)
    ))
  order by r.requested_at, s.id
  limit 100
$$;

-- Admin confirms the page the QR identified. Enforce the same atomic swap, and leave automatic
-- marking held because manual page assignment does not supply verified answer crops.
create function public.place_scan_manual_review(p_id uuid, p_actor uuid)
returns table(parent_id uuid, old_photo_id uuid)
language plpgsql security invoker set search_path to '' as $$
declare family uuid; candidate public.scan_photos; token text; outcome text;
begin
  if not exists (select 1 from public.admin_users where user_id = p_actor) then return; end if;
  select r.parent_id into family from public.scan_manual_reviews r where r.photo_id = p_id;
  if family is null then return; end if;
  perform public.assert_family_writable(family);
  perform pg_advisory_xact_lock(hashtextextended('scan:' || family::text,0));
  select s.* into candidate from public.scan_photos s
    join public.scan_manual_reviews r on r.photo_id = s.id and r.parent_id = s.parent_id
    where s.id = p_id and s.parent_id = family and s.state = 'rejected'
      and r.until_at > now() and r.requested_at is not null and r.placed_at is null
    for update of s;
  if not found then return; end if;
  select p.qr_token into token from public.workbook_pages p where p.id = candidate.page_id and p.parent_id = family;
  begin
    update public.scan_photos s set state = 'processing', page_id = null, workbook_id = null, printed_revision = null,
      terminal_at = null, reject_reason = null, lease_until = now() + interval '1 minute',
      reserved_bytes = candidate.stored_bytes, stored_bytes = 0
      where s.id = p_id;
    outcome := public.commit_scan_retake(family,p_id,candidate.retake_of,candidate.page_id,'refused',
      token,candidate.width,candidate.height,candidate.stored_bytes);
    if outcome <> 'pending' then raise sqlstate 'U0002'; end if;
    if public.change_scan_photo(family,p_id,'save') <> 'saved' then raise sqlstate 'U0002'; end if;
    insert into public.scan_calibrations (photo_id,parent_id,printed_revision,state,lease_token,lease_until,result,finished_at)
      values(p_id,family,candidate.printed_revision,'refused',gen_random_uuid(),now(),'{"reason":"failed"}',now());
    update public.scan_manual_reviews r set placed_at = now(), placed_by = p_actor where r.photo_id = p_id;
  exception when sqlstate 'U0002' then
    return;
  end;
  return query select family, candidate.retake_of;
end
$$;

-- Parent deletion wins against a concurrent team placement under the same scan lock.
create function public.discard_scan_manual_review(p_parent uuid, p_id uuid)
returns boolean language plpgsql security invoker set search_path to '' as $$
begin
  perform public.assert_family_writable(p_parent);
  perform pg_advisory_xact_lock(hashtextextended('scan:' || p_parent::text,0));
  update public.scan_photos s set state = 'deleted', terminal_at = now()
    where s.id = p_id and s.parent_id = p_parent and s.state = 'rejected'
      and exists (
        select 1 from public.scan_manual_reviews r where r.photo_id = p_id and r.parent_id = p_parent
      );
  return found;
end
$$;

-- A cleanup batch can contain an upload that was placed after the batch was read.
-- Expire an overdue candidate under the same row lock used by placement before deleting its files.
create function public.retained_scan_manual_reviews(p_ids uuid[])
returns uuid[] language plpgsql security invoker set search_path to '' as $$
begin
  update public.scan_photos s set state = 'expired', terminal_at = now()
  from public.scan_manual_reviews r
  where s.id = any(p_ids) and s.id = r.photo_id and s.state = 'rejected' and r.until_at <= now();

  return (
    select coalesce(array_agg(s.id), '{}'::uuid[])
    from public.scan_photos s join public.scan_manual_reviews r on r.photo_id = s.id
    where s.id = any(p_ids) and s.state not in ('deleted', 'expired')
  );
end
$$;

revoke all on function public.retain_scan_manual_review(uuid,uuid,uuid,uuid,text,integer,integer,bigint),
  public.scan_review_offers(uuid,uuid), public.request_scan_manual_review(uuid,uuid),
  public.scan_manual_review_queue(uuid,boolean), public.place_scan_manual_review(uuid,uuid),
  public.retained_scan_manual_reviews(uuid[]), public.discard_scan_manual_review(uuid,uuid) from public, anon, authenticated;
grant execute on function public.retain_scan_manual_review(uuid,uuid,uuid,uuid,text,integer,integer,bigint),
  public.scan_review_offers(uuid,uuid), public.request_scan_manual_review(uuid,uuid),
  public.scan_manual_review_queue(uuid,boolean), public.place_scan_manual_review(uuid,uuid),
  public.retained_scan_manual_reviews(uuid[]), public.discard_scan_manual_review(uuid,uuid) to service_role;
