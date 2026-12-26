begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- The currency of the amount a parent agreed to. It is fixed when the card is saved.
alter table public.card_setups add column currency text not null default 'CAD'
  constraint card_setups_currency_check check (currency in ('CAD', 'USD'));
alter table public.plan_checkout_terms add column currency text not null default 'CAD'
  constraint plan_checkout_terms_currency_check check (currency in ('CAD', 'USD'));

-- A saved card keeps its currency if the family moves. Until then the child's country decides.
create function public.child_plan_currency(p_child uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select currency from public.card_setups where child_id = p_child and card_saved_at is not null),
    (select case when country = 'US' then 'USD' else 'CAD' end from public.children where id = p_child),
    'CAD');
$$;
revoke all on function public.child_plan_currency(uuid) from public, anon, authenticated, service_role;

-- src/lib/site.ts holds the same amounts.
create function public.plan_list_cents(p_currency text, p_sibling boolean) returns integer
language sql immutable set search_path = '' as $$
  select case p_currency
    when 'USD' then case when p_sibling then 3999 else 5599 end
    when 'CAD' then case when p_sibling then 5999 else 7999 end end;
$$;
revoke all on function public.plan_list_cents(text, boolean) from public, anon, authenticated, service_role;

-- The parent can change the child's country while a card page is open. The page they finished decides.
create function public.keep_checkout_currency() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.card_saved_at is null then return new; end if;
  if old.card_saved_at is not null then
    new.currency := old.currency;
  else
    new.currency := coalesce((select currency from public.plan_checkout_terms
      where session_id = new.card_saved_session and card_setup_id = new.id), new.currency);
  end if;
  return new;
end $$;
revoke all on function public.keep_checkout_currency() from public, anon, authenticated, service_role;
create trigger keep_checkout_currency before update on public.card_setups
  for each row execute function public.keep_checkout_currency();

create or replace function public.family_plan_price(p_parent uuid,p_card uuid,p_agreed_cents integer) returns integer
language sql stable security definer set search_path='' as $$
  select least(p_agreed_cents,
    (select monthly_cents from public.child_plan_prices where parent_id=p_parent and child_id=c.child_id and not released),
    (select min(s.monthly_cents) from public.plan_starts s where s.parent_id=p_parent and s.card_setup_id=p_card and s.state in ('open','started','other')),
    public.plan_list_cents(public.child_plan_currency(c.child_id),coalesce((select first_child_id from public.family_plan_windows where parent_id=p_parent and not released),
      (select h.child_id from (
        select k.child_id,s.started_at from public.plan_starts s join public.card_setups k on k.id=s.card_setup_id
          where s.parent_id=p_parent and s.state in ('open','started','other')
        union all
        select child_id,event_at from public.child_plan_states where parent_id=p_parent and kind<>'not_started'
          and not exists(select 1 from public.plan_starts x join public.card_setups k on k.id=x.card_setup_id where k.child_id=child_plan_states.child_id and x.state in ('open','started','other'))
      ) h order by h.started_at,h.child_id limit 1),c.child_id)<>c.child_id))
  from public.card_setups c where c.id=p_card and c.parent_id=p_parent;
$$;

