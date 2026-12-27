begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create schema maya_memory;
revoke all on schema maya_memory from public, anon, authenticated, service_role;

create sequence maya_memory.revisions;
create table maya_memory.settings (
  child_id uuid primary key,
  parent_id uuid not null,
  notice text,
  version text not null,
  enabled boolean not null,
  agreed_at timestamptz not null,
  cleared_at timestamptz,
  revision bigint not null default nextval('maya_memory.revisions'),
  preference text not null check (preference in ('auto','try','brief','slow','example','picture','words')),
  foreign key (child_id,parent_id) references public.children(id,parent_id) on delete cascade,
  foreign key (parent_id,notice) references public.maya_notice_acceptances(parent_id,notice_version) on delete set null (notice)
);
create table maya_memory.observations (
  call_id uuid primary key,
  parent_id uuid not null,
  child_id uuid not null references maya_memory.settings(child_id) on delete cascade,
  topic jsonb,
  turns jsonb not null check (jsonb_typeof(turns) = 'array' and jsonb_array_length(turns) <= 32),
  foreign key (call_id,parent_id,child_id) references public.maya_calls(id,parent_id,child_id) on delete cascade
);
create index observations_child_idx on maya_memory.observations(child_id);
alter table maya_memory.settings enable row level security;
alter table maya_memory.observations enable row level security;
revoke all on maya_memory.settings, maya_memory.observations from public, anon, authenticated, service_role;

-- Keep the cutoff through withdrawal and a later re-acceptance of the same notice.
create function maya_memory.withdraw() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from maya_memory.observations where child_id = old.child_id;
  new.preference := 'auto';
  new.cleared_at := clock_timestamp();
  new.revision := nextval('maya_memory.revisions');
  return new;
end $$;
revoke all on function maya_memory.withdraw() from public, anon, authenticated, service_role;
create trigger withdraw_maya_memory before update of notice on maya_memory.settings
  for each row when (new.notice is null) execute function maya_memory.withdraw();

