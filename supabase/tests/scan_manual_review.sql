-- Disposable, empty PostgreSQL database only. Run psql from the repository root.
\set ON_ERROR_STOP on
create role anon;
create role authenticated;
create role service_role bypassrls;
\i supabase/tests/scan_marking_fixture.sql
create function public.assert_family_writable(uuid) returns void language plpgsql as $$ begin end $$;
create function public.fence_family_write() returns trigger language plpgsql as $$ begin return new; end $$;
\i supabase/migrations/20261102_scan_page_photos.sql
\i supabase/migrations/20261105_scan_crops.sql
\i supabase/migrations/20261109211638_scan_photo_save_window.sql
\i supabase/migrations/20261105_scan_stack.sql
\i supabase/migrations/20261105_scan_sent_check.sql
\i supabase/migrations/20261114082700_scan_photo_sibling_filing.sql
alter table public.children add column first_name text;
alter table public.workbooks add column number integer not null default 1;
create table public.test_accounts(parent_id uuid primary key);
create table public.admin_users(user_id uuid primary key);
create table public.family_deletions(parent_id uuid primary key);
create table public.scan_marking_jobs(photo_id uuid, parent_id uuid, state text, blocked_reason text);
alter table scan_photos add column if not exists send_after timestamptz;
alter table scan_photos add column photo_check jsonb;
\i supabase/migrations/20261114200413_scan_unfinished_photo_swap.sql
\i supabase/migrations/20261114200713_scan_send_hold_safety.sql
\i supabase/migrations/20261130083056_commit_scan_retake.sql
\i supabase/migrations/20261124065111_scan_photo_reject_reason.sql
\i supabase/migrations/20261130083746_scan_manual_review.sql
\i supabase/migrations/20261202175129_scan_review_disposition.sql
do $$
declare
 parent uuid := gen_random_uuid();
 child uuid := gen_random_uuid();
 actor uuid := gen_random_uuid();
 book uuid := gen_random_uuid();
 page uuid := gen_random_uuid();
 earlier uuid := gen_random_uuid();
 candidate uuid := gen_random_uuid();
 discarded uuid := gen_random_uuid();
 abandoned uuid := gen_random_uuid();
 sibling uuid := gen_random_uuid();
 sibling_book uuid := gen_random_uuid();
