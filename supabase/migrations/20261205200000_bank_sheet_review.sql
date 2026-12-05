-- UNI-268 (B8): the sheet review page (docs/workbook-v2-sheet-review.md). Additive only.
--   * bank_reviews.decision also takes 'changes_requested' ("Ask for changes"). Every widened value keeps every row
--     valid. The freeze counts only a latest review of 'approved' (latest.decision is distinct from 'approved' in
--     bank_freeze_level), so a request for changes holds a sheet back as a rejection does, and no freeze function changes.
--   * bank_sheet_comments: one comment on one revision of a sheet, and on one seed and side when the reviewer picks
--     them. Insert only. A comment is written on the current revision (a trigger checks it under a share lock of the
--     sheet row) and stays on the sheet for every later revision: the page shows the revision it was written on.
--   * bank_sheet_comment_resolutions: at most one per comment (its primary key). Insert only. A comment with a row here
--     is resolved.
--   * Storage bucket bank-sheet-renders: the cached page images of the review, by input hash. Private, PNG only.
--   * Service-role only, like every bank table: RLS on, no policy, no grant to anon or authenticated.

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
  created_at timestamptz not null default now()
);
create index bank_sheet_comments_sheet_idx on public.bank_sheet_comments (sheet_id, id);
create index bank_sheet_comments_level_idx on public.bank_sheet_comments (level_id, id);

create table public.bank_sheet_comment_resolutions (
  comment_id bigint primary key references public.bank_sheet_comments (id),
  resolved_by text not null check (char_length(resolved_by) between 1 and 200),
  resolved_at timestamptz not null default now()
);

-- A comment names the sheet's level and its current revision, and never a retired sheet. The share lock waits for an
-- edit of the sheet in flight, so a comment is never written on a revision that has just been replaced.
create function public.bank_sheet_comment_current_revision()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  v_sheet record;
begin
  select s.level_id, s.revision, s.status into v_sheet from public.bank_sheets s where s.sheet_id = new.sheet_id for share;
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

-- Insert only, for every role: an update or delete (also one that matches no row) and a truncate are refused (55000).
create trigger bank_sheet_comments_refuse_statement before update or delete on public.bank_sheet_comments
  for each statement execute function public.bank_refuse_change();
create trigger bank_sheet_comments_no_truncate before truncate on public.bank_sheet_comments
  for each statement execute function public.bank_refuse_change();
create trigger bank_sheet_comment_resolutions_refuse_statement before update or delete on public.bank_sheet_comment_resolutions
  for each statement execute function public.bank_refuse_change();
create trigger bank_sheet_comment_resolutions_no_truncate before truncate on public.bank_sheet_comment_resolutions
  for each statement execute function public.bank_refuse_change();

alter table public.bank_sheet_comments enable row level security;
alter table public.bank_sheet_comment_resolutions enable row level security;
revoke all on public.bank_sheet_comments, public.bank_sheet_comment_resolutions from public, anon, authenticated;
grant select, insert on public.bank_sheet_comments, public.bank_sheet_comment_resolutions to service_role;
revoke all on function public.bank_sheet_comment_current_revision() from public, anon, authenticated;
grant execute on function public.bank_sheet_comment_current_revision() to service_role;

-- No policy on storage.objects for bank-sheet-renders: only service_role reads or writes its objects. The page shows
-- them through short signed links made after the admin check.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('bank-sheet-renders', 'bank-sheet-renders', false, 5242880, array['image/png'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
