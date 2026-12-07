-- UNI-361: the family time zone fallback uses the oldest child's country and subdivision (UNI-346), not the v1 province.
-- With no saved browser zone and no postal code, public._maya_family_window read the oldest child's children.province.
-- A Quebec child, any other province or territory outside BC/AB/SK/MB/ON, and every US state are stored as 'other', so
-- the weekly Maya reset fell back to Pacific: three hours late for Quebec. Precedence now matches familyZone in
-- src/lib/family-time.ts: saved zone, postal code, country + subdivision, legacy province, then America/Vancouver.
--
-- The three JSON readers of the same oldest child also return its country and subdivision, so every TypeScript zone
-- lookup that pairs with this window (plan pause admission compares its quoted day with _maya_family_window) agrees.
--
-- compat: every function keeps its exact signature, return type, language, volatility, SECURITY DEFINER,
-- search_path = '', error codes and privileges (restated below), so live origin/main callers are unaffected.
-- _maya_family_window returns the same (period date, period_start timestamptz) columns and raises the same
-- maya_minute_family_missing (55000); only families with no saved zone, no postal code and a non-null child region
-- get a different (correct) zone. plan_control_context, admin_customer_children and admin_child_unit_cost_families
-- only add the 'country' and 'subdivision' keys to their JSON; origin/main parsers read named keys and ignore extra ones.
-- admit_plan_pause judges each quote by the rule that built it. A quote whose location carries 'country' and
-- 'subdivision' (this app) is checked against the region window and family || province || country || subdivision.
-- A quote with only timeZone, postal and province (origin/main, live while this migration applies first) is checked
-- against the legacy province window and family || province, exactly as before, so its "today" and targetNumber
-- still agree with SQL. Both rules share one private body, public._maya_family_window_for. No data changes.
-- Lock order (supabase/migrations/LOCK_ORDER.md): parents FOR SHARE (rank 3), then children FOR SHARE (rank 6).
-- Function bodies are copied from 20261102164821_maya_window_zones.sql, 20261105234500_plan_controls.sql,
-- 20261117040357_customer_activity.sql and 20261115033838_admin_child_unit_cost_newest_start.sql, changed only as noted.

