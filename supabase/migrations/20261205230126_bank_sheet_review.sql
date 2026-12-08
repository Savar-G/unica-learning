-- UNI-268 (B8): the sheet review page (docs/workbook-v2-sheet-review.md). Additive only.
--   * bank_reviews.decision also takes 'changes_requested' ("Ask for changes"). Every widened value keeps every row
--     valid. The freeze counts only a latest review of 'approved' (latest.decision is distinct from 'approved' in
--     bank_freeze_level), so a request for changes holds a sheet back as a rejection does, and no freeze function changes.
--   * bank_sheet_comments: one comment on one revision of a sheet, and on one seed and side when the reviewer picks
--     them (both or neither). Insert only. A comment is written on the current revision (a trigger checks it under a
--     share lock of the level row and a key share lock of the sheet row) and stays on the sheet for every later
--     revision: the page shows the revision it was written on.
--   * bank_sheet_comment_resolutions: at most one per comment (its primary key). Insert only. A comment with a row here
--     is resolved.
--   * bank_sheet_decisions: a decision made on the review page, with the hash of the page inputs that the reviewer saw
--     (inputs_hash). Insert only. A trigger writes the bank_reviews row of the decision in the same statement and keeps
--     its id, so a page decision is never recorded without its hash. The freeze code (approvalProblems) refuses an
--     approval whose hash is not the hash of the current inputs: a word problem, scenario or region pack that a sheet
--     draws from can change without a new sheet revision.
--     level_version is bank_levels.updated_at as the server read it when it checked the hash. The trigger refuses the
--     decision (PT409) when the level has another version under the share lock of the level row, so a decision checked
--     against an old level state is never written, also when an edit and a freeze run between the check and the insert.
--     request_key is unique: a retry of the same decision (its answer was lost) cannot store a second decision.
--   * bank_levels: a direct update that changes the row but does not move updated_at forward now moves it forward
--     (bank_level_version_forward), as a direct edit of a child row already does (bank_touch_level_version). So a
--     direct edit of the level row (its name, place, config, region) also gives a new level version, and a page
--     decision checked against the old version is refused.
--   * Storage bucket bank-sheet-renders: the cached page images of the review, by input hash. Private, PNG only.
--   * Service-role only, like every bank table: RLS on, no policy, no grant to anon or authenticated, and only select and
--     insert for service_role (also where the default privileges of the schema grant more).

alter table public.bank_reviews drop constraint bank_reviews_decision_check;
alter table public.bank_reviews add constraint bank_reviews_decision_check
  check (decision in ('approved', 'changes_requested', 'rejected'));

create table public.bank_sheet_comments (
  id bigint generated always as identity primary key,
  level_id text not null references public.bank_levels (id),
  sheet_id text not null references public.bank_sheets (sheet_id),
  revision integer not null check (revision >= 1),
  seed smallint check (seed between 1 and 3),
  side text check (side in ('front', 'back')),
  author text not null check (char_length(author) between 1 and 200),
  body text not null check (char_length(body) between 1 and 4000),
  created_at timestamptz not null default now(),
  constraint bank_sheet_comments_place_check check ((seed is null) = (side is null))
);
create index bank_sheet_comments_sheet_idx on public.bank_sheet_comments (sheet_id, id);
create index bank_sheet_comments_level_idx on public.bank_sheet_comments (level_id, id);

create table public.bank_sheet_comment_resolutions (
  comment_id bigint primary key references public.bank_sheet_comments (id),
  resolved_by text not null check (char_length(resolved_by) between 1 and 200),
  resolved_at timestamptz not null default now()
);

-- review_id is set by the trigger, never by the writer; its check makes it required all the same.
create table public.bank_sheet_decisions (
  id bigint generated always as identity primary key,
  review_id bigint unique references public.bank_reviews (id) check (review_id is not null),
  level_id text not null references public.bank_levels (id),
  sheet_id text not null references public.bank_sheets (sheet_id),
  revision integer not null check (revision >= 1),
  reviewer text not null check (char_length(reviewer) between 1 and 200),
  decision text not null check (decision in ('approved', 'changes_requested', 'rejected')),
  comment text check (char_length(comment) <= 4000),
  inputs_hash text not null check (inputs_hash ~ '^[0-9a-f]{64}$'),
  level_version timestamptz not null,
  request_key uuid not null unique,
  created_at timestamptz not null default now()
);
create index bank_sheet_decisions_level_idx on public.bank_sheet_decisions (level_id, review_id);

-- A comment names the sheet's level and its current revision, and never a retired sheet. The level row is locked for
-- share first, in the order of bank_write_level (level row, then sheet rows). That lock is what orders a comment with
-- every edit of the sheet, because every edit also writes the level row: bank_write_level locks it for update first,
-- and a direct edit of a sheet moves the level version (bank_touch_level_version, in the same statement). So an edit in
-- flight either holds the level row (the comment waits, then reads the revision it wrote) or has not written it yet
-- (it waits for the comment, which commits on the revision that is current until then). The sheet row is read under
-- a key share lock: the lock that the foreign key check of the comment takes anyway. It keeps the row from going away
-- and does not wait for an update that keeps the key (every edit keeps the key and level: bank_require_new_revision).
-- So a direct sheet edit, which holds its sheet row and then waits for the level row, never waits on a comment that
-- waits on it.
create function public.bank_sheet_comment_current_revision()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  v_sheet record;
begin
  perform 1 from public.bank_levels where id = new.level_id for share;
  select s.level_id, s.revision, s.status into v_sheet from public.bank_sheets s where s.sheet_id = new.sheet_id for key share;
  if not found or v_sheet.level_id is distinct from new.level_id then
    raise exception 'bank sheet "%" is not a sheet of level %, so the comment is refused', new.sheet_id, new.level_id using errcode = 'PT409';
  end if;
  if v_sheet.status = 'retired' then
    raise exception 'bank sheet "%" is retired, so the comment is refused', new.sheet_id using errcode = 'PT409';
  end if;
  if v_sheet.revision <> new.revision then
    raise exception 'bank sheet "%" is at revision %, not revision %: reload the sheet and comment again', new.sheet_id, v_sheet.revision, new.revision
      using errcode = 'PT409';
  end if;
  return new;