begin
 insert into auth.users values(parent);
 insert into admin_users values(actor);
 insert into parents values(parent,null);
 insert into children values(child,parent);
 insert into workbooks (id,parent_id,child_id,status,printed_revision) values(book,parent,child,'shipped','r1');
 insert into workbook_pages (id,workbook_id,parent_id,qr_token) values(page,book,parent,'synthetic-code');
 insert into scan_photos (id,parent_id,child_id,page_id,workbook_id,printed_revision,state,reserved_bytes,width,height)
 values(earlier,parent,child,page,book,'r1','saved',0,10,20);
 insert into scan_calibrations(photo_id,parent_id,printed_revision,state,lease_token,lease_until,result)
 values(earlier,parent,'r1','refused',gen_random_uuid(),now(),'{}');
 insert into scan_photos(id,parent_id,child_id,state,reserved_bytes)
 values(candidate,parent,child,'processing',100);
 if not stage_scan_retake(parent,candidate,earlier) then raise exception 'stage refused'; end if;
 insert into storage.objects(bucket_id,name,metadata)
 values('scan-photos', parent::text||'/'||candidate::text||'/photo.jpg', '{"size":12}');
 if not retain_scan_manual_review(parent,candidate,earlier,page,'synthetic-code',10,20,12)
   then raise exception 'second refused photo was not kept'; end if;
 if (select requested from scan_review_offers(parent,child))
   then raise exception 'photo already requested'; end if;
 if (select count(*) from scan_manual_review_queue()) <> 0
   then raise exception 'unrequested photo entered queue'; end if;
 if request_scan_manual_review(gen_random_uuid(),candidate)
   then raise exception 'wrong family request accepted'; end if;
 if not request_scan_manual_review(parent,candidate) or not request_scan_manual_review(parent,candidate)
   then raise exception 'valid or repeated request refused'; end if;
 if (select count(*) from scan_manual_review_queue(candidate)) <> 1
   then raise exception 'expected one queued photo'; end if;
 if retained_scan_manual_reviews(array[candidate]) <> array[candidate]
   then raise exception 'queued photo not retained'; end if;
 if (select until_at from scan_manual_reviews where photo_id=candidate) <> (select expires_at from scan_photos where id=candidate) then raise exception 'consent lost'; end if;
 if (select count(*) from place_scan_manual_review(candidate,gen_random_uuid())) <> 0
   then raise exception 'non-admin placed the photo'; end if;

 insert into scan_photos(id,parent_id,child_id,state,reserved_bytes) values(discarded,parent,child,'processing',100);
 if not stage_scan_retake(parent,discarded,earlier) then raise exception 'stage for discard refused'; end if;
 insert into storage.objects(bucket_id,name,metadata)
 values('scan-photos',parent::text||'/'||discarded::text||'/photo.jpg','{"size":12}');
 if not retain_scan_manual_review(parent,discarded,earlier,page,'synthetic-code',10,20,12)
   then raise exception 'discard fixture refused'; end if;
 if request_scan_manual_review(parent,discarded)
   then raise exception 'second request for a pending page queued'; end if;
 if not discard_scan_manual_review(parent,discarded)
   then raise exception 'parent delete rejected'; end if;
 if retained_scan_manual_reviews(array[discarded]) <> '{}'::uuid[]
   then raise exception 'parent delete did not release retained photo'; end if;
 if dismiss_scan_manual_review(candidate,gen_random_uuid()) is not null then raise exception 'nonadmin'; end if;
 if dismiss_scan_manual_review(candidate,actor) is distinct from parent then raise exception 'dismiss'; end if;
 if dismiss_scan_manual_review(candidate,actor) is distinct from parent then raise exception 'retry'; end if;
 if not exists(select 1 from scan_manual_reviews where photo_id=candidate and dismissed_by=actor) then raise exception 'audit'; end if;
 if retained_scan_manual_reviews(array[candidate]) <> '{}'::uuid[] then raise exception 'cleanup'; end if;
 candidate := gen_random_uuid();
 insert into scan_photos(id,parent_id,child_id,state,reserved_bytes) values(candidate,parent,child,'processing',100);
 if not stage_unmatched_scan(parent,candidate,'qr',10,20,12) then raise exception 'stage unmatched'; end if;
 insert into storage.objects(bucket_id,name,metadata) values('scan-photos',parent::text||'/'||candidate::text||'/photo.jpg','{"size":12}');
 if not finish_unmatched_scan(parent,candidate,'qr',12) then raise exception 'finish unmatched'; end if;
 if not exists(select 1 from scan_review_offers(parent,child) where photo_id=candidate and page_number is null) then raise exception 'missing offer'; end if;
 if exists(select 1 from scan_manual_review_queue(candidate,true)) then raise exception 'unsubmitted in team queue'; end if;
 if (select until_at from scan_manual_reviews where photo_id=candidate) > (select created_at + interval '23 hours' from scan_photos where id=candidate) then raise exception 'retention'; end if;
 insert into children(id,parent_id) values(sibling,parent);
 insert into workbooks(id,parent_id,child_id,status,printed_revision,number) values(sibling_book,parent,sibling,'shipped','r1',3);
 insert into workbook_pages(id,workbook_id,parent_id,page_number,qr_token) values(gen_random_uuid(),sibling_book,parent,1,'synthetic-sibling');
 if exists(select 1 from scan_review_offers(parent,sibling)) then raise exception 'sibling receipt'; end if;
 if not request_scan_manual_review(parent,candidate) then raise exception 'request unmatched'; end if;
 if exists(select 1 from place_review_on_page(candidate,actor,3,1)) then raise exception 'placed on sibling'; end if;
 if exists(select 1 from place_review_on_page(candidate,gen_random_uuid(),1,1)) then raise exception 'unauthorized'; end if;
 -- Advance the age of the submitted fixture past the abandoned-upload window.
 update scan_photos set created_at=now()-interval '2 days' where id=candidate;
 if not exists(select 1 from scan_manual_review_queue(candidate,true)) then raise exception 'lost submitted photo after 24 hours'; end if;
 update workbook_pages set page_number=1 where id=page;
 if exists(select 1 from place_review_on_page(candidate,actor,1,1)) then raise exception 'overwrote accepted photo'; end if;
 insert into workbook_pages(id,workbook_id,parent_id,page_number,qr_token) values(gen_random_uuid(),book,parent,2,'synthetic-two');
 if not exists(select 1 from place_review_on_page(candidate,actor,1,2)) then raise exception 'placement'; end if;
 if not exists(select 1 from place_review_on_page(candidate,actor,1,2)) then raise exception 'placement retry'; end if;
 if not exists(select 1 from scan_manual_review_queue(candidate,true)) then raise exception 'missing marking retry'; end if;
 insert into scan_calibrations(photo_id,parent_id,printed_revision,state,lease_token,lease_until,result) values(candidate,parent,'r1','ready',gen_random_uuid(),now(),'{"sheetCheck":2}');
 if send_scan_photos(parent,child,array[candidate]) <> array[candidate] then raise exception 'not sent'; end if;
 if exists(select 1 from scan_manual_review_queue(candidate,true)) then raise exception 'still queued'; end if;
 if not (select already_sent from place_review_on_page(candidate,actor,1,2)) then raise exception 'lost receipt retry'; end if;
 candidate := gen_random_uuid();
 insert into scan_photos(id,parent_id,child_id,state,reserved_bytes) values(candidate,parent,child,'processing',100);
 if not stage_scan_retake(parent,candidate,earlier) then raise exception 'matched staging'; end if;
 insert into storage.objects(bucket_id,name,metadata) values('scan-photos',parent::text||'/'||candidate::text||'/photo.jpg','{"size":12}');
 if not retain_scan_manual_review(parent,candidate,earlier,page,'synthetic-code',10,20,12) then raise exception 'matched retention'; end if;
 if not request_scan_manual_review(parent,candidate) then raise exception 'matched consent'; end if;
 update scan_photos set created_at=now()-interval '2 days' where id=candidate;
 if (select old_photo_id from place_review_on_page(candidate,actor,1,1)) is distinct from earlier then raise exception 'late matched retake'; end if;
 if not exists(select 1 from scan_photos where id=earlier and state='deleted') then raise exception 'old refused photo survived swap'; end if;
 insert into scan_photos(id,parent_id,child_id,state,reserved_bytes,created_at)
   values(abandoned,parent,child,'processing',100,now()-interval '23 hours 15 minutes');
 if not stage_unmatched_scan(parent,abandoned,'page',10,20,12) then raise exception 'stage abandonment fixture'; end if;
 -- A late upload is fenced once its offer window closed, even if its processing lease remains.
 begin
   insert into storage.objects(bucket_id,name,metadata) values('scan-photos',parent::text||'/'||abandoned::text||'/photo.jpg','{"size":12}');
   raise exception 'expired storage write allowed';
 exception when raise_exception then
   if sqlerrm <> 'scan_revision_unavailable' then raise; end if;
 end;
 update scan_photos set state='rejected',stored_bytes=12,reserved_bytes=0,terminal_at=now() where id=abandoned;
 if request_scan_manual_review(parent,abandoned) then raise exception 'late consent'; end if;
 if retained_scan_manual_reviews(array[abandoned]) <> '{}'::uuid[] then raise exception 'abandoned photo kept'; end if;
 if not exists(select 1 from scan_photos where id=abandoned and state='expired') then raise exception 'abandonment did not expire'; end if;
 if has_function_privilege('authenticated','public.place_review_on_page(uuid,uuid,int,int)','execute')
    or has_function_privilege('anon','public.dismiss_scan_manual_review(uuid,uuid)','execute') then raise exception 'browser grant'; end if;
end $$;