-- Private. p_use_subdivision = false is the pre-UNI-361 rule (saved zone, postal code, v1 province, Pacific).
create or replace function public._maya_family_window_for(p_parent uuid, p_kind text, p_at timestamptz, p_use_subdivision boolean)
returns table (period date, period_start timestamptz)
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_zone text; v_postal text; v_province text; v_country text; v_subdivision text;
  v_postal_zones constant jsonb := '{
  "X0A0V0": "America/Resolute",
  "X0A0A2": "America/Resolute",
  "X0A0G0": "Etc/GMT+6",
  "X0C0C0": "America/Atikokan",
  "X0C0A2": "America/Atikokan",
  "A0K1N0": "America/Goose_Bay",
  "A0K0B5": "America/Goose_Bay",
  "A0K1V0": "America/Goose_Bay",
  "G0C2R0": "America/Halifax",
  "G0G1C0": "America/Blanc-Sablon",
  "G0G1E0": "America/Blanc-Sablon",
  "G0G1G0": "America/Blanc-Sablon",
  "G0G1M0": "America/Blanc-Sablon",
  "G0G1N0": "America/Blanc-Sablon",
  "G0G1S0": "America/Blanc-Sablon",
  "G0G1T0": "America/Blanc-Sablon",
  "G0G1W0": "America/Blanc-Sablon",
  "G0G1Z0": "America/Blanc-Sablon",
  "G0G2C0": "America/Blanc-Sablon",
  "G0G2G0": "America/Blanc-Sablon",
  "G0G2P0": "America/Blanc-Sablon",
  "G0G2R0": "America/Blanc-Sablon",
  "G0G2W0": "America/Blanc-Sablon",
  "G0G0B5": "America/Blanc-Sablon",
  "G0G0C7": "America/Blanc-Sablon",
  "G0G0A6": "America/Blanc-Sablon",
  "G0G0B3": "America/Blanc-Sablon",
  "G0G0A2": "America/Blanc-Sablon",
  "G0G0A3": "America/Blanc-Sablon",
  "G0G0C8": "America/Blanc-Sablon",
  "P0T1C0": "America/Atikokan",
  "P0V3A0": "America/Atikokan",
  "P0V2H0": "America/Atikokan",
  "P0T1T0": "America/Winnipeg",
  "P0V1G0": "America/Chicago",
  "P0V1B0": "America/Chicago",
  "P0V0C2": "America/Chicago",
  "P0V1Y0": "America/Chicago",
  "P0V0A1": "America/Chicago",
  "P0V1Z0": "America/Chicago",
  "P0V2Z0": "America/Chicago",
  "P0V0C4": "America/Chicago",
  "P0V1W0": "America/Toronto",
  "P0V0B8": "America/Toronto",
  "S0P0A0": "America/Winnipeg",
  "S0P0B0": "America/Winnipeg",
  "S0M1H0": "America/Edmonton",
  "S0M1M0": "America/Edmonton",
  "S0M1R0": "America/Edmonton",
  "S0M1P0": "America/Edmonton",
  "S0M2C0": "America/Edmonton",
  "V0C1H0": "America/Dawson_Creek",
  "V0C1J0": "America/Dawson_Creek",
  "V0C1V0": "America/Dawson_Creek",
  "V0C1X0": "America/Dawson_Creek",
  "V0C2C0": "America/Dawson_Creek",
  "V0C2K0": "America/Dawson_Creek",
  "V0C2L0": "America/Dawson_Creek",
  "V0C2W0": "America/Dawson_Creek",
  "V0C1R0": "America/Fort_Nelson",
  "V0C1L0": "America/Vancouver",
  "V0B1E0": "America/Creston",
  "V0B1S0": "America/Creston",
  "V0B1X0": "America/Creston",
  "V0B2B0": "America/Creston",
  "V0B1A1": "America/Creston",
  "V0B1A2": "America/Creston",
  "V0B1A3": "America/Creston",
  "V0B1A4": "America/Creston",
  "V0B1C1": "America/Creston",
  "V0B1V0": "America/Creston",
  "V0B1V1": "America/Creston",
  "V0B1W1": "America/Creston",
  "V0B2N1": "America/Creston",
  "V0B2N2": "America/Creston",
  "V0B1A0": "America/Creston",
  "V0B1C0": "America/Creston",
  "V0B1G0": "America/Creston",
  "V0B1G2": "America/Creston",
  "V0B1G3": "America/Creston",
  "V0B1G4": "America/Creston",
  "V0B1G5": "America/Creston",
  "V0B1G6": "America/Creston",
  "V0B1G7": "America/Creston",
  "V0B1G8": "America/Creston",
  "V0B1K0": "America/Creston",
  "V0B1W0": "America/Creston",
  "V0B2C0": "America/Creston",
  "V0B2N0": "America/Creston",
  "V0B2P0": "America/Creston",
  "V0B1G1": "America/Creston",
  "V0B1G9": "America/Creston",
  "A0P": "America/Goose_Bay",
  "A0R": "America/Goose_Bay",
  "A2V": "America/Goose_Bay",
  "G4T": "America/Halifax",
  "P0V": "America/Winnipeg",
  "P0W": "America/Winnipeg",
  "P0X": "America/Winnipeg",
  "P0Y": "America/Winnipeg",
  "P8N": "America/Winnipeg",
  "P8T": "America/Winnipeg",
  "P9A": "America/Winnipeg",
  "P9N": "America/Winnipeg",
  "S9V": "America/Edmonton",
  "V0A": "America/Edmonton",
  "V0B": "America/Edmonton",
  "V1A": "America/Edmonton",
  "V1C": "America/Edmonton",
  "V0C": "America/Dawson_Creek",
  "V1G": "America/Dawson_Creek",
  "V1J": "America/Dawson_Creek",
  "X0A": "America/Iqaluit",
  "X0B": "America/Cambridge_Bay",
  "X0C": "America/Rankin_Inlet",
  "X0E": "America/Inuvik",
  "A": "America/St_Johns",
  "B": "America/Halifax",
  "C": "America/Halifax",
  "E": "America/Moncton",
  "G": "America/Toronto",
  "H": "America/Toronto",
  "J": "America/Toronto",
  "K": "America/Toronto",
  "L": "America/Toronto",
  "M": "America/Toronto",
  "N": "America/Toronto",
  "P": "America/Toronto",
  "R": "America/Winnipeg",
  "S": "America/Regina",
  "T": "America/Edmonton",
  "V": "America/Vancouver",
  "X": "America/Yellowknife",
  "Y": "America/Whitehorse"
}'::jsonb;
  v_province_zones constant jsonb := '{"NL":"America/St_Johns","NS":"America/Halifax","PE":"America/Halifax","NB":"America/Moncton","QC":"America/Toronto","ON":"America/Toronto","MB":"America/Winnipeg","SK":"America/Regina","AB":"America/Edmonton","BC":"America/Vancouver","NT":"America/Yellowknife","NU":"America/Iqaluit","YT":"America/Whitehorse"}'::jsonb;
  -- UNI-361: US_STATE_ZONES in src/lib/canada-postal-zones.ts. A country 'US' + subdivision 'CA' is California, not Canada.
  v_us_state_zones constant jsonb := '{"CT":"America/New_York","DE":"America/New_York","DC":"America/New_York","FL":"America/New_York","GA":"America/New_York","IN":"America/New_York","KY":"America/New_York","ME":"America/New_York","MD":"America/New_York","MA":"America/New_York","MI":"America/New_York","NH":"America/New_York","NJ":"America/New_York","NY":"America/New_York","NC":"America/New_York","OH":"America/New_York","PA":"America/New_York","RI":"America/New_York","SC":"America/New_York","VT":"America/New_York","VA":"America/New_York","WV":"America/New_York","AL":"America/Chicago","AR":"America/Chicago","IL":"America/Chicago","IA":"America/Chicago","KS":"America/Chicago","LA":"America/Chicago","MN":"America/Chicago","MS":"America/Chicago","MO":"America/Chicago","NE":"America/Chicago","ND":"America/Chicago","OK":"America/Chicago","SD":"America/Chicago","TN":"America/Chicago","TX":"America/Chicago","WI":"America/Chicago","CO":"America/Denver","ID":"America/Denver","MT":"America/Denver","NM":"America/Denver","UT":"America/Denver","WY":"America/Denver","AZ":"America/Phoenix","CA":"America/Los_Angeles","NV":"America/Los_Angeles","OR":"America/Los_Angeles","WA":"America/Los_Angeles","AK":"America/Anchorage","HI":"Pacific/Honolulu"}'::jsonb;