-- Lock in family order. A stale tab cannot undo a reset or a newer choice.
create function public.save_maya_memory(p_parent uuid, p_child uuid, p_notice text, p_version text,
  p_revision bigint, p_action text, p_preference text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  prior maya_memory.settings;
  rev bigint;
begin
  perform 1 from public.parents where id = p_parent and deletion_requested_at is null for share;
  if not found then return 0; end if;
  perform 1 from public.children where id = p_child and parent_id = p_parent and grade >= 3 for no key update;
  if not found then return 0; end if;
  perform 1 from public.maya_notice_acceptances where parent_id = p_parent and notice_version = p_notice for key share;
  if not found then return 0; end if;
  select * into prior from maya_memory.settings where child_id = p_child for update;
  if not found or prior.revision is distinct from p_revision or prior.notice is distinct from p_notice
    or prior.version is distinct from p_version or p_action is null
    or p_action not in ('enable','disable','clear','preference')
    or (prior.enabled and p_action = 'enable') or (not prior.enabled and p_action <> 'enable') then return 0; end if;
  if p_action <> 'preference' then
    delete from maya_memory.observations where child_id = p_child;
  end if;
  update maya_memory.settings set enabled = p_action <> 'disable',
    cleared_at = case when p_action = 'preference' then prior.cleared_at else clock_timestamp() end,
    preference = case when p_action = 'preference' then p_preference else 'auto' end,
    revision = nextval('maya_memory.revisions')
    where child_id = p_child and parent_id = p_parent returning revision into rev;
  return rev;
end $$;

-- Use the same structural signature as memoryTarget. The server still checks every
-- returned package and hash before accepting a match or a communication request.
create function maya_memory.topic(pkg jsonb) returns jsonb
language plpgsql immutable strict set search_path = '' as $$
declare
  kind text := pkg#>>'{operation,kind}';
  shape jsonb;
begin
  if kind is null then return null; end if;
  if kind = 'comparison' then shape := pkg#>'{operation,context}';
  elsif kind = 'place-value' then shape := jsonb_build_array(pkg#>'{operation,ask}',pkg#>'{operation,place}');
  else
    if jsonb_typeof(pkg->'steps') is distinct from 'array' then return null; end if;
    select jsonb_agg(case when step->>'kind' = 'subtract-column'
      then jsonb_build_array(step->'place',step->'lent',step->'regrouped',step->'lent' = 'true'::jsonb and step->'top' = '0'::jsonb)
      else jsonb_build_array(step->'place',step->'carryIn',step->'carryOut') end order by n)
      into shape from jsonb_array_elements(pkg->'steps') with ordinality as t(step,n)
      where step->>'kind' in ('subtract-column','add-column');
    if shape is null then
      shape := jsonb_build_array(pkg#>'{skill,standard}',jsonb_path_query_array(pkg,'$.steps[*].kind'),pkg->'difficulty');
    end if;
  end if;
  return jsonb_build_array(kind,shape);
end $$;
revoke all on function maya_memory.topic(jsonb) from public, anon, authenticated, service_role;

-- Copy only the compact codes during the call's existing compare-and-set end write.
-- A later recovery can link the event or clear live without recording the call twice.
create function maya_memory.capture() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  log jsonb := new.live->'teaching';
begin
  if log->>'v' is distinct from '1' or new.kind not in ('chat','family') or new.flag is not null
    or new.safety_flag or new.outcome_reason not in ('solved','child_stopped','maya_closed','time_limit')
    or jsonb_typeof(log->'turns') is distinct from 'array' then return new; end if;
  perform 1 from maya_memory.settings s where s.child_id = new.child_id and s.parent_id = new.parent_id
    and s.notice is not null and s.enabled and s.revision::text = log->>'revision' and new.created_at >= s.agreed_at
    and (s.cleared_at is null or new.created_at > s.cleared_at) for share;
  if found and jsonb_array_length(log->'turns') <= 32 then
    insert into maya_memory.observations (call_id,parent_id,child_id,topic,turns)
      values (new.id,new.parent_id,new.child_id,maya_memory.topic(new.live->'package'),log->'turns')
      on conflict (call_id) do nothing;
  end if;
  return new;
end $$;
revoke all on function maya_memory.capture() from public, anon, authenticated, service_role;
create trigger capture_maya_memory after update of status on public.maya_calls
  for each row when (old.status = 'live' and new.status = 'ended' and new.live ? 'teaching')
  execute function maya_memory.capture();

-- A correction changes the next read, with no cached summary to invalidate.
create function public.read_maya_memory(p_parent uuid, p_child uuid, p_notice text, p_version text, p_focus jsonb default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  settings maya_memory.settings;
  since timestamptz;
  reporting boolean := coalesce(p_focus->>'mode' = 'outcomes',false);
  as_of timestamptz := least(statement_timestamp(),(p_focus->>'asOf')::timestamptz);
  response jsonb;
  accepted timestamptz;
begin
  if p_notice is distinct from '2026-12-20' or p_version is null then return null; end if;
  perform 1 from public.children c join public.parents p on p.id = c.parent_id
    where c.id = p_child and p.id = p_parent and c.grade >= 3 and p.deletion_requested_at is null;
  if not found then return null; end if;
  select * into settings from maya_memory.settings where child_id = p_child and parent_id = p_parent;
  -- Initialize on first use, including a sibling added after the family agreement.
  -- A renewed agreement keeps an explicit opt-out and never restores cleared history.
  if settings.notice is distinct from p_notice then
    perform 1 from public.parents where id = p_parent and deletion_requested_at is null for share;
    if not found then return null; end if;
    perform 1 from public.children where id = p_child and parent_id = p_parent and grade >= 3 for no key update;
    if not found then return null; end if;
    select accepted_at into accepted from public.maya_notice_acceptances
      where parent_id = p_parent and notice_version = p_notice for key share;
    if not found then
      return jsonb_build_object('enabled',false,'revision',coalesce(settings.revision,0),'notice',false);
    end if;
    insert into maya_memory.settings as saved (child_id,parent_id,notice,version,enabled,agreed_at,preference)
      values (p_child,p_parent,p_notice,p_version,true,accepted,'auto')
    on conflict (child_id) do update set notice = excluded.notice, version = excluded.version,
      agreed_at = excluded.agreed_at, cleared_at = clock_timestamp(), revision = excluded.revision
      where saved.notice is distinct from excluded.notice;
    select * into settings from maya_memory.settings where child_id = p_child and parent_id = p_parent;
  end if;
  if settings.notice is distinct from p_notice or settings.version is distinct from p_version then return null; end if;
  if not settings.enabled then
    return jsonb_build_object('enabled',false,'revision',settings.revision,'notice',true);
  end if;
  since := coalesce(settings.cleared_at,'-infinity'::timestamptz);
  with calls as (
    select c.id, c.workbook_id, c.workbook_page, c.workbook_question, c.ended_at as at, c.package_hash,
      case when c.kind = 'family' then 'voice' else 'chat' end as channel,
      case when c.assistance = 'answer_given' then 'revealed'
        when e.result = 'right' and c.assistance = 'independent' and e.hints = 0 then 'independent'
        when e.result = 'right_with_help' or c.assistance in ('hint','worked_example','guided') then 'assisted'
        else 'unknown' end as result, o.turns, e.stuck_step, o.topic, null::jsonb as binding
    from public.maya_calls c
    join public.learning_events e on e.id = c.learning_event_id and e.source = 'call' and e.evidence_kind = 'call'
      and e.evidence_id = c.id::text and e.child_id = c.child_id and e.parent_id = c.parent_id
      and (e.workbook_id,e.workbook_page,e.workbook_question) = (c.workbook_id,c.workbook_page,c.workbook_question)
    left join maya_memory.observations o on o.call_id = c.id
    where c.child_id = p_child and c.parent_id = p_parent and c.status = 'ended' and c.kind in ('chat','family')
      and c.outcome_reason in ('solved','child_stopped','maya_closed','time_limit') and c.child_turns > 0
      and c.flag is null and not c.safety_flag and c.mishearing_corrections = 0 and c.created_at > since and c.ended_at <= as_of
      and (c.created_at < settings.agreed_at or o.call_id is not null
        or (c.outcome_reason = 'solved' and e.result in ('right','right_with_help')))
  -- Resolve the printed number once. The later join can use the question's
  -- (page_id, question_number) key without casting every question to text.
  ), original_marks as (
    select distinct on (item_id) item_id, (previous->>'evidence_at')::timestamptz as first_at
    from public.scan_mark_changes where child_id = p_child and parent_id = p_parent
    order by item_id, to_version
  ), scans as materialized (
    select m.id, m.workbook_id, p.page_number,
      case when m.expected->>'number' ~ '^[1-9][0-9]{0,3}$' then (m.expected->>'number')::int end as question_number,
      coalesce(o.first_at,m.evidence_at) as evidence_at, case when m.observation->>'result' = 'right' then 'independent' else 'wrong' end as result,
      case when w.generator = 'v2' then m.expected end as binding
    from public.scan_marking_items m
    left join original_marks o on o.item_id = m.id
    join public.workbooks w on w.id = m.workbook_id and w.printed_revision = m.printed_revision
    join public.workbook_pages p on p.id = m.page_id and p.workbook_id = w.id
    where m.child_id = p_child and m.parent_id = p_parent and coalesce(o.first_at,m.evidence_at) > since and m.evidence_at <= as_of
      and m.observation->>'state' in ('scored','parent-checked') and m.observation->>'result' in ('right','wrong')
      and m.observation->>'resultVersion' = m.result_version::text and m.observation->>'help' = 'none'
      and (m.observation->>'state' = 'parent-checked' or m.observation->>'certainty' = 'certain')
      and ((w.generator = 'v1' and m.observation#>>'{mastery,eligible}' = 'true'
          and (m.observation->>'state' = 'parent-checked' or m.event_id is not null))
        or (w.generator = 'v2' and m.expected#>>'{teaching,version}' = '2'
          and m.expected->'teaching' = m.observation->'teaching'))
  ), marks as (
    select m.id, m.workbook_id, m.page_number, m.question_number, m.evidence_at, null::text,
      'scan', m.result, null::jsonb, null::text, null::jsonb, m.binding
    from scans m
    where not exists (select 1 from public.maya_calls c where c.child_id = p_child and c.parent_id = p_parent
      and c.kind in ('family','chat') and c.created_at <= m.evidence_at
      and (c.workbook_id,c.workbook_page,c.workbook_question) = (m.workbook_id,m.page_number,m.question_number)
      and (c.assistance is distinct from 'independent' or c.highest_hint is not null))
  -- Compute the structural key once per candidate, before filtering and ranking.
  ), candidates as materialized (
    select x.id,x.at,x.channel,x.result,x.turns,x.stuck_step,x.package_hash,w.id as workbook,p.page_number as page,
      q.question_number as question,q.schema_version,q.package,
      case when reporting then case when w.generator = 'v2' then jsonb_build_object('sheet',a.sheet_id,'snapshot',a.snapshot_id)
        else q.teaching end end as teaching,
      coalesce(x.topic,case when not reporting and (p_focus is null or q.package#>>'{operation,kind}' = p_focus#>>'{key,0}')
        then maya_memory.topic(q.package) end) as topic,
      coalesce(x.channel = p_focus->>'channel' and x.turns @? '$[*] ? (@.request != null)', false) as requested,
      coalesce(concat_ws('/',w.id,p.page_number,q.question_number) = p_focus->>'item',false) as same_item
    from (select * from calls union all select * from marks) x
    join public.workbooks w on w.id = x.workbook_id and w.child_id = p_child and w.parent_id = p_parent and w.status = 'shipped'
    join public.workbook_pages p on p.workbook_id = w.id and p.page_number = x.workbook_page and p.parent_id = p_parent
    join public.workbook_questions q on q.page_id = p.id and q.workbook_id = w.id and q.parent_id = p_parent
      and q.question_number = x.workbook_question
    left join public.workbook_item_answers a on w.generator = 'v2' and a.parent_id = p_parent and a.child_id = p_child
      and a.workbook_id = w.id and a.printed_revision = w.printed_revision and a.page_id = p.id and a.page_number = p.page_number
      and a.question_number = q.question_number and q.package->>'id' = 'v2:' || a.item_id and q.package->>'text' = a.prompt
    where (w.generator = 'v1' or (a.item_id is not null and (x.channel <> 'scan' or (
      x.binding#>>'{identity,itemId}' = 'v2:' || a.item_id and x.binding#>>'{teaching,sheetId}' = a.sheet_id
      and x.binding#>>'{teaching,attempt}' = a.attempt::text and x.binding#>>'{teaching,curriculum,version}' = a.snapshot_id))))
      and (not reporting or p_focus->>'before' is null or
        (x.at,x.id) < ((p_focus->>'before')::timestamptz,(p_focus->>'id')::uuid))
  ), eligible as (
    select *, case
      when turns @? '$[*] ? (@.move != null && @.result != "unknown")' then 'method'
      when turns @? '$[*] ? (@.intent != null && @.intent != "repeat")' then 'question'
      else result end as signal
    from candidates
    where not reporting and (p_focus is null or topic = p_focus->'key' or requested or same_item
      or (topic is null and package#>>'{operation,kind}' is null and package#>>'{skill,standard}' = p_focus->>'standard'))
  ), ranked as (
    select *,
      row_number() over newest as sequence,
      count(*) filter (where requested) over newest as request_rank,
      count(*) filter (where same_item) over newest as item_rank,
      row_number() over (partition by case when p_focus is null then topic end,channel,signal order by at desc,id) as signal_rank
    from eligible
    window newest as (order by at desc,id rows unbounded preceding)
  ), sampled as (
    select id,at,channel,result,turns,stuck_step,package_hash,workbook,page,question,schema_version,package,teaching,sequence
    from ranked
    order by case when same_item and item_rank = 1 then 0
      when requested and request_rank <= 6 then 1
      when p_focus is not null and sequence <= 24 then 2
      when p_focus is null or topic = p_focus->'key' then 3 else 4 end, signal_rank,at desc,id
    limit case when p_focus is null then 80 else 40 end
  ), history as (
    select id,at,channel,result,turns,stuck_step,package_hash,workbook,page,question,schema_version,package,teaching,null::bigint as sequence
    from candidates where reporting order by at desc,id desc limit 256
  ), evidence as (
    select * from sampled union all select * from history
  )
  select jsonb_build_object('enabled',true,'revision',settings.revision,'preference',settings.preference,
    'styles',case when settings.cleared_at is null or c.learning_updated_at > settings.cleared_at then c.learning_styles end,
    'assessment',case when (cp.profile#>>'{assessment,completedAt}')::timestamptz > since
      and (cp.profile#>>'{assessment,completedAt}')::timestamptz <= as_of
      and cp.profile#>>'{assessment,profile,behaviour,unreliable}' = 'false' then
      (select jsonb_agg(jsonb_build_object('code',s->'code','total',s->'total','correct',s->'correct'))
       from jsonb_array_elements(cp.profile#>'{assessment,profile,standards}') s) end,
    'asOf',as_of,'evidence',(select jsonb_agg(to_jsonb(evidence) order by at desc,id desc) from evidence))
    into response from public.children c left join public.child_profiles cp on cp.child_id = c.id and cp.parent_id = p_parent
    where c.id = p_child and c.parent_id = p_parent;
  if not exists (select 1 from maya_memory.settings s
      join public.parents p on p.id = s.parent_id and p.deletion_requested_at is null
      join public.children c on c.id = s.child_id and c.parent_id = s.parent_id and c.grade >= 3
      where s.child_id = p_child and s.parent_id = p_parent and s.enabled and s.notice = p_notice
        and s.revision = settings.revision) then return null; end if;
  return response;
end $$;

revoke all on function public.read_maya_memory(uuid,uuid,text,text,jsonb),
  public.save_maya_memory(uuid,uuid,text,text,bigint,text,text) from public, anon, authenticated;
grant execute on function public.read_maya_memory(uuid,uuid,text,text,jsonb),
  public.save_maya_memory(uuid,uuid,text,text,bigint,text,text) to service_role;
commit;