create or replace function public.family_plan_offer(p_parent uuid,p_child uuid,p_agreed_cents integer) returns jsonb
language sql stable security definer set search_path='' as $$
  with history as (
    select c.child_id,s.started_at,
      case when s.purpose='initial' then coalesce(s.first_charge_at,s.started_at+interval '720 hours') end ends_at,
      s.state in ('started','other') confirmed
    from public.plan_starts s join public.card_setups c on c.id=s.card_setup_id
    where s.parent_id=p_parent and s.state in ('open','started','other')
    union all
    select s.child_id,s.event_at,null,true from public.child_plan_states s
    where s.parent_id=p_parent and s.kind<>'not_started'
      and not exists(select 1 from public.plan_starts x join public.card_setups c on c.id=x.card_setup_id
        where x.parent_id=p_parent and c.child_id=s.child_id and x.state in ('open','started','other'))
  ), first_history as (
    select * from history order by started_at,child_id limit 1
  ), windows as (
    select w.first_child_id child_id,w.started_at,
      case when s.state='started' and s.purpose='initial' and s.first_charge_at is not null
        and not exists(select 1 from public.plan_starts x join public.card_setups k on k.id=x.card_setup_id
          where x.parent_id=p_parent and x.family_terms and k.child_id<>w.first_child_id and x.state in ('open','started','other'))
        then s.first_charge_at else w.ends_at end ends_at,
      w.confirmed or coalesce(s.state in ('started','other'),false) confirmed,0 priority
    from public.family_plan_windows w
    left join (public.plan_starts s join public.card_setups c on c.id=s.card_setup_id)
      on s.parent_id=w.parent_id and s.start_key=w.start_key and c.child_id=w.first_child_id
    where w.parent_id=p_parent and not w.released and coalesce(s.state<>'refused',true)
    union all select child_id,started_at,ends_at,confirmed,1 from first_history
  ), chosen as (
    select * from windows order by priority limit 1
  )
  select jsonb_build_object('monthly_cents',least(p_agreed_cents,
    coalesce((select round(price*100)::integer from public.card_setups where parent_id=p_parent and child_id=p_child
      and currency=public.child_plan_currency(p_child)),p_agreed_cents),
    coalesce((select monthly_cents from public.child_plan_prices where parent_id=p_parent and child_id=p_child and not released),p_agreed_cents),
    coalesce((select min(s.monthly_cents) from public.plan_starts s join public.card_setups c on c.id=s.card_setup_id
      where s.parent_id=p_parent and c.child_id=p_child and s.state in ('open','started','other')),p_agreed_cents),
    public.plan_list_cents(public.child_plan_currency(p_child),exists(select 1 from chosen where child_id<>p_child))),
    'window',case when not exists(select 1 from chosen) then 'new'
      when not (select confirmed from chosen) then 'unknown'
      when (select ends_at from chosen)>now() then 'open' else 'ended' end,
    'currency',public.child_plan_currency(p_child))
  where p_agreed_cents>0 and exists(select 1 from public.children where id=p_child and parent_id=p_parent);
$$;

