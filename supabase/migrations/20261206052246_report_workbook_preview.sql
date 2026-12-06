-- One background build for a particular set of Workbook 1 inputs.
create table public.report_workbook_previews (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references public.assessment_v2_attempts (id) on delete cascade,
  parent_id uuid not null,
  child_id uuid not null,
  input_key text not null,
  queued_at timestamptz not null default clock_timestamp(),
  claimed_at timestamptz,
  failed_at timestamptz,
  superseded_at timestamptz,
  images jsonb,
  foreign key (child_id, parent_id) references public.children (id, parent_id) on delete cascade
);

create unique index report_workbook_previews_current_idx on public.report_workbook_previews (attempt_id) where superseded_at is null;
-- Plain indexes for the attempt and child cascades. The partial index above cannot serve a delete.
create index report_workbook_previews_attempt_idx on public.report_workbook_previews (attempt_id);
create index report_workbook_previews_child_idx on public.report_workbook_previews (child_id);
-- Keep the rolling limit when a child or an attempt is deleted.
create table public.report_workbook_preview_admissions (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid not null references public.parents(id) on delete cascade,
  attempt_id uuid not null,
  queued_at timestamptz not null default clock_timestamp()
);
create index report_workbook_preview_admissions_parent_idx on public.report_workbook_preview_admissions (parent_id, queued_at);
create index report_workbook_preview_admissions_attempt_idx on public.report_workbook_preview_admissions (parent_id, attempt_id, queued_at);
alter table public.report_workbook_preview_admissions enable row level security;
revoke all on table public.report_workbook_preview_admissions from public, anon, authenticated;
grant select, insert, delete on table public.report_workbook_preview_admissions to service_role;
create trigger fence_family_write before insert on public.report_workbook_preview_admissions
  for each row execute function public.fence_family_write();
alter table public.report_workbook_previews enable row level security;
revoke all on table public.report_workbook_previews from public, anon, authenticated;
grant select, insert, update on table public.report_workbook_previews to service_role;
create trigger fence_family_write before insert or update on public.report_workbook_previews
  for each row execute function public.fence_family_write();
create trigger fence_child_delete_write before insert or update on public.report_workbook_previews
  for each row execute function public.fence_child_delete_write();

-- Serialize admission per account, including requests for different children. The parent lock comes first and the
-- attempt row lock second: the order family and child deletion and claim_report_workbook_1_plan use.
-- The rolling limit counts a first preview for an attempt. A new input for an attempt that already had a preview
-- (a new snapshot or engine version, or a retry after a failure) never uses another slot. A failed set is retried
-- after 15 minutes, so one render timeout does not lock the input and a retry loop cannot run on every page view.
create function public.queue_report_workbook_preview(p_attempt uuid, p_parent uuid, p_child uuid, p_input_key text, p_plan jsonb)
returns uuid language plpgsql set search_path = '' as $$
declare
  queued uuid;
  failed timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_parent::text, 52843));
  perform public.assert_family_writable(p_parent);
  perform 1 from public.assessment_v2_attempts
    where id = p_attempt and parent_id = p_parent and child_id = p_child and status = 'completed'
      and not report_only and result->>'status' in ('placed', 'early-sign') and workbook_1_plan = p_plan
    for no key update;
  if not found then return null; end if;
  select id into queued from public.report_workbook_previews
    where attempt_id = p_attempt and parent_id = p_parent and input_key = p_input_key and superseded_at is null
      and failed_at is null;
  if found then return queued; end if;
  -- A failed set for this input waits out the retry delay; the update below replaces it.
  select max(failed_at) into failed from public.report_workbook_previews
    where attempt_id = p_attempt and parent_id = p_parent and input_key = p_input_key and superseded_at is null;
  if failed is not null and failed > clock_timestamp() - interval '15 minutes' then return null; end if;

  delete from public.report_workbook_preview_admissions
    where parent_id = p_parent and queued_at <= clock_timestamp() - interval '30 days';
  perform 1 from public.report_workbook_preview_admissions where parent_id = p_parent and attempt_id = p_attempt;
  if not found then
    if (select count(*) from public.report_workbook_preview_admissions where parent_id = p_parent) >= 3
      then return null;
    end if;
    insert into public.report_workbook_preview_admissions (parent_id, attempt_id) values (p_parent, p_attempt);
  end if;
  -- Retain old rows. A stale or failed set no longer has images to serve.
  update public.report_workbook_previews set images = null, superseded_at = clock_timestamp()
    where attempt_id = p_attempt and parent_id = p_parent and superseded_at is null;
  insert into public.report_workbook_previews (attempt_id, parent_id, child_id, input_key)
    values (p_attempt, p_parent, p_child, p_input_key) returning id into queued;
  return queued;
end;
$$;

create function public.claim_report_workbook_preview(p_id uuid)
returns timestamptz language sql set search_path = '' as $$
  update public.report_workbook_previews set claimed_at = clock_timestamp()
    where id = p_id and images is null and failed_at is null and superseded_at is null
      and (claimed_at is null or claimed_at <= clock_timestamp() - interval '6 minutes')
    returning claimed_at;
$$;

create function public.read_report_workbook_preview_page(p_id uuid, p_parent uuid, p_input_key text, p_page integer)
returns text language sql stable set search_path = '' as $$
  select images->p_page->>'image' from public.report_workbook_previews
    where id = p_id and parent_id = p_parent and input_key = p_input_key
      and p_page >= 0 and failed_at is null and superseded_at is null;
$$;

revoke all on function public.queue_report_workbook_preview(uuid, uuid, uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.claim_report_workbook_preview(uuid) from public, anon, authenticated;
revoke all on function public.read_report_workbook_preview_page(uuid, uuid, text, integer) from public, anon, authenticated;
grant execute on function public.queue_report_workbook_preview(uuid, uuid, uuid, text, jsonb) to service_role;
grant execute on function public.claim_report_workbook_preview(uuid) to service_role;
grant execute on function public.read_report_workbook_preview_page(uuid, uuid, text, integer) to service_role;