begin
  select p.time_zone, regexp_replace(upper(coalesce(p.postal, '')), '[[:space:]]', '', 'g')
    into v_zone, v_postal from public.parents p where p.id = p_parent for share;
  if not found then raise exception 'maya_minute_family_missing' using errcode = '55000'; end if;
  v_zone := public._maya_normalize_zone(v_zone);
  if v_zone is null then
    if v_postal ~ '^[ABCEGHJ-NPRSTVXY][0-9][ABCEGHJ-NPRSTVWXYZ][0-9][ABCEGHJ-NPRSTVWXYZ][0-9]$' then
      v_zone := coalesce(v_postal_zones->>v_postal, v_postal_zones->>left(v_postal, 3), v_postal_zones->>left(v_postal, 1));
    end if;
    if v_zone is null then
      -- UNI-361: the oldest child's country and subdivision (UNI-346), then its v1 province, then Pacific.
      -- A Quebec or US child has province 'other', which has no zone; regionZone in src/lib/canada-postal-zones.ts.
      select upper(trim(c.country)), upper(trim(c.subdivision)), c.province
        into v_country, v_subdivision, v_province
        from public.children c
       where c.parent_id = p_parent
       order by c.created_at, c.id
       limit 1
       for share;
      v_zone := coalesce(
        case
          when not p_use_subdivision then null
          when v_country = 'CA' then v_province_zones->>v_subdivision
          when v_country = 'US' then v_us_state_zones->>v_subdivision
          else null
        end,
        v_province_zones->>v_province,
        'America/Vancouver'
      );
    end if;
  end if;
  return query select * from public._maya_period_window(v_zone, p_kind, p_at);
end $$;
revoke all on function public._maya_family_window_for(uuid, text, timestamptz, boolean) from public, anon, authenticated, service_role;

create or replace function public._maya_family_window(p_parent uuid, p_kind text, p_at timestamptz)
returns table (period date, period_start timestamptz)
language plpgsql volatile security definer set search_path = '' as $$
begin
  return query select * from public._maya_family_window_for(p_parent, p_kind, p_at, true);
