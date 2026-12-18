-- compat: the existing service-only RPC keeps its arguments and boolean result.
-- An existing email/grade can retry when the site-wide cap would refuse a new entry.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '15s';

create or replace function public.join_assessment_waitlist(p_email text, p_grade integer, p_promo_code text default null)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  normalized_email text := lower(btrim(p_email));
begin
  perform pg_advisory_xact_lock(hashtextextended('assessment_waitlist', 0));

  perform 1 from public.assessment_waitlist
    where email = normalized_email and grade = p_grade
    for update;
  if found then
    update public.assessment_waitlist set promo_code = p_promo_code
      where email = normalized_email and grade = p_grade
        and promo_code is null and p_promo_code is not null;
    return true;
  end if;

  if (select count(*) from public.assessment_waitlist where created_at > now() - interval '1 hour') >= 120 then
    return false;
  end if;

  insert into public.assessment_waitlist (email, grade, promo_code)
  values (normalized_email, p_grade, p_promo_code);
  return true;
end $$;

commit;