end $$;

create trigger bank_sheet_comments_current_revision before insert on public.bank_sheet_comments
  for each row execute function public.bank_sheet_comment_current_revision();

-- The review of a page decision, in the same statement. The level row is locked first (for share, so it waits for an
-- edit in flight) and must still have the version that the hash was checked against. bank_review_current_revision (on
-- bank_reviews) then refuses a sheet that is retired, unknown or at another revision (PT409), so nothing is written then.
-- A second insert with the same request_key is refused first (23505), and the unique index refuses one that runs at the
-- same time; either way its review is taken back with it.
create function public.bank_sheet_decision_review()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  v_version timestamptz;
begin
  if exists (select 1 from public.bank_sheet_decisions d where d.request_key = new.request_key) then
    raise exception 'bank sheet decision request % is stored already', new.request_key using errcode = '23505';
  end if;
  select updated_at into v_version from public.bank_levels where id = new.level_id for share;
  if not found or v_version is distinct from new.level_version then
    raise exception 'bank level % changed after the pages of sheet "%" were checked: reload the sheet and decide again', new.level_id, new.sheet_id
      using errcode = 'PT409';
  end if;
  insert into public.bank_reviews (level_id, item_kind, item_key, revision, reviewer, decision, comment)
  values (new.level_id, 'sheet', new.sheet_id, new.revision, new.reviewer, new.decision, new.comment)
  returning id into new.review_id;
  return new;
end $$;

create trigger bank_sheet_decisions_review before insert on public.bank_sheet_decisions
  for each row execute function public.bank_sheet_decision_review();

-- A direct update of a level row that changes it moves updated_at forward when the writer did not: the version of the
-- optimistic checks (bank_write_level and bank_freeze_level compare it with the version read) and of a page decision
-- (bank_sheet_decision_review). bank_write_level and bank_touch_level_version always set a later updated_at, so they
-- are not changed; an update that changes nothing keeps its version. Only a later time counts as forward, so a direct
-- edit cannot set the version back to one that an old decision was checked against.
create function public.bank_level_version_forward()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.updated_at <= old.updated_at and to_jsonb(new) is distinct from to_jsonb(old) then
    new.updated_at := greatest(clock_timestamp(), old.updated_at + interval '1 microsecond');
  end if;
  return new;
end $$;

create trigger bank_levels_version_forward before update on public.bank_levels
  for each row execute function public.bank_level_version_forward();

-- Insert only, for every role: an update or delete (also one that matches no row) and a truncate are refused (55000).
create trigger bank_sheet_comments_refuse_statement before update or delete on public.bank_sheet_comments
  for each statement execute function public.bank_refuse_change();
create trigger bank_sheet_comments_no_truncate before truncate on public.bank_sheet_comments
  for each statement execute function public.bank_refuse_change();
create trigger bank_sheet_comment_resolutions_refuse_statement before update or delete on public.bank_sheet_comment_resolutions
  for each statement execute function public.bank_refuse_change();
create trigger bank_sheet_comment_resolutions_no_truncate before truncate on public.bank_sheet_comment_resolutions
  for each statement execute function public.bank_refuse_change();
create trigger bank_sheet_decisions_refuse_statement before update or delete on public.bank_sheet_decisions
  for each statement execute function public.bank_refuse_change();
create trigger bank_sheet_decisions_no_truncate before truncate on public.bank_sheet_decisions
  for each statement execute function public.bank_refuse_change();

alter table public.bank_sheet_comments enable row level security;
alter table public.bank_sheet_comment_resolutions enable row level security;
alter table public.bank_sheet_decisions enable row level security;
-- Supabase's default privileges give every new table to anon, authenticated and service_role: take all of it back, then
-- give service_role only what the page uses.
revoke all on public.bank_sheet_comments, public.bank_sheet_comment_resolutions, public.bank_sheet_decisions
  from public, anon, authenticated, service_role;
grant select, insert on public.bank_sheet_comments, public.bank_sheet_comment_resolutions, public.bank_sheet_decisions to service_role;
revoke all on function public.bank_sheet_comment_current_revision() from public, anon, authenticated;
grant execute on function public.bank_sheet_comment_current_revision() to service_role;
revoke all on function public.bank_sheet_decision_review() from public, anon, authenticated;
grant execute on function public.bank_sheet_decision_review() to service_role;
revoke all on function public.bank_level_version_forward() from public, anon, authenticated;
grant execute on function public.bank_level_version_forward() to service_role;

-- No policy on storage.objects for bank-sheet-renders: only service_role reads or writes its objects. The page shows
-- them through short signed links made after the admin check.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('bank-sheet-renders', 'bank-sheet-renders', false, 5242880, array['image/png'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