create or replace function public.family_plan_offer_v2(p_parent uuid, p_child uuid, p_agreed_cents integer) returns jsonb
language sql stable security definer set search_path = '' as $$
  with history as (
    select c.child_id, s.started_at,
      case when s.purpose = 'initial' and not (s.family_terms and s.trial_end is null)
        then coalesce(s.first_charge_at, s.started_at + interval '720 hours') end ends_at,
      s.state in ('started', 'other') confirmed
    from public.plan_starts s join public.card_setups c on c.id = s.card_setup_id
    where s.parent_id = p_parent and s.state in ('open', 'started', 'other')
    union all
    select s.child_id, s.event_at, null, true from public.child_plan_states s
    where s.parent_id = p_parent and s.kind <> 'not_started'
      and not exists (select 1 from public.plan_starts x join public.card_setups c on c.id = x.card_setup_id
        where x.parent_id = p_parent and c.child_id = s.child_id and x.state in ('open', 'started', 'other'))
  ), first_history as (
    select * from history order by started_at, child_id limit 1
  ), windows as (
    select w.first_child_id child_id, w.started_at,
      case when w.ends_at is not null and s.state = 'started' and s.purpose = 'initial' and s.first_charge_at is not null
        and not (s.family_terms and s.trial_end is null)
        and not exists (select 1 from public.plan_starts x join public.card_setups k on k.id = x.card_setup_id
          where x.parent_id = p_parent and x.family_terms and k.child_id <> w.first_child_id and x.state in ('open', 'started', 'other'))
        then s.first_charge_at else w.ends_at end ends_at,
      w.confirmed or coalesce(s.state in ('started', 'other'), false) confirmed, 0 priority
    from public.family_plan_windows w
    left join (public.plan_starts s join public.card_setups c on c.id = s.card_setup_id)
      on s.parent_id = w.parent_id and s.start_key = w.start_key and c.child_id = w.first_child_id
    where w.parent_id = p_parent and not w.released and coalesce(s.state not in ('refused', 'team_ended'), true)
    union all select child_id, started_at, ends_at, confirmed, 1 from first_history
  ), chosen as (
    select * from windows order by priority limit 1
  ), answer as (
    select case
      when not exists (select 1 from chosen) then case when public.has_family_free_month(p_parent) then 'new' else 'none' end
      when not (select confirmed from chosen) then 'unknown'
      when public.child_free_month_owed(p_child) then 'own'
      when (select ends_at from chosen) > now() then 'open' else 'ended' end plan_window
  )
  select jsonb_build_object('monthly_cents', least(p_agreed_cents,
    coalesce((select round(price * 100)::integer from public.card_setups where parent_id = p_parent and child_id = p_child
      and currency = public.child_plan_currency(p_child)), p_agreed_cents),
    coalesce((select monthly_cents from public.child_plan_prices where parent_id = p_parent and child_id = p_child and not released), p_agreed_cents),
    coalesce((select min(s.monthly_cents) from public.plan_starts s join public.card_setups c on c.id = s.card_setup_id
      where s.parent_id = p_parent and c.child_id = p_child and s.state in ('open', 'started', 'other')), p_agreed_cents),
    public.plan_list_cents(public.child_plan_currency(p_child), exists (select 1 from chosen where child_id <> p_child))),
    'window', answer.plan_window,
    'ends_at', case when answer.plan_window = 'open' then (select ends_at from chosen) end,
    'currency', public.child_plan_currency(p_child))
  from answer
  where p_agreed_cents > 0 and exists (select 1 from public.children where id = p_child and parent_id = p_parent);
$$;

