-- Run as database owner after applying 20261207180000_card_offer_recheck.sql (UNI-360).
-- Every row is synthetic; the final PROBE_OK exception rolls the transaction back cleanly.
--
-- The lock itself needs two sessions. On local Postgres 17, by hand:
--   session A: begin; select public.record_report_card_v1(<card>, 'cus_probe', now(), 'one', 79.99, 'cs_a', null,
--              true, null, null, null, true, 'CA', 'BC');   -- holds parents FOR SHARE and the child row
--   session B: select public.update_child_region(<parent>, <child>, 'other', 'US', 'CA');  -- waits for A
--   session A: commit;   -- B then finishes; a later record with the old region answers 'changed'.
do $$
declare
  v_now timestamptz := now();
  v_parent uuid := gen_random_uuid();
  v_child uuid := gen_random_uuid();
  v_card uuid := gen_random_uuid();
  v_child2 uuid := gen_random_uuid();
  v_legacy uuid := gen_random_uuid();
  v_res jsonb;
  v_count integer;
begin
  insert into auth.users (id, email, email_confirmed_at) values (v_parent, v_parent || '@example.invalid', v_now);
  insert into public.parents (id, name, email) values (v_parent, 'Probe Parent', v_parent || '@example.invalid');
  insert into public.children (id, parent_id, first_name, grade, province, country, subdivision)
  values (v_child, v_parent, 'Probe', 4, 'BC', 'CA', 'BC');
  insert into public.card_setups (id, parent_id, child_id, plan, price, stripe_customer_id)
  values (v_card, v_parent, v_child, 'one', 79.99, 'cus_probe_' || v_card);
  -- A second child whose card was saved before card_saved_session existed (legacy: no session).
  insert into public.children (id, parent_id, first_name, grade, province, country, subdivision)
  values (v_child2, v_parent, 'Probe Two', 4, 'BC', 'CA', 'BC');
  insert into public.card_setups (id, parent_id, child_id, plan, price, stripe_customer_id, card_saved_at)
  values (v_legacy, v_parent, v_child2, 'one', 79.99, 'cus_probe_' || v_legacy, v_now - interval '30 days');

  -- 1. Another customer is no match.
  v_res := public.record_report_card_v1(v_card, 'cus_other', v_now, 'one', 79.99, 'cs_probe_0', null, true, null, null, null, true, 'CA', 'BC');
  if v_res->>'status' <> 'no_match' then raise exception 'expected no_match: %', v_res; end if;

  -- 2. The region the decision read is not the region now: nothing written.
  v_res := public.record_report_card_v1(v_card, 'cus_probe_' || v_card, v_now, 'one', 79.99, 'cs_probe_1', 'seti_1', true, null, null, null, true, 'US', 'other');
  if v_res->>'status' <> 'changed' then raise exception 'expected changed: %', v_res; end if;
  if (select card_saved_at from public.card_setups where id = v_card) is not null then raise exception 'changed must not record'; end if;

  -- 3. Not offered: refused, one alert per session even on retries.
  v_res := public.record_report_card_v1(v_card, 'cus_probe_' || v_card, v_now, 'one', 79.99, 'cs_probe_1', 'seti_1', false, 'no-price', null, null, true, 'CA', 'BC');
  if v_res->>'status' <> 'refused' or (v_res->>'alerted')::boolean is not true then raise exception 'expected refused alerted: %', v_res; end if;
  v_res := public.record_report_card_v1(v_card, 'cus_probe_' || v_card, v_now, 'one', 79.99, 'cs_probe_1', 'seti_1', false, 'no-price', null, null, true, 'CA', 'BC');
  if v_res->>'status' <> 'refused' or (v_res->>'alerted')::boolean is not false then raise exception 'expected refused not alerted: %', v_res; end if;
  select count(*) into v_count from public.card_setup_alerts where card_setup_id = v_card;
  if v_count <> 1 then raise exception 'expected one alert, found %', v_count; end if;
  if (select card_saved_at from public.card_setups where id = v_card) is not null then raise exception 'refused must not record'; end if;
  -- A session refused before stays refused when the report offers the plan again: the app removed its card.
  v_res := public.record_report_card_v1(v_card, 'cus_probe_' || v_card, v_now, 'one', 79.99, 'cs_probe_1', 'seti_1', true, null, null, null, true, 'CA', 'BC');
  if v_res->>'status' <> 'refused' or (v_res->>'alerted')::boolean is not false then raise exception 'expected refused again: %', v_res; end if;
  if (select card_saved_at from public.card_setups where id = v_card) is not null then raise exception 'a refused session must never record'; end if;

  -- 4. Offered: saved once, with its session; the same session again keeps the first record, even when it is not offered now.
  v_res := public.record_report_card_v1(v_card, 'cus_probe_' || v_card, v_now, 'one', 79.99, 'cs_probe_2', 'seti_2', true, null, null, null, true, 'CA', 'BC');
  if v_res->>'status' <> 'saved' or (v_res->>'recorded')::boolean is not true then raise exception 'expected saved recorded: %', v_res; end if;
  if (select card_saved_session from public.card_setups where id = v_card) is distinct from 'cs_probe_2' then raise exception 'expected the saving session'; end if;
  v_res := public.record_report_card_v1(v_card, 'cus_probe_' || v_card, v_now, 'one', 79.99, 'cs_probe_2', 'seti_2', false, 'no-price', null, null, true, 'US', 'other');
  if v_res->>'status' <> 'saved' or (v_res->>'recorded')::boolean is not false then raise exception 'expected saved kept: %', v_res; end if;

  -- 5. Another session on the saved row is checked on its own: not offered writes its alert and answers refused, and the
  --    row keeps the first card's mark; offered answers saved without a new record.
  v_res := public.record_report_card_v1(v_card, 'cus_probe_' || v_card, v_now, 'both', 139.99, 'cs_probe_3', null, false, 'no-price', null, null, true, 'CA', 'BC');
  if v_res->>'status' <> 'refused' or (v_res->>'alerted')::boolean is not true or (v_res->>'saved_before')::boolean is not true then
    raise exception 'expected refused second session: %', v_res;
  end if;
  if not exists (select 1 from public.card_setup_alerts where checkout_session_id = 'cs_probe_3') then raise exception 'expected the second session alert'; end if;
  if (select card_saved_session from public.card_setups where id = v_card) is distinct from 'cs_probe_2'
    or (select plan from public.card_setups where id = v_card) <> 'one' then raise exception 'the first record must stay'; end if;
  v_res := public.record_report_card_v1(v_card, 'cus_probe_' || v_card, v_now, 'both', 139.99, 'cs_probe_4', null, true, null, null, null, true, 'CA', 'BC');
  if v_res->>'status' <> 'saved' or (v_res->>'recorded')::boolean is not false or v_res->>'plan' <> 'one' then raise exception 'expected saved kept: %', v_res; end if;
  if not exists (select 1 from public.workbook_emails where card_setup_id = v_card and kind = 'welcome') then
    raise exception 'expected the welcome queued by the saved mark';
  end if;

  -- 6. A legacy saved row (no session kept): checked, never changed, and nothing to remove. Offered reads saved with no
  --    alert; not offered writes that session's alert and still reads saved, legacy_unverified.
  v_res := public.record_report_card_v1(v_legacy, 'cus_probe_' || v_legacy, v_now, 'one', 79.99, 'cs_probe_l1', null, true, null, null, null, true, 'CA', 'BC');
  if v_res->>'status' <> 'saved' or (v_res->>'recorded')::boolean is not false or (v_res->>'legacy_unverified')::boolean is not false then
    raise exception 'expected legacy saved: %', v_res;
  end if;
  if exists (select 1 from public.card_setup_alerts where card_setup_id = v_legacy) then raise exception 'an offered legacy session must not alert'; end if;
  v_res := public.record_report_card_v1(v_legacy, 'cus_probe_' || v_legacy, v_now, 'one', 79.99, 'cs_probe_l2', null, false, 'no-price', null, null, true, 'CA', 'BC');
  if v_res->>'status' <> 'saved' or (v_res->>'legacy_unverified')::boolean is not true then raise exception 'expected legacy unverified: %', v_res; end if;
  if not exists (select 1 from public.card_setup_alerts where checkout_session_id = 'cs_probe_l2' and card_setup_id = v_legacy) then
    raise exception 'expected the legacy session alert';
  end if;
  if (select card_saved_session from public.card_setups where id = v_legacy) is not null
    or (select card_saved_at from public.card_setups where id = v_legacy) <> v_now - interval '30 days' then
    raise exception 'a legacy row must not change';
  end if;
  v_res := public.record_report_card_v1(v_legacy, 'cus_probe_' || v_legacy, v_now, 'one', 79.99, 'cs_probe_l2', null, false, 'no-price', null, null, true, 'US', 'other');
  if v_res->>'status' <> 'changed' then raise exception 'expected legacy changed when the region differs: %', v_res; end if;

  -- 7. The plan cards of a customer: none for the probe customers.
  if public.report_card_methods_in_use_v1('cus_probe_' || v_card) <> '{}'::text[] then raise exception 'expected no plan cards'; end if;

  -- 8. Service-only table and admin-only functions.
  if has_table_privilege('authenticated', 'public.card_setup_alerts', 'select') or has_table_privilege('anon', 'public.card_setup_alerts', 'select') then
    raise exception 'card_setup_alerts must not be readable by clients';
  end if;
  if has_function_privilege('authenticated', 'public.record_report_card_v1(uuid, text, timestamptz, text, numeric, text, text, boolean, text, uuid, boolean, boolean, text, text)', 'execute') then
    raise exception 'record_report_card_v1 must be service-only';
  end if;
  if has_function_privilege('authenticated', 'public.report_card_methods_in_use_v1(text)', 'execute')
    or has_function_privilege('anon', 'public.report_card_methods_in_use_v1(text)', 'execute') then
    raise exception 'report_card_methods_in_use_v1 must be service-only';
  end if;

  raise exception 'PROBE_OK';
exception when others then
  if sqlerrm <> 'PROBE_OK' then raise; end if;
  raise notice 'card_offer_recheck probe passed';
end $$;
