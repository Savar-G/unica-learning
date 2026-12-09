-- Separate from report waitlist joins. A parent can request an assessment update before a child or report exists.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '15s';

create table public.assessment_waitlist (
  email text not null check (length(email) between 3 and 254),
  grade integer not null check (grade between 3 and 12),
  created_at timestamptz not null default now(),
  promo_code text check (promo_code = 'STMATTHEWS'),
  primary key (email, grade)
);

create index assessment_waitlist_created_at_idx on public.assessment_waitlist (created_at);

alter table public.assessment_waitlist enable row level security;
revoke all on table public.assessment_waitlist from public, anon, authenticated, service_role;
grant select, delete on table public.assessment_waitlist to authenticated;

create policy "Admins read assessment waitlist"
  on public.assessment_waitlist for select to authenticated using ((select public.is_admin()));
create policy "Admins remove assessment waitlist entries"
  on public.assessment_waitlist for delete to authenticated using ((select public.is_admin()));

-- Like claim_contact_message, this serializes admissions across server instances. The list is the only record.
create function public.join_assessment_waitlist(p_email text, p_grade integer, p_promo_code text default null)
returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('assessment_waitlist', 0));
  if (select count(*) from public.assessment_waitlist where created_at > now() - interval '1 hour') >= 120 then
    return false;
  end if;

  insert into public.assessment_waitlist (email, grade, promo_code)
  values (lower(btrim(p_email)), p_grade, p_promo_code)
  on conflict (email, grade) do update set promo_code = excluded.promo_code
    where assessment_waitlist.promo_code is null and excluded.promo_code is not null;
  return true;
end $$;

revoke all on function public.join_assessment_waitlist(text, integer, text) from public, anon, authenticated;
grant execute on function public.join_assessment_waitlist(text, integer, text) to service_role;

commit;