create or replace function public.record_plan_checkout_terms(p_card uuid, p_session text, p_agreed_cents integer, p_monthly_cents integer, p_window text, p_ends_at timestamptz default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  c record;
  offer jsonb;
begin
  select parent_id, child_id into c from public.card_setups where id = p_card;
  if not found then raise exception 'checkout_terms_no_card' using errcode = 'P0002'; end if;
  offer := public.tell_family_plan_offer(c.parent_id, c.child_id, p_agreed_cents);
  if (offer->>'monthly_cents')::integer is distinct from p_monthly_cents or offer->>'window' is distinct from p_window
    or (offer->>'ends_at')::timestamptz is distinct from p_ends_at then
    return false;
  end if;
  insert into public.plan_checkout_terms(session_id, card_setup_id, plan_window, monthly_cents, ends_at, currency)
  values (p_session, p_card, p_window, p_monthly_cents, p_ends_at, offer->>'currency')
  on conflict (session_id) do nothing;
  return found or exists (select 1 from public.plan_checkout_terms where session_id = p_session and card_setup_id = p_card
    and plan_window = p_window and monthly_cents = p_monthly_cents and ends_at is not distinct from p_ends_at
    and currency = offer->>'currency');
end $$;

create or replace function public.seed_family_plan_history(p_parent uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform public.reconcile_family_plan_reservations(p_parent);
  with history as (
    select s.parent_id,c.child_id,s.start_key,s.started_at,
      case when s.purpose='initial' then coalesce(s.first_charge_at-interval '720 hours',s.started_at) end trial_start,
      s.state in ('started','other') confirmed
    from public.plan_starts s join public.card_setups c on c.id=s.card_setup_id
    where s.parent_id=p_parent and s.state in ('open','started','other')
    union all
    select s.parent_id,s.child_id,'legacy-state:'||s.child_id,s.event_at,null,true
    from public.child_plan_states s where s.parent_id=p_parent and s.kind<>'not_started'
      and not exists(select 1 from public.plan_starts p join public.card_setups c on c.id=p.card_setup_id
        where c.child_id=s.child_id and p.state in ('open','started','other'))
  ), firsts as (
    select distinct on(parent_id) * from history order by parent_id,started_at,child_id,start_key
  )
  insert into public.family_plan_windows(parent_id,first_child_id,start_key,started_at,ends_at,confirmed)
  select parent_id,child_id,start_key,trial_start,trial_start+interval '720 hours',confirmed from firsts
  on conflict(parent_id) do update set first_child_id=excluded.first_child_id,start_key=excluded.start_key,
    started_at=excluded.started_at,ends_at=excluded.ends_at,confirmed=excluded.confirmed,released=false
  where public.family_plan_windows.released;

  insert into public.child_plan_prices(parent_id,child_id,monthly_cents,start_key,confirmed)
  select c.parent_id,c.child_id,
    least(coalesce((select min(p.monthly_cents) from public.plan_starts p where p.card_setup_id=c.id and p.state in ('open','started','other')),
      nullif(s.monthly_cents,0),round(c.price*100)::integer),public.plan_list_cents(public.child_plan_currency(c.child_id),w.first_child_id<>c.child_id)),
    coalesce((select p.start_key from public.plan_starts p where p.card_setup_id=c.id and p.state in ('open','started','other') order by p.started_at,p.generation limit 1),'legacy-state:'||c.child_id),
    exists(select 1 from public.plan_starts p where p.card_setup_id=c.id and p.state in ('started','other')) or coalesce(s.kind<>'not_started',false)
  from public.card_setups c join public.family_plan_windows w on w.parent_id=c.parent_id and not w.released
  left join public.child_plan_states s on s.child_id=c.child_id
  where c.parent_id=p_parent and (coalesce(s.kind<>'not_started',false) or exists(select 1 from public.plan_starts p where p.card_setup_id=c.id and p.state in ('open','started','other')))
  on conflict(parent_id,child_id) do update set monthly_cents=excluded.monthly_cents,start_key=excluded.start_key,confirmed=excluded.confirmed,released=false
  where public.child_plan_prices.released;
  -- A legacy caller could ignore the first migration's absolute end. Before any new sibling is admitted,
  -- align the family record with the first plan's actual, immutable first-charge receipt.
  update public.family_plan_windows w set started_at=s.first_charge_at-interval '720 hours',ends_at=s.first_charge_at
  from public.plan_starts s join public.card_setups c on c.id=s.card_setup_id
  where w.parent_id=p_parent and s.parent_id=p_parent and w.first_child_id=c.child_id and w.start_key=s.start_key
    and w.confirmed and not w.released and s.state='started' and s.purpose='initial' and s.first_charge_at is not null
    and w.ends_at is distinct from s.first_charge_at
    and not exists(select 1 from public.plan_starts x join public.card_setups k on k.id=x.card_setup_id
      where x.parent_id=p_parent and x.family_terms and k.child_id<>w.first_child_id and x.state in ('open','started','other'));

end $$;

create or replace function public.report_checkout_eligible(p_child uuid)
returns boolean language sql set search_path = '' as $$
  select exists (
    select 1 from public.children c join public.parents p on p.id = c.parent_id
    where c.id = p_child and p.deletion_requested_at is null
      and (c.country in ('CA','US') or (c.country is null and c.province in ('BC','AB','SK','MB','ON')))
      -- Pre-launch limit. Lift this with the R2 start write and publish_v2_workbook.
      and exists (select 1 from public.test_accounts t where t.parent_id = p.id)
  )
  and not exists (select 1 from public.child_deletions where child_id = p_child)
  and not exists (select 1 from public.workbooks where child_id = p_child and status <> 'voided')
  and not exists (select 1 from public.child_plan_states where child_id = p_child and kind not in ('not_started','ended'))
  and not exists (
    select 1 from public.plan_starts s join public.card_setups c on c.id = s.card_setup_id
    where c.child_id = p_child and s.state = 'open'
  )
  and not exists (
    select 1 from public.card_setups where child_id = p_child and card_saved_at is not null
      and checkout_version is distinct from 'v2'
  );
$$;

create or replace function public.admin_child_unit_cost_families()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not (select public.is_admin()) then raise exception 'admin only' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'parent_id', p.id, 'name', p.name, 'email', p.email, 'time_zone', p.time_zone, 'postal', p.postal,
      'is_test', p.id in (select t.parent_id from public.test_accounts t union select a.user_id from public.admin_users a),
      'children', (
        select jsonb_agg(jsonb_build_object(
          'id', c.id, 'first_name', c.first_name, 'created_at', c.created_at, 'province', c.province, 'country', c.country, 'subdivision', c.subdivision,
          'plan_kind', s.kind, 'monthly_cents', s.monthly_cents, 'ends_at', s.ends_at, 'ending_free', s.ending_free,
          'currency', public.child_plan_currency(c.id),
          'agreed_cents', (
            select ps.monthly_cents from public.card_setups cs join public.plan_starts ps on ps.card_setup_id = cs.id
            where cs.child_id = c.id and ps.state = 'started'
            order by ps.generation desc, ps.started_at desc limit 1
          )
        ) order by c.created_at, c.id)
        from public.children c left join public.child_plan_states s on s.child_id = c.id
        where c.parent_id = p.id
      )
    ) order by p.created_at, p.id)
    from public.parents p
    where exists (select 1 from public.children c where c.parent_id = p.id)
  ), '[]'::jsonb);
