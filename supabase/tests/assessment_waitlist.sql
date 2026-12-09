-- Local PostgreSQL only. Apply both assessment waitlist migrations to an empty test database first.
begin;

set local role service_role;
do $$
begin
  for i in 1..120 loop
    assert public.join_assessment_waitlist(format('waitlist-%s@example.invalid', i), 7), 'each spot up to the cap is available';
  end loop;
  assert public.join_assessment_waitlist(' WAITLIST-120@example.invalid ', 7, 'STMATTHEWS'), 'a retry of the final join succeeds';
  assert public.join_assessment_waitlist('waitlist-120@example.invalid', 7), 'a retry needs no promo code';
  assert not public.join_assessment_waitlist('waitlist-121@example.invalid', 7), 'new addresses are still rate-limited';
  assert not public.join_assessment_waitlist('waitlist-120@example.invalid', 8), 'the same address in another grade uses a new spot';
end $$;

reset role;
do $$
begin
  assert (select count(*) from public.assessment_waitlist) = 120, 'retries do not create new rows';
  assert (select promo_code = 'STMATTHEWS' from public.assessment_waitlist
          where email = 'waitlist-120@example.invalid' and grade = 7), 'retries keep the promo code';
end $$;

rollback;