end $$;
revoke all on function public._maya_family_window(uuid, text, timestamptz) from public, anon, authenticated, service_role;

create or replace function public.plan_control_context(p_parent uuid,p_card uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c uuid; b record; d timestamptz;
begin
  select child_id into c from public.card_setups where id=p_card and parent_id=p_parent;
  if not found then return null; end if;
  if exists(select 1 from public.child_deletions where child_id=c)
    or exists(select 1 from public.parents where id=p_parent and deletion_requested_at is not null) then return null; end if;
  select id,number,shipped_at into b from public.workbooks where child_id=c and status='shipped' order by number desc limit 1;
  if b.id is not null then
    select coalesce((select x.delivered_at from public.workbook_delivery_corrections x where x.workbook_id=b.id order by x.audit_id desc limit 1),r.delivered_at)
      into d from public.workbook_delivery_receipts r where r.workbook_id=b.id;
  end if;
  return jsonb_build_object(
    'pendingKind',coalesce((select kind from public.plan_control_operations where child_id=c and state='open' limit 1),
      (select case when purpose='restart' then 'restart' else 'start' end from public.plan_starts where card_setup_id=p_card and state='open' limit 1)),
    'child',c,'revision',(select revision from public.child_plan_controls where child_id=c),
    'cancelled',coalesce((select cancelled from public.child_plan_controls where child_id=c),false),
    'family',(select jsonb_build_object('timeZone',time_zone,'postal',postal) from public.parents where id=p_parent),
    'province',(select province from public.children where parent_id=p_parent order by created_at,id limit 1),
    'country',(select country from public.children where parent_id=p_parent order by created_at,id limit 1),
    'subdivision',(select subdivision from public.children where parent_id=p_parent order by created_at,id limit 1),
    'firstDelivered',exists(select 1 from public.workbook_delivery_receipts where child_id=c),
    'book',case when b.id is null then null else jsonb_build_object('id',b.id,'number',b.number,'shippedAt',b.shipped_at,'deliveredAt',d) end,
    'pauses',coalesce((select jsonb_agg(jsonb_build_object('year',allowance_year,'weeks',weeks,'targetNumber',target_number,'quote',quote,'state',state,'token',token,'retired',mailing_retired_at is not null) order by created_at,id) from public.plan_control_operations where child_id=c and kind='pause' and state<>'refused'),'[]'::jsonb),
    'blocked',exists(select 1 from public.plan_control_operations where child_id=c and state='open')
      or exists(select 1 from public.plan_starts where card_setup_id=p_card and state='open')
  );
end $$;
revoke all on function public.plan_control_context(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.plan_control_context(uuid,uuid) to service_role;

-- compat: same signature, SECURITY DEFINER, search_path and grants. The body is 20261105234500_plan_controls.sql's,
-- except that today, shipped and the expected location follow the rule the quote was built with. A location with
-- both 'country' and 'subdivision' keys comes from this app (familyZone with the child's region). A location without
-- them comes from origin/main, which still quotes with the v1 province while this migration applies first, so it is
-- judged by that legacy window and location; otherwise its targetNumber could disagree near the shipped + 9 edge.
create or replace function public.admit_plan_pause(p_parent uuid,p_card uuid,p_token text,p_quote jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c uuid; o public.plan_control_operations; ctx jsonb; today date; shipped date; y int; used int; w int; target int; v_has_region boolean;
begin
  c:=public.plan_control_owner(p_parent,p_card);
  if c is null then return null; end if;
  select * into o from public.plan_control_operations where card_setup_id=p_card and kind='pause' and token=p_token;
  if found then return jsonb_build_object('id',o.id,'state',o.state,'quote',o.quote,'send',false); end if;
  ctx:=public.plan_control_context(p_parent,p_card);
  if (ctx->>'blocked')::boolean or (ctx->>'cancelled')::boolean or not (ctx->>'firstDelivered')::boolean then return null; end if;
  v_has_region:=coalesce(jsonb_typeof(p_quote->'location')='object' and (p_quote->'location') ? 'country' and (p_quote->'location') ? 'subdivision',false);
  select period into today from public._maya_family_window_for(p_parent,'day',clock_timestamp(),v_has_region);
  select period into shipped from public._maya_family_window_for(p_parent,'day',(ctx->'book'->>'shippedAt')::timestamptz,v_has_region);
  y:=extract(year from today); w:=(p_quote->>'weeks')::int;
  select coalesce(sum(weeks),0) into used from public.plan_control_operations where child_id=c and allowance_year=y and state<>'refused';
  target:=(ctx->'book'->>'number')::int + case when today<=shipped+9 then 1 else 2 end;
  if p_quote->'location' is distinct from (case when v_has_region
    then (ctx->'family') || jsonb_build_object('province',ctx->'province','country',ctx->'country','subdivision',ctx->'subdivision')
    else (ctx->'family') || jsonb_build_object('province',ctx->'province') end) then return null; end if;
  if w not between 1 and 8 or used+w>8 or p_quote->>'today'<>today::text or (p_quote->>'year')::int<>y
    or (p_quote->>'used')::int<>used or p_quote->>'bookId' is distinct from ctx->'book'->>'id'
    or (p_quote->>'shippedAt')::timestamptz is distinct from (ctx->'book'->>'shippedAt')::timestamptz
    or (p_quote->>'deliveredAt')::timestamptz is distinct from (ctx->'book'->>'deliveredAt')::timestamptz
    or (p_quote->>'targetNumber')::int<>target then return null; end if;
  insert into public.plan_control_operations(parent_id,child_id,card_setup_id,kind,token,quote,weeks,allowance_year,target_number)
    values(p_parent,c,p_card,'pause',p_token,p_quote,w,y,target) returning * into o;
  insert into public.family_card_operations(id,parent_id) values(o.id,p_parent);
  insert into public.child_plan_controls(child_id,parent_id,revision) values(c,p_parent,o.id)
    on conflict(child_id) do update set revision=excluded.revision;
  return jsonb_build_object('id',o.id,'state',o.state,'quote',o.quote,'send',true);
end $$;
revoke all on function public.admit_plan_pause(uuid,uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.admit_plan_pause(uuid,uuid,text,jsonb) to service_role;

create or replace function public.admin_customer_children(p_parent uuid default null,p_child uuid default null,p_after uuid default null,p_tests boolean default false,p_from timestamptz default now()-interval '30 days',p_to timestamptz default now(),p_search text default null,p_attention text default null,p_book uuid default null,p_books_before integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
 if not public.is_admin() then raise insufficient_privilege; end if;
 select coalesce(jsonb_agg(to_jsonb(r) order by r.id),'[]') into result from (
 select c.id,c.parent_id,c.first_name,p.name family_name,p.postal,p.time_zone,
 (select x.province from public.children x where x.parent_id=p.id order by x.created_at,x.id limit 1) province,
 (select x.country from public.children x where x.parent_id=p.id order by x.created_at,x.id limit 1) country,
 (select x.subdivision from public.children x where x.parent_id=p.id order by x.created_at,x.id limit 1) subdivision,
 (exists(select 1 from public.test_accounts t where t.parent_id=p.id) or exists(select 1 from public.admin_users a where a.user_id=p.id)) test,
 (select max(m.at) from public.customer_meaningful_work m where m.child_id=c.id and m.parent_id=p.id) last_work,
 -- The canonical identity refuses finished, unsupported, mismatched and superseded delivered books.
 (select public._workbook_scan_inactivity_identity(w.id,now()) from public.workbooks w
   join public.workbook_delivery_receipts d on d.workbook_id=w.id and d.parent_id=p.id and d.child_id=c.id and d.number=w.number
   where w.parent_id=p.id and w.child_id=c.id order by w.number desc,w.id desc limit 1) inactivity,
 (select max(a.created_at) from public.customer_activity a where a.parent_id=p.id and (a.child_id=c.id or a.child_id is null) and a.event='page_visit' and a.created_at>=now()-interval '90 days') last_visit,
 (select s.kind from public.child_plan_states s where s.child_id=c.id and s.parent_id=p.id) plan,
 (select jsonb_build_object('id',a.id,'status',a.status,'at',a.last_answer_at,'resumeUntil',a.resume_until) from public.assessments a where a.child_id=c.id and a.parent_id=p.id order by a.started_at desc,a.id desc limit 1) assessment,
 (select jsonb_build_object('sessions',count(*),'seconds',sum(m.connected_seconds),'unknownDuration',count(*) filter(where m.connected_seconds is null),'ended',count(*) filter(where m.ended_at is not null),'withWork',count(*) filter(where m.child_turns>0),'solved',count(*) filter(where m.outcome_reason='solved'),'technical',count(*) filter(where m.outcome_reason='technical_issue'),'noOutcome',count(*) filter(where m.outcome_reason is null)) from public.maya_calls m where m.child_id=c.id and m.parent_id=p.id and m.kind in ('chat','family') and m.created_at>=p_from and m.created_at<p_to) maya,
 (select coalesce(jsonb_agg(to_jsonb(b) order by b.number desc),'[]') from (
   select w.id,w.number,w.status,
   case when x.id is null then case when d.number=w.number then d.delivered_at end
     when x.parent_id=p.id and x.child_id=c.id and x.number=w.number then x.delivered_at end delivered,
   (select min(s.accepted_at) from public.workbook_scan_receipts s where s.workbook_id=w.id and s.parent_id=p.id and s.child_id=c.id and s.printed_revision=w.printed_revision and s.status='accepted') first_scan,
   (select count(*) from public.workbook_scan_receipts s where s.workbook_id=w.id and s.parent_id=p.id and s.child_id=c.id and s.printed_revision=w.printed_revision and s.status='accepted') receipts,
   (select count(distinct s.page_id) from public.workbook_scan_receipts s where s.workbook_id=w.id and s.parent_id=p.id and s.child_id=c.id and s.printed_revision=w.printed_revision and s.status='accepted') scanned_pages,
   (select coalesce(sum(z.n-1),0) from (select count(*) n from public.scan_photos ph where ph.workbook_id=w.id and ph.parent_id=p.id and ph.child_id=c.id and ph.page_id is not null and ph.printed_revision=w.printed_revision group by ph.page_id) z) repeat_photos,
   w.printed_revision is not null and w.print_manifest is not null contract_available
   from public.workbooks w left join public.workbook_delivery_receipts d on d.workbook_id=w.id and d.parent_id=p.id and d.child_id=c.id
   left join lateral(select x.* from public.workbook_delivery_corrections x where x.workbook_id=w.id order by x.audit_id desc limit 1) x on true
   where w.parent_id=p.id and w.child_id=c.id and (p_books_before is null or w.number<p_books_before) order by w.number desc,w.id desc limit 21) b) books
 from (select c.* from public.children c where (p_parent is null or c.parent_id=p_parent) and (p_child is null or c.id=p_child)
   and (p_book is null or exists(select 1 from public.workbooks selected where selected.id=p_book and selected.child_id=c.id and selected.parent_id=c.parent_id))
   and (p_search is null or c.first_name ilike '%'||p_search||'%' or exists(select 1 from public.parents p where p.id=c.parent_id and p.name ilike '%'||p_search||'%'))
   and (p_attention is null
     or (p_attention='inactive' and exists(select 1 from public.workbooks w where w.parent_id=c.parent_id and w.child_id=c.id
       and public._workbook_scan_inactivity_identity(w.id,now()) is not null))
     or (p_attention='assessment' and (select a.status from public.assessments a where a.child_id=c.id and a.parent_id=c.parent_id order by a.started_at desc,a.id desc limit 1)='in_progress')
     or (p_attention='team' and exists(select 1 from public.scan_marking_items i join public.workbooks w on w.id=i.workbook_id and w.printed_revision=i.printed_revision where i.child_id=c.id and i.parent_id=c.parent_id
       and i.observation->>'result' is null and (i.observation->>'state'='parent-pending' or (i.observation->>'state'='pending' and (i.model is not null or i.observation->>'certainty'<>'not-read'))))))
   and (p_after is null or c.id>p_after)
   and (p_tests or (not exists(select 1 from public.test_accounts t where t.parent_id=c.parent_id) and not exists(select 1 from public.admin_users a where a.user_id=c.parent_id)))
   order by c.id limit 26) c join public.parents p on p.id=c.parent_id
 ) r;
 return result;
end $$;
revoke all on function public.admin_customer_children(uuid,uuid,uuid,boolean,timestamptz,timestamptz,text,text,uuid,integer) from public,anon;
grant execute on function public.admin_customer_children(uuid,uuid,uuid,boolean,timestamptz,timestamptz,text,text,uuid,integer) to authenticated;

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
revoke all on function public.admin_child_unit_cost_families() from public, anon;
grant execute on function public.admin_child_unit_cost_families() to authenticated, service_role;