end $$;

create or replace function public.admin_ai_usage(p_from timestamptz, p_to timestamptz, p_with_tests boolean default false, p_cad_per_usd numeric default 1.40, p_day_starts timestamptz[] default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare cut_marking timestamptz; cut_explain timestamptz; result jsonb;
begin
  if not (select public.is_admin()) then raise exception 'admin only' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '400 days' then
    raise exception 'bad period';
  end if;
  if p_cad_per_usd is null or p_cad_per_usd <= 0 then p_cad_per_usd := 1.40; end if;
  if p_day_starts is not null and cardinality(p_day_starts) = 0 then raise exception 'p_day_starts is empty'; end if;
  -- Only live production receipts can establish the existing legacy transition.
  -- Backdated imports and independent tests do not replace unrelated production charges.
  select min(created_at) into cut_marking from public.ai_usage_events where feature = 'marking' and imported_at is null and usage_context not in ('practice', 'evaluation', 'test');
  select min(created_at) into cut_explain from public.ai_usage_events where feature = 'explain' and imported_at is null and usage_context not in ('practice', 'evaluation', 'test');

  with leftout as (
    select parent_id from public.test_accounts union select user_id from public.admin_users
  ),
  ledger as (
    select e.created_at, e.feature, e.provider, e.model, e.cost_usd, e.calls, e.parent_id, e.child_id, false as old, case when e.source_kind = 'maya_call' and exists (select 1 from public.maya_calls mc where mc.id::text = e.source_id and mc.kind = 'admin_test') then 'test' else e.usage_context end as usage_context, e.key_alias, e.key_id, e.cost_basis
    from public.ai_usage_events e where e.created_at >= p_from and e.created_at < p_to
  ),
  seen as (
    select distinct e.source_kind, e.source_id, e.feature from public.ai_usage_events e
    where e.source_id is not null and e.created_at >= p_from - interval '2 days' and e.created_at < p_to + interval '2 days'
  ),
  old_rows as (
    select c.created_at, case when c.kind = 'solve' then 'solve_check' else 'workbook' end as feature,
      case when c.provider = 'subscription' then 'subscription' else 'openrouter' end as provider,
      c.model, c.usd::numeric as cost_usd, greatest(coalesce(c.requests, 1), 1) as calls, c.parent_id, c.child_id, true as old, 'unknown'::text as usage_context, 'unknown'::text as key_alias, null::text as key_id, 'unknown'::text as cost_basis
    from public.workbook_run_ai_calls c
    where c.created_at >= p_from and c.created_at < p_to
      and not exists (select 1 from seen s where s.source_kind = 'workbook_run' and s.source_id = c.run_id::text
        and s.feature = case when c.kind = 'solve' then 'solve_check' else 'workbook' end)
    union all
    select m.created_at,
      case m.what when 'model' then 'maya' when 'review' then 'maya_review' when 'note' then 'maya_note' when 'profile' then 'child_profile' else 'maya_speech' end,
      case when m.what in ('speech_to_text', 'voice') then 'voice-provider' else 'openrouter' end, 'not recorded', m.cost_micros / 1000000.0 / p_cad_per_usd, 1, m.parent_id, m.child_id, true, case when exists (select 1 from public.maya_calls mc where mc.id = m.call_id and mc.kind = 'admin_test') then 'test' else 'unknown' end, 'unknown', null, 'estimate'
    from public.maya_spend m
    where m.created_at >= p_from and m.created_at < p_to and m.cost_micros is not null
      and (m.what in ('speech_to_text', 'voice')
        or m.call_id is null
        or not exists (select 1 from seen s where s.source_kind = 'maya_call' and s.source_id = m.call_id::text))
    union all
    select k.created_at, 'marking', 'openrouter', k.model, k.charged_micros / 1000000.0, 1, null::uuid, null::uuid, true, 'unknown', 'unknown', null, 'unknown'
    from public.scan_marking_spend k
    where k.created_at >= p_from and k.created_at < p_to and k.charged_micros is not null
      and (cut_marking is null or k.created_at < cut_marking)
    union all
    select x.created_at, 'explain', 'openrouter', x.model, x.charged_micros / 1000000.0, 1, null::uuid, null::uuid, true, 'unknown', 'unknown', null, 'unknown'
    from public.parent_explanation_spend x
    where x.created_at >= p_from and x.created_at < p_to and x.charged_micros is not null
      and (cut_explain is null or x.created_at < cut_explain)
  ),
  filtered as (
    select * from (select * from ledger union all select * from old_rows) a
    where p_with_tests or a.parent_id is null or a.parent_id not in (select parent_id from leftout)
  ),
  u as (
    select a.*, case
      when a.usage_context in ('practice', 'evaluation', 'test') then a.usage_context
      when a.parent_id in (select parent_id from leftout) then 'test-family'
      else a.usage_context end as context
    from filtered a
  ),
  dimensions as (
    select context, key_alias, key_id, feature, provider, model, cost_basis,
      parent_id, child_id, sum(cost_usd) as cost_usd, sum(calls) as calls,
      sum(calls) filter (where provider <> 'subscription' and cost_usd is null) as unpriced_calls
    from u group by 1,2,3,4,5,6,7,8,9
  ),
  by_context as (select context, sum(cost_usd) as cost_usd, sum(calls) as calls from u group by 1),
  by_key as (select key_alias, key_id, sum(cost_usd) as cost_usd, sum(calls) as calls from u group by 1,2),
  by_basis as (select cost_basis, sum(cost_usd) as cost_usd, sum(calls) as calls from u group by 1),
  lifetime_receipts as (
    -- Only identified provider receipts for the exact key can be matched to its account. No historical guesses.
    select key_id, sum(cost_usd) as cost_usd from public.ai_usage_events
    where provider = 'openrouter' and cost_basis = 'provider' and key_id is not null
      and generation_id is not null and created_at <= now()
    group by 1
  ),
  totals as (
    select coalesce(sum(cost_usd), 0) as cost_usd,
      coalesce(sum(cost_usd) filter (where not old), 0) as cost_ledger_usd,
      coalesce(sum(cost_usd) filter (where old), 0) as cost_history_usd,
      coalesce(sum(calls), 0) as calls,
      coalesce(sum(calls) filter (where provider = 'subscription'), 0) as subscription_calls,
      coalesce(sum(calls) filter (where provider <> 'subscription' and cost_usd is null), 0) as unpriced_calls
    from u
  ),
  daily as (
    -- The day of a call is the latest day start at or before it. The caller sends the day starts (the site's own
    -- Vancouver day rules, which a database time zone table may not match); with none, the database's Vancouver day.
    select case when p_day_starts is null then to_char(created_at at time zone 'America/Vancouver', 'YYYY-MM-DD')
      else to_char(coalesce((select max(s) from unnest(p_day_starts) s where s <= u.created_at), p_from) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') end as day,
      model, sum(cost_usd) as cost_usd, sum(calls) as calls
    from u group by 1, 2
  ),
  by_feature as (
    select feature, sum(cost_usd) as cost_usd, sum(calls) as calls from u group by 1
  ),
  by_model as (
    select model, min(provider) as provider, sum(cost_usd) as cost_usd, sum(calls) as calls from u group by 1
  ),
  fam as (
    select parent_id, sum(cost_usd) as cost_usd, sum(calls) as calls from u group by 1
  ),
  fam_top as (
    select distinct on (parent_id) parent_id, feature
    from (select parent_id, feature, sum(cost_usd) as c, sum(calls) as n from u group by 1, 2) t
    order by parent_id, c desc nulls last, n desc
  ),
  fam_rev as (
    select s.parent_id,
      sum(round(s.monthly_cents * case when public.child_plan_currency(s.child_id) = 'USD' then p_cad_per_usd else 1 end)) filter (where s.kind = 'paying' or (s.kind = 'ending' and s.ends_at > now())) as revenue_cents,
      bool_or(s.kind = 'free_month') as free_month
    from public.child_plan_states s group by 1
  ),
  families as (
    select f.parent_id, p.name, p.email,
      (select count(*) from public.children c where c.parent_id = f.parent_id) as children,
      f.cost_usd, f.calls, t.feature as top_feature, r.revenue_cents, coalesce(r.free_month, false) as free_month
    from fam f
    left join public.parents p on p.id = f.parent_id
    left join fam_top t on t.parent_id is not distinct from f.parent_id
    left join fam_rev r on r.parent_id = f.parent_id
    order by f.cost_usd desc nulls last, f.calls desc
    limit 200
  )
  select jsonb_build_object(
    'dimensions_version', 1,
    'dimensions', coalesce((select jsonb_agg(to_jsonb(d)) from (select d.*, p.name as parent_name, p.email as parent_email, c.first_name as child_name from dimensions d left join public.parents p on p.id=d.parent_id left join public.children c on c.id=d.child_id order by d.cost_usd desc nulls last, d.parent_id, d.child_id, d.feature, d.model, d.context, d.key_alias, d.key_id, d.provider, d.cost_basis limit 5000) d), '[]'),
    'dimensions_more', (select count(*) > 5000 from dimensions),
    'by_context', coalesce((select jsonb_agg(to_jsonb(d)) from by_context d), '[]'),
    'by_key', coalesce((select jsonb_agg(to_jsonb(d)) from by_key d), '[]'),
    'by_basis', coalesce((select jsonb_agg(to_jsonb(d)) from by_basis d), '[]'),
    'lifetime_receipts', coalesce((select jsonb_agg(to_jsonb(d)) from lifetime_receipts d), '[]'),
    'totals', (select to_jsonb(totals) from totals),
    'daily', coalesce((select jsonb_agg(to_jsonb(d) order by d.day, d.model) from daily d), '[]'),
    'by_feature', coalesce((select jsonb_agg(to_jsonb(b) order by b.cost_usd desc nulls last, b.calls desc) from by_feature b), '[]'),
    'by_model', coalesce((select jsonb_agg(to_jsonb(b) order by b.cost_usd desc nulls last, b.calls desc) from by_model b), '[]'),
    'families', coalesce((select jsonb_agg(to_jsonb(f) order by f.cost_usd desc nulls last, f.calls desc) from families f), '[]')
  ) into result;
  return result;
end $$;

commit;
