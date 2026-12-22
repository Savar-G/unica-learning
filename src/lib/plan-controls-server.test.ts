import Stripe from "stripe";
import {createClient} from "@supabase/supabase-js";
import {beforeEach,describe,expect,it,vi} from "vitest";
import type {Database} from "@/lib/database";
import { MAYA_NOTICE_VERSION } from "@/lib/maya-notice";
const f=vi.hoisted(()=>({db:null as unknown,client:null as unknown}));
vi.mock("server-only",()=>({}));
vi.mock("@/lib/referral-server",()=>({liveReferralStarts:()=>undefined}));
vi.mock("@/lib/supabase-auth",()=>({adminClient:()=>f.db, parentId:async()=>"parent", sessionClient:async()=>null}));
vi.mock("@/lib/parent-dashboard-access",()=>({planManagementAccess:async()=>true}));
vi.mock("@/lib/stripe",async original=>({...await original<typeof import("@/lib/stripe")>(),stripe:()=>f.client}));
import { POST as restartRoute } from "@/app/api/account/plan/restart/route";
import {checkCardRow} from "@/lib/card-reconcile";
import {supabaseCardRows} from "@/lib/card-reconcile-server";
import {endStuckPlanStart} from "@/lib/stripe";
import {adjustedPlan,restartFamilyPlan,supabasePauses} from "@/lib/plan-controls-server";
import {sweepCards,sweepPlanReads} from "@/lib/card-reconcile";
import {liveCardChecks} from "@/lib/card-sweep-server";
import {setProductObserver} from "@/lib/product-monitoring";
import {stripePlanProvider,supabasePlanReads,supabasePlanStore} from "@/lib/plan-state-server";
const card="11111111-1111-4111-8111-111111111111";
const pressed = (notice: string) => ({ notice, at: new Date() });
function fixture({ paymentMethods = ["pm"], excludedMethods = [] as string[], explicitLegacy = false } = {}){
 let price=99,generation=0,state="none",revision="",blocked=false,cancelled=false;
 const pauses: unknown[] = [];
 let attempts: {child_id:string;status:string;completed_at:string;result:unknown}[]|'down' = [];
 const holds = new Set<string>();
 let changedCustomer: string | null = null;
 const screens = new Map<string,{generation:number;version:string;pressed?:string}>();
 let beforePress: (() => Promise<void>) | undefined;
 let startNotice = "", sent = false, idle = false, priceDown = false, refuseDown = false;
 let noticeDown: { status: number; code: string } | null = null, noticeStep = 'claim_agreed_plan_start';
 let failCardRead = false;
 let afterBilling: (() => void) | undefined;
 let afterCreate: (() => void) | undefined;
 let beforePreview: (() => void) | undefined;
 let legacyV2Marked = false;
 let loseCreate=false, failRead=false, billingRefused=false, startKey="", startCard="pm", firstCharge: string | null = null;
 const providerWrites:URLSearchParams[]=[],rpcs:{name:string;body:Record<string,unknown>}[]=[];
 const items={data:[{current_period_end:1_900_000_000,price:{unit_amount:7999}}]};
 const plans:Record<string,unknown>[]=[{id:"old",status:"canceled",customer:"cus",metadata:{},cancel_at_period_end:false,created:1,ended_at:1_700_000_000,items}];
 let planRow:Record<string,unknown>|null={kind:"ended",next_charge_at:null,ends_at:"2026-11-01T00:00:00Z",monthly_cents:null,ending_free:false,event_at:"2026-11-01T00:00:00Z",event_id:"evt_end"},takes=0,saveFails=false,subscriptionReads=0;
 const client=new Stripe("sk_test_restart_server",{maxNetworkRetries:0,httpClient:Stripe.createFetchHttpClient(async(input,init)=>{
  const u=new URL(String(input)),method=init?.method??"GET",body=new URLSearchParams(String(init?.body??""));
  if(method==="GET"&&u.pathname==="/v1/subscriptions"){subscriptionReads++;if(failRead)throw Error("Synthetic read failure");return Response.json({data:plans,has_more:false});}
    if (u.pathname === "/v1/prices" && priceDown) throw Error("Synthetic price failure");
    if (u.pathname === "/v1/prices") return Response.json({data:[{id:"price_7999",active:true,currency:"cad",product:"unica_math",unit_amount:7999,recurring:{interval:"month",interval_count:1,usage_type:"licensed"}}],has_more:false});
  if(method==="GET"&&u.pathname.startsWith("/v1/products/"))return Response.json({id:"unica_math"});
  if(method==="GET"&&u.pathname==="/v1/customers/cus")return Response.json({
    id: "cus",
    invoice_settings: { default_payment_method: { id: paymentMethods[0], type: "card" } },
    metadata: legacyV2Marked ? { v2_attempt_id: "fixture-attempt" } : {},
  });
  if(method==="GET"&&u.pathname==="/v1/payment_methods")return Response.json({data:paymentMethods.map(id=>({id,type:"card"})),has_more:false});
  if(method==="POST"&&u.pathname==="/v1/subscriptions"){providerWrites.push(body);if(loseCreate)throw Error('Synthetic lost response');const made={id:"new",status:"active",customer:"cus",default_payment_method:body.get("default_payment_method"),trial_end:null,cancel_at_period_end:false,created:2,ended_at:null,items,metadata:{start_key:body.get("metadata[start_key]"),card_setup:card}};plans.push(made);afterCreate?.();return Response.json(made);}
  throw Error('Unexpected provider request '+u.pathname);
 })});
 const db=createClient<Database>("https://synthetic.invalid","synthetic",{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:async(input,init)=>{
  const u=new URL(String(input)),name=u.pathname.split('/').at(-1)!,body=JSON.parse(String(init?.body??'{}'));
  if(u.pathname.includes('/rpc/')){
   rpcs.push({name,body});
   if(name==='report_checkout_billing'){afterBilling?.();return Response.json(billingRefused ? {status:'refused'} : {status:'legacy',explicit:explicitLegacy,excludedMethods});}
   if(name==='family_plan_price')return Response.json(Math.min(Number(body.p_agreed_cents),7999));
   if(name==='preview_plan_restart')beforePreview?.();
   if(name==='press_plan_restart'&&beforePress){const held=beforePress;beforePress=undefined;await held();return Response.json({code:'XX000',message:'synthetic notice failure'},{status:500});}
   if((name==='preview_plan_restart'||name===noticeStep)&&noticeDown)return Response.json({code:noticeDown.code,message:'synthetic notice failure'},{status:noticeDown.status});
   if(name==='preview_plan_restart'){const id=`33333333-3333-4333-8333-${String(screens.size+1).padStart(12,'0')}`;screens.set(id,{generation:Number(body.p_generation),version:String(body.p_version)});return Response.json(id);}
   if(name==='press_plan_restart'){const seen=screens.get(String(body.p_preview));if(seen)seen.pressed=String(body.p_pressed_at);return Response.json(Boolean(seen));}
   if(name==='take_plan_read_order')return Response.json(++takes);
   if(name==='save_child_plan_state'){if(saveFails)return Response.json({message:'database down'},{status:500});planRow={kind:body.p_kind,event_at:body.p_event_at,event_id:body.p_event_id};return Response.json('stored');}
   if(name==='plan_control_context')return Response.json({revision,blocked,cancelled,pauses,child:'child'});
   if(name==='card_recovery_rows')return Response.json(generation?[{card_id:card,customer:'cus',session_id:null,payment_method_id:null,needs_repair:false,start_generation:generation,start_key:startKey,start_card:startCard,start_at:new Date().toISOString(),start_state:state,start_subscription:state==='started'?'new':null,start_first_charge:null,start_finished_at:state==='started'?new Date().toISOString():null,start_email:'none',start_alert:null}]:[]);
   if(name==='send_plan_start'){sent=true;return Response.json(true);}
   if(name==='refuse_plan_start'){if(refuseDown)return Response.json({message:'database down'},{status:500});state='refused';return Response.json(true);}
   if(name==='claim_agreed_plan_start'){
    const refuse=(message:string)=>Response.json({code:'55000',message},{status:500}),asked=Number(body.p_generation);
    let claim='held';
    if(state==='open'&&generation===asked){
     if(!idle)claim='busy';
     else if(!sent){state='refused';claim='withdrawn';}
     else if(startNotice!==body.p_notice)return refuse('plan_start_agreed_earlier');
    }else{
     const seen=screens.get(String(body.p_preview));
     if(seen?.generation!==asked||seen.version!==body.p_notice||!seen.pressed)return refuse('plan_start_not_agreed');
     generation=asked;startKey=String(body.p_key);startCard=String(body.p_payment_method);startNotice=seen.version;state='open';sent=idle=false;
    }
    return Response.json({generation,key:startKey,card:startCard,at:new Date().toISOString(),state,family_terms:true,trial_end:null,purpose:'restart',monthly_cents:body.p_monthly_cents,subscription:null,first_charge:null,finished_at:null,email:'none',alert:null,claim});
   }
   if(name==='finish_plan_start'){state='started';return Response.json(true);}
   if(name==='team_end_plan_start'){state='team_ended';return Response.json(true);}
   if(name==='begin_family_card_operation'){const token=String(body.token);if(holds.has(token))return Response.json({code:'23505'},{status:409});holds.add(token);return Response.json(null);}
   if(name==='end_family_card_operation'){holds.delete(String(body.token));return Response.json(null);}
   if(name==='family_plan_start_terms')return Response.json({family_terms:true,trial_end:null,purpose:'restart',monthly_cents:7999});
   if(name==='due_plan_start_reads')return Response.json(state==='started'&&planRow&&['ended','not_started'].includes(String(planRow.kind))?[{child_id:'child',parent_id:'parent',customer:'cus',kind:planRow.kind,event_at:planRow.event_at}]:[]);
   if(name==='due_plan_reads')return Response.json([]);
   if(name==='note_card_checked')return Response.json(null);
   if(name==='note_plan_read_tried'||name==='note_plan_start_read_tried')return Response.json(null);
   throw Error('Unexpected RPC '+name);
  }
  if(name==='maya_notice_restarts'){const seen=screens.get(String(u.searchParams.get('id')).slice(3));return Response.json(seen?{generation:seen.generation,pressed_at:seen.pressed??null}:null);}
  if(name==='family_card_operations'){
    const one=u.searchParams.get('id')===`eq.${card}`&&holds.has(card);
    if(init?.method==='DELETE'){
      const matches=one&&u.searchParams.get('parent_id')==='eq.parent'&&u.searchParams.get('started_at')==='eq.2026-12-17T00:00:00Z';
      if(matches)holds.delete(card);
      return Response.json(matches?[{id:card}]:[]);
    }
    return Response.json(one?{started_at:'2026-12-17T00:00:00Z'}:null);
  }
  if(name==='plan_starts'&&u.searchParams.get('select')==='start_key')return Response.json(generation?{start_key:startKey}:null);
  if(name==='plan_starts')return Response.json(firstCharge ? {first_charge_at:firstCharge} : null);
  if(name==='child_plan_states')return Response.json(planRow);
  if(name==='card_setups'&&u.searchParams.get('stripe_customer_id')==='eq.cus')return Response.json({parent_id:'parent',child_id:'child',stripe_customer_id:'cus',card_saved_at:'2026-10-01'});
  if(name==='card_setups'&&u.searchParams.get('select')==='stripe_customer_id')return failCardRead
    ? Response.json({message:'synthetic card failure'},{status:500}) : Response.json({stripe_customer_id:changedCustomer??'cus'});
  if(name==='card_setups'&&u.searchParams.get('select')==='child_id')return Response.json(u.searchParams.get('id')===`eq.${card}`?{child_id:'child'}:null);
  if(name==='card_setups')return Response.json(u.searchParams.get('parent_id')==='eq.parent'?{id:card,child_id:'child',stripe_customer_id:'cus',card_saved_at:'2026-10-01',price,plan:'one'}:null);
  if(name==='assessment_v2_attempts'){if(attempts==='down')return Response.json({message:'database down'},{status:500});return Response.json(attempts.filter(a=>a.child_id==='child'&&a.status==='completed').sort((a,b)=>a.completed_at<b.completed_at?1:-1).slice(0,1));}
  if(name==='bank_levels')return Response.json([{status:'draft'}]);
  throw Error('Unexpected database read '+u.pathname);
 }}});
 f.db=db;f.client=client;
 return {pressFails:(held:()=>Promise<void>)=>{beforePress=held;},claimFails:(during:()=>void)=>{noticeDown={status:500,code:"XX000"};noticeStep="claim_agreed_plan_start";afterBilling=during;},noticeDown:(status:number,code:string,step='claim_agreed_plan_start')=>{noticeDown={status,code};noticeStep=step;},noticeMoves:()=>{startNotice='2026-12-01';for(const seen of screens.values())seen.version='2026-12-01';},wait:()=>{idle=true;},priceFails:(on:boolean)=>{priceDown=on;},refuseFails:(on:boolean)=>{refuseDown=on;},overtaken:()=>{generation=1;state='refused';startKey='overtaken-start';},sentElsewhere:()=>{beforePreview=()=>{generation=1;state='open';startKey='other-press';sent=true;};},starts:()=>({generation,state}),afterBilling:(fn:()=>void)=>{afterBilling=fn;},afterCreate:(fn:()=>void)=>{afterCreate=fn;},changeCustomer:()=>{changedCustomer="different";},failCardRead:()=>{failCardRead=true;},tests:(rows:typeof attempts)=>{attempts=rows;},db,client,pauses,holds,providerWrites,rpcs,plans,markLegacyV2:()=>{legacyV2Marked=true;},firstCharge:(at:string)=>{firstCharge=at;},startState:()=>state, startKey:()=>startKey,planState:()=>planRow,subscriptionReads:()=>subscriptionReads,failSave:()=>{saveFails=true;},saveWorks:()=>{saveFails=false;},loseCreate:()=>{loseCreate=true;},failRead:()=>{failRead=true;},refuseBilling:()=>{billingRefused=true;},cancel:()=>{cancelled=true;},price:(p:number)=>{price=p;},revision:(r:string)=>{revision=r;},block:()=>{blocked=true;},end:()=>{plans[1].status='canceled';}};
}
beforeEach(()=>vi.restoreAllMocks());
it("reads the saved price and owner, starts without a trial and releases only the route hold",async()=>{
 const b=fixture();const q=await restartFamilyPlan('parent',card);expect(q).toMatchObject({ok:true,state:'preview',price:79.99});
 if(!q.ok||!('token'in q))throw Error('missing quote');
 expect(await restartFamilyPlan('parent',card,q.token, pressed(q.notice.id))).toMatchObject({ok:true,state:'started'});
 expect(b.providerWrites[0].get('items[0][price]')).toBe('price_7999');expect(b.providerWrites[0].has('trial_period_days')).toBe(false);
 expect(b.rpcs.some(r=>r.name==='claim_agreed_plan_start'&&r.body.p_purpose==='restart')).toBe(true);expect(b.rpcs.some(r=>r.name==='end_family_card_operation')).toBe(true);
 b.end();expect(await restartFamilyPlan('parent',card,q.token, pressed(q.notice.id))).toMatchObject({ok:false,error:'stale'});expect(b.providerWrites).toHaveLength(1);
});
it("selects the next eligible method for a paid restart when the default was voided", async () => {
  const b = fixture({ paymentMethods: ["pm_voided", "pm_eligible"], excludedMethods: ["pm_voided"] });
  const quote = await restartFamilyPlan("parent", card);
  if (!quote.ok || !("token" in quote)) throw Error("missing quote");

  expect(await restartFamilyPlan("parent", card, quote.token, pressed(quote.notice.id))).toMatchObject({ ok: true, state: "started" });
  expect(b.rpcs).toContainEqual(expect.objectContaining({
    name: "claim_agreed_plan_start",
    body: expect.objectContaining({ p_payment_method: "pm_eligible", p_purpose: "restart" }),
  }));
  expect(b.providerWrites[0].get("default_payment_method")).toBe("pm_eligible");
});

it("keeps an open restart pinned and recovers its matching subscription when its method becomes excluded", async () => {
  const excludedMethods: string[] = [];
  const b = fixture({ paymentMethods: ["pm", "pm_eligible"], excludedMethods });
  const quote = await restartFamilyPlan("parent", card);
  if (!quote.ok || !("token" in quote)) throw Error("missing quote");

  b.loseCreate();
  expect(await restartFamilyPlan("parent", card, quote.token, pressed(quote.notice.id))).toEqual({ ok: false, error: "unconfirmed" });
  const key = b.startKey();
  excludedMethods.push("pm");
  expect(await restartFamilyPlan("parent", card)).toEqual({ ok: false, error: "unconfirmed" });
  expect(b.startState()).toBe("open");
  expect(b.startKey()).toBe(key);

  b.plans.push({ ...b.plans[0], id: "new", status: "active", default_payment_method: "pm", metadata: { start_key: key } });
  expect(await restartFamilyPlan("parent", card)).toMatchObject({ ok: true, state: "started" });
  expect(b.providerWrites).toHaveLength(1);
  expect(b.rpcs.filter(rpc => rpc.name === "claim_agreed_plan_start")).toHaveLength(1);
});

it.each([false, true])("uses a marked Stripe customer for a paid restart only with an explicit legacy save (%s)", async (explicitLegacy) => {
  const b = fixture({ explicitLegacy });
  b.markLegacyV2();
  const quote = await restartFamilyPlan("parent", card);
  if (!quote.ok || !("token" in quote)) throw Error("missing quote");

  const result = await restartFamilyPlan("parent", card, quote.token, pressed(quote.notice.id));
  expect(result).toMatchObject(explicitLegacy ? { ok: true, state: "started" } : { ok: false, error: "unconfirmed" });
  expect(b.providerWrites).toHaveLength(explicitLegacy ? 1 : 0);
  expect(b.rpcs.some(rpc => rpc.name === "claim_agreed_plan_start")).toBe(explicitLegacy);
});

it("recovers a matching open restart after discovering the older report marker", async () => {
  const b = fixture();
  const quote = await restartFamilyPlan("parent", card);
  if (!quote.ok || !("token" in quote)) throw Error("missing quote");
  b.loseCreate();
  expect(await restartFamilyPlan("parent", card, quote.token, pressed(quote.notice.id))).toEqual({ ok: false, error: "unconfirmed" });
  const key = b.startKey();

  b.markLegacyV2();
  expect(await restartFamilyPlan("parent", card)).toEqual({ ok: false, error: "unconfirmed" });
  b.plans.push({ ...b.plans[0], id: "new", status: "active", default_payment_method: "pm", metadata: { start_key: key } });

  expect(await restartFamilyPlan("parent", card)).toMatchObject({ ok: true, state: "started" });
  expect(b.providerWrites).toHaveLength(1);
  expect(b.rpcs.filter(rpc => rpc.name === "claim_agreed_plan_start")).toHaveLength(1);
});

it("returns a refusal before admitting a new paid restart without final report acceptance", async () => {
  const b = fixture();
  const quote = await restartFamilyPlan("parent", card);
  if (!quote.ok || !("token" in quote)) throw Error("missing quote");
  b.refuseBilling();

  expect(await restartFamilyPlan("parent", card, quote.token, pressed(quote.notice.id))).toEqual({ ok: false, error: "pending" });
  expect(b.rpcs.some(rpc => rpc.name === "claim_agreed_plan_start")).toBe(false);
  expect(b.providerWrites).toHaveLength(0);
  expect(b.holds.size).toBe(0);
});

it("recovers a matching open restart after report billing is refused without resending a create", async () => {
  const b = fixture();
  const quote = await restartFamilyPlan("parent", card);
  if (!quote.ok || !("token" in quote)) throw Error("missing quote");
  b.loseCreate();
  expect(await restartFamilyPlan("parent", card, quote.token, pressed(quote.notice.id))).toEqual({ ok: false, error: "unconfirmed" });

  const key = b.startKey();
  b.refuseBilling();
  expect(await restartFamilyPlan("parent", card)).toEqual({ ok: false, error: "unconfirmed" });
  expect(b.startState()).toBe("open");
  b.plans.push({ ...b.plans[0], id: "new", status: "active", default_payment_method: "pm", metadata: { start_key: key } });
  expect(await restartFamilyPlan("parent", card)).toMatchObject({ ok: true, state: "started" });
  expect(b.providerWrites).toHaveLength(1);
  expect(b.rpcs.filter(rpc => rpc.name === "claim_agreed_plan_start")).toHaveLength(1);
});

it("a started restart writes the plan state at once, so access reopens with no webhook",async()=>{
 const b=fixture();const q=await restartFamilyPlan('parent',card);if(!q.ok||!('token'in q))throw Error('missing quote');
 const before=Date.now();expect(await restartFamilyPlan('parent',card,q.token, pressed(q.notice.id))).toMatchObject({ok:true,state:'started',access:'open'});
 const saved=b.rpcs.filter(r=>r.name==='save_child_plan_state');expect(saved).toHaveLength(1);
 expect(saved[0].body).toMatchObject({p_customer:'cus',p_kind:'paying',p_event_id:`plan-start:${card}:1`});
 expect(b.planState()).toMatchObject({kind:'paying'});
 const names=b.rpcs.map(r=>r.name);expect(names.indexOf('take_plan_read_order')).toBeLessThan(names.indexOf('save_child_plan_state'));
 expect(Date.parse(String(saved[0].body.p_event_at))).toBeLessThanOrEqual(before);
 expect(b.rpcs.filter(r=>/email/.test(r.name))).toEqual([]);
});
it("a failed plan state write does not read as a failed restart",async()=>{
 const b=fixture();const q=await restartFamilyPlan('parent',card);if(!q.ok||!('token'in q))throw Error('missing quote');
 vi.spyOn(console,'error').mockImplementation(()=>{});
 b.failSave();
 expect(await restartFamilyPlan('parent',card,q.token, pressed(q.notice.id))).toEqual({ok:true,state:'started',price:79.99,access:'pending'});
 expect(b.providerWrites).toHaveLength(1);expect(b.rpcs.some(r=>r.name==='end_family_card_operation')).toBe(true);
 expect(b.planState()).toMatchObject({kind:'ended'});
});
it("a failed plan state write and a lost webhook: the next daily re-read reopens access (#713)",async()=>{
 const b=fixture();const q=await restartFamilyPlan('parent',card);if(!q.ok||!('token'in q))throw Error('missing quote');
 vi.spyOn(console,'error').mockImplementation(()=>{});
 b.failSave();
 expect(await restartFamilyPlan('parent',card,q.token, pressed(q.notice.id))).toMatchObject({ok:true,state:'started',access:'pending'});
 expect(b.planState()).toMatchObject({kind:'ended'});
 b.saveWorks();
 const sweep=await sweepPlanReads(supabasePlanReads(b.db),{store:supabasePlanStore(b.db),provider:stripePlanProvider(f.client as Stripe)},{now:Date.now,startBy:Date.now()+60_000});
 expect(sweep).toMatchObject({due:1,read:1,changed:1,failed:0});
 const order=b.rpcs.map(r=>r.name);expect(order).toContain('note_plan_start_read_tried');
 expect(order.indexOf('note_plan_start_read_tried')).toBeLessThan(order.lastIndexOf('take_plan_read_order'));
 expect(b.rpcs.find(r=>r.name==='note_plan_start_read_tried')!.body).toEqual({p_child:'child'});
 const saved=b.rpcs.filter(r=>r.name==='save_child_plan_state').at(-1)!;
 expect(saved.body).toMatchObject({p_customer:'cus',p_kind:'paying',p_event_at:'2026-11-01T00:00:00Z'});
 expect(String(saved.body.p_event_id)).toMatch(/^plan-read:/);
 expect(b.planState()).toMatchObject({kind:'paying'});
 expect(b.providerWrites).toHaveLength(1);
});
it("a restart with no confirmed plan writes no plan state",async()=>{
 const b=fixture();const q=await restartFamilyPlan('parent',card);if(!q.ok||!('token'in q))throw Error('missing quote');
 vi.spyOn(console,'error').mockImplementation(()=>{});
 b.loseCreate();
 expect(await restartFamilyPlan('parent',card,q.token, pressed(q.notice.id))).toEqual({ok:false,error:'unconfirmed'});
 expect(b.rpcs.filter(r=>r.name==='take_plan_read_order'||r.name==='save_child_plan_state')).toEqual([]);
 expect(b.planState()).toMatchObject({kind:'ended'});
});
it("refuses foreign ownership, changed price, changed cancellation revision and pending controls before creating",async()=>{
 const b=fixture();expect(await restartFamilyPlan('foreign',card)).toMatchObject({ok:false,error:'not_found'});
 const q=await restartFamilyPlan('parent',card);if(!q.ok||!('token'in q))throw Error('missing quote');
 b.price(40);expect(await restartFamilyPlan('parent',card,q.token, pressed(q.notice.id))).toMatchObject({ok:false,error:'stale'});
 b.price(99);b.revision('cancelled');expect(await restartFamilyPlan('parent',card,q.token, pressed(q.notice.id))).toMatchObject({ok:false,error:'stale'});
 b.block();expect(await restartFamilyPlan('parent',card)).toMatchObject({ok:false,error:'pending'});expect(b.providerWrites).toHaveLength(0);
});

it("shows confirmed pause dates beside a stored plan, without moving a later renewal or a cancelled plan",async()=>{
 const clock=vi.spyOn(Date,"now").mockReturnValue(Date.parse("2026-11-15T12:00:00Z"));
 try {
  const b=fixture();
  b.pauses.push({state:"applied",quote:{weeks:2,year:2026,used:0,subscription:"sub",kind:"paid",previousCharge:"2026-12-01T18:00:00.000Z",chargeAt:"2026-12-15T18:00:00.000Z",bookId:"book",targetNumber:2,late:false,earliest:null,latest:null,shippedAt:"2026-11-01",deliveredAt:"2026-11-03",today:"2026-11-05"}});
  const plan={kind:"paying" as const,nextCharge:"2026-12-01T18:00:00.000Z",monthly:79.99};
  expect(await adjustedPlan(b.db,"parent",card,plan)).toMatchObject({nextCharge:"2026-12-15T18:00:00.000Z"});
  expect(await adjustedPlan(b.db,"parent",card,{...plan,nextCharge:"2027-01-15T18:00:00.000Z"})).toMatchObject({nextCharge:"2027-01-15T18:00:00.000Z"});
  b.cancel();expect(await adjustedPlan(b.db,"parent",card,plan)).toEqual({kind:"ending",endsOn:"2026-12-01T18:00:00.000Z",free:false});
  expect(await adjustedPlan(b.db,"parent",card,{...plan,nextCharge:"2026-12-15T18:00:00.000Z"})).toEqual({kind:"ending",endsOn:"2026-12-01T18:00:00.000Z",free:false});
  b.block();expect(await adjustedPlan(b.db,"parent",card,plan)).toEqual({kind:"unknown"});
 } finally { clock.mockRestore(); }
});

it("a paid plan cancelled after its pause began shows no date rather than a past one (#750 review)",async()=>{
 const day=86_400_000,iso=(t:number)=>new Date(t).toISOString(),start=Date.now()-20*day,end=Date.now()-6*day;
 const b=fixture();
 b.pauses.push({state:"applied",retired:true,quote:{weeks:2,year:2026,used:0,subscription:"sub",kind:"paid",previousCharge:iso(start),chargeAt:iso(end),bookId:"book",targetNumber:2,late:false,earliest:null,latest:null,shippedAt:"2026-11-01",deliveredAt:"2026-11-03",today:"2026-11-05"}});
 b.cancel();
 expect(await adjustedPlan(b.db,"parent",card,{kind:"paying",nextCharge:iso(end).replace(".000Z","+00:00"),monthly:79.99})).toEqual({kind:"unknown"});
 const later=iso(Date.now()+25*day);
 expect(await adjustedPlan(b.db,"parent",card,{kind:"paying",nextCharge:later,monthly:79.99})).toEqual({kind:"ending",endsOn:later,free:false});
});

const trialPause=(retired=false)=>({state:"applied",retired,quote:{weeks:2,year:2026,used:0,subscription:"sub",kind:"trial",previousCharge:"2026-12-08T20:42:20.000Z",chargeAt:"2026-12-22T20:42:20.000Z",bookId:"book",targetNumber:2,late:false,earliest:null,latest:null,shippedAt:"2026-11-01",deliveredAt:"2026-11-03",today:"2026-11-08"}});
const freeMonth={kind:"free_month" as const,firstCharge:"2026-12-08T20:42:20+00:00",monthly:79.99};
it("moves a stored first charge written in the database's form to the free-month pause's new date",async()=>{
 const clock=vi.spyOn(Date,"now").mockReturnValue(Date.parse("2026-11-15T12:00:00Z"));
 try {
  const b=fixture();b.pauses.push(trialPause());
  expect(await adjustedPlan(b.db,"parent",card,freeMonth)).toEqual({...freeMonth,firstCharge:"2026-12-22T20:42:20.000Z"});
  expect(await adjustedPlan(b.db,"parent",card,{...freeMonth,firstCharge:"2026-12-09T20:42:20+00:00"})).toEqual({...freeMonth,firstCharge:"2026-12-09T20:42:20+00:00"});
 } finally { clock.mockRestore(); }
});
it("shows a free month cancelled after its pause as ending on the paused trial end",async()=>{
 const clock=vi.spyOn(Date,"now").mockReturnValue(Date.parse("2026-11-15T12:00:00Z"));
 try {
  const b=fixture();b.pauses.push(trialPause(true));b.cancel();
  expect(await adjustedPlan(b.db,"parent",card,freeMonth)).toEqual({kind:"ending",endsOn:"2026-12-22T20:42:20.000Z",free:true});
  const plain=fixture();plain.cancel();
  expect(await adjustedPlan(plain.db,"parent",card,freeMonth)).toEqual({kind:"ending",endsOn:"2026-12-08T20:42:20+00:00",free:true});
  plain.block();expect(await adjustedPlan(plain.db,"parent",card,freeMonth)).toEqual({kind:"unknown"});
 } finally { clock.mockRestore(); }
});

describe("the agreement next to Confirm restart", () => {
  const quote = async () => {
    const q = await restartFamilyPlan("parent", card);
    if (!q.ok || q.state !== "preview") throw Error("missing quote");
    return q;
  };
  const confirm = (q: Awaited<ReturnType<typeof quote>>) => restartFamilyPlan("parent", card, q.token, pressed(q.notice.id));
  const names = (b: ReturnType<typeof fixture>) => b.rpcs.map((r) => r.name).filter((n) => /plan_restart$|_plan_start$/.test(n));

  it("goes into the claim of the start it pays for, before Stripe is asked to charge", async () => {
    const b = fixture(), q = await quote();
    expect(q.notice.version).toBe(MAYA_NOTICE_VERSION);
    let before: string[] = [];
    b.afterCreate(() => { before = names(b); });
    expect(await confirm(q)).toMatchObject({ ok: true, state: "started" });
    expect(before).toEqual(["preview_plan_restart", "press_plan_restart", "claim_agreed_plan_start", "send_plan_start"]);
    expect(b.rpcs.find((r) => r.name === "claim_agreed_plan_start")?.body).toMatchObject({ p_card: card, p_generation: 1, p_notice: MAYA_NOTICE_VERSION, p_preview: q.notice.id });
  });

  it("charges nobody when the notice changed after the preview, or the page is too old to say what it showed", async () => {
    const b = fixture(), q = await quote();
    b.noticeMoves();
    expect(await confirm(q)).toEqual({ ok: false, error: "notice_changed" });
    expect(await restartFamilyPlan("parent", card, q.token)).toEqual({ ok: false, error: "stale" });
    expect([b.providerWrites, b.holds.size, b.starts()]).toEqual([[], 0, { generation: 0, state: "none" }]);
  });

  it("saves the moment the parent pressed before it reads anything else, also when that press finds the plan already started", async () => {
    const b = fixture(), q = await quote(), press = { notice: q.notice.id, at: new Date(Date.now() - 4000) };
    b.loseCreate();
    expect(await restartFamilyPlan("parent", card, q.token, press)).toEqual({ ok: false, error: "unconfirmed" });
    b.plans.push({ ...b.plans[0], id: "new", status: "active", default_payment_method: "pm", metadata: { start_key: b.startKey() } });
    const again = { notice: q.notice.id, at: new Date() };
    expect(await restartFamilyPlan("parent", card, q.token, again)).toMatchObject({ ok: true, state: "started" });
    expect(b.rpcs.filter((r) => /^(press|finish)_plan_/.test(r.name)).map((r) => [r.name, r.body.p_pressed_at])).toEqual([
      ["press_plan_restart", press.at.toISOString()], ["press_plan_restart", again.at.toISOString()], ["finish_plan_start", undefined]]);
  });

  it.each([[500, "XX000", "press_plan_restart"], [500, "XX000", "claim_agreed_plan_start"], [404, "PGRST202", "press_plan_restart"], [404, "PGRST202", "claim_agreed_plan_start"]])("charges nobody and shows no price when the agreement cannot be saved: %s %s %s", async (status, code, step) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const b = fixture(), q = await quote();
    b.noticeDown(status, code, step);
    expect(await confirm(q)).toEqual({ ok: false, error: "not_saved" });
    expect(await restartFamilyPlan("parent", card)).toEqual({ ok: false, error: "not_saved" });
    expect([b.providerWrites, b.holds.size]).toEqual([[], 0]);
    log.mockRestore();
  });

  it.each([
    ["another tab restarted the plan while this press waited", async (b: ReturnType<typeof fixture>) => {
      const mine = await quote(), other = await quote();
      b.pressFails(async () => { expect(await confirm(other)).toMatchObject({ ok: true, state: "started" }); });
      return mine;
    }],
    ["another tab had already restarted the plan", async (b: ReturnType<typeof fixture>) => {
      const mine = await quote(), other = await quote();
      expect(await confirm(other)).toMatchObject({ ok: true, state: "started" });
      b.pressFails(async () => {});
      return mine;
    }],
    ["the first answer of this tab was lost", async (b: ReturnType<typeof fixture>) => {
      const mine = await quote();
      expect(await confirm(mine)).toMatchObject({ ok: true, state: "started" });
      b.pressFails(async () => {});
      return mine;
    }],
    ["another tab restarted the plan and that plan ended", async (b: ReturnType<typeof fixture>) => {
      const mine = await quote(), other = await quote();
      expect(await confirm(other)).toMatchObject({ ok: true, state: "started" });
      b.end();
      b.pressFails(async () => {});
      return mine;
    }],
  ])("does not say nothing was charged when the press cannot be saved and %s", async (_, prepare) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const b = fixture(), q = await prepare(b);
    expect(await confirm(q)).toEqual({ ok: false, error: "unconfirmed" });
    expect([b.providerWrites.length, b.starts()]).toEqual([1, { generation: 1, state: "started" }]);
    log.mockRestore();
  });

  it("does not say nothing was charged while an earlier press on the same screen may still be working", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const b = fixture(), q = await quote();
    b.claimFails(() => {});
    expect(await confirm(q)).toEqual({ ok: false, error: "not_saved" });
    b.pressFails(async () => {});
    expect(await confirm(q)).toEqual({ ok: false, error: "unconfirmed" });
    log.mockRestore();
  });

  it("does not say nothing was charged when the confirmed start was used up before a later claim failed", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const b = fixture(), q = await quote();
    b.claimFails(() => b.overtaken());
    expect(await confirm(q)).toEqual({ ok: false, error: "unconfirmed" });
    expect(b.providerWrites).toEqual([]);
    log.mockRestore();
  });

  it("does not say nothing was charged when another press sent a restart while the notice could not be saved", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const b = fixture();
    b.noticeDown(500, "XX000");
    b.sentElsewhere();
    expect(await restartFamilyPlan("parent", card)).toEqual({ ok: false, error: "unconfirmed" });
    log.mockRestore();
  });

  it("does not say nothing was charged when an earlier restart may be at Stripe and the next claim fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const b = fixture(), q = await quote();
    b.loseCreate();
    expect(await confirm(q)).toEqual({ ok: false, error: "unconfirmed" });
    b.wait();
    b.noticeDown(500, "XX000");
    expect(await restartFamilyPlan("parent", card)).toEqual({ ok: false, error: "unconfirmed" });
    log.mockRestore();
  });

  it("an agreement to one start never pays for the next, when another restart came first", async () => {
    const b = fixture(), q = await quote();
    b.afterBilling(() => b.overtaken());
    expect(await confirm(q)).toEqual({ ok: false, error: "stale" });
    expect([b.providerWrites, b.starts()]).toEqual([[], { generation: 1, state: "refused" }]);
  });

  it.each([["the notice changed", true], ["the notice is the same", false]])("Check restart asks again when the earlier restart never reached Stripe and %s", async (_, moved) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const b = fixture(), q = await quote();
    b.priceFails(true);
    b.refuseFails(true);
    await expect(confirm(q)).rejects.toThrow();
    expect(b.starts()).toEqual({ generation: 1, state: "open" });
    b.priceFails(false);
    b.refuseFails(false);
    if (moved) b.noticeMoves();
    expect(await restartFamilyPlan("parent", card)).toEqual({ ok: false, error: "unconfirmed" });
    b.wait();
    const again = await quote();
    expect(again.notice.version).toBe(MAYA_NOTICE_VERSION);
    expect([b.providerWrites, b.holds.size]).toEqual([[], 0]);
    expect(await confirm(again)).toMatchObject({ ok: true, state: "started" });
    expect([b.providerWrites.length, b.starts().generation]).toEqual([1, 2]);
    log.mockRestore();
  });

  it("when a restart may have reached Stripe and the notice changed, Check restart only looks for its answer", async () => {
    const b = fixture(), q = await quote();
    b.loseCreate();
    expect(await confirm(q)).toEqual({ ok: false, error: "unconfirmed" });
    b.noticeMoves();
    b.wait();
    expect(await restartFamilyPlan("parent", card)).toEqual({ ok: false, error: "unconfirmed" });
    expect(b.providerWrites).toHaveLength(1);
    b.plans.push({ ...b.plans[0], id: "new", status: "active", default_payment_method: "pm", metadata: { start_key: b.startKey() } });
    expect(await restartFamilyPlan("parent", card)).toMatchObject({ ok: true, state: "started" });
    expect([b.providerWrites.length, names(b).filter((n) => n === "preview_plan_restart").length]).toEqual([1, 1]);
  });
});

it("releases the route hold when the provider read fails before admission",async()=>{
 const b=fixture();const q=await restartFamilyPlan('parent',card);if(!q.ok||!('token'in q))throw Error('missing quote');
 b.failRead();await expect(restartFamilyPlan('parent',card,q.token, pressed(q.notice.id))).rejects.toThrow();
 expect(b.rpcs.some(r=>r.name==='begin_family_card_operation')).toBe(true);
 expect(b.providerWrites).toHaveLength(0);expect(b.rpcs.some(r=>r.name==='claim_agreed_plan_start')).toBe(false);
 expect(b.holds.size).toBe(0);expect(b.startState()).toBe('none');
});
it("releases the route hold when creation is uncertain",async()=>{
 const b=fixture();const q=await restartFamilyPlan('parent',card);if(!q.ok||!('token'in q))throw Error('missing quote');
 b.loseCreate();expect(await restartFamilyPlan('parent',card,q.token, pressed(q.notice.id))).toMatchObject({ok:false,error:'unconfirmed'});
 expect(b.rpcs.some(r=>r.name==='claim_agreed_plan_start')).toBe(true);
 expect(b.holds.size).toBe(0);expect(b.startState()).toBe('open');
});

for (const resolution of ["background", "team"] as const) {
 it(`releases the route hold before ${resolution} closes an uncertain start`,async()=>{
  const b=fixture();const q=await restartFamilyPlan('parent',card);if(!q.ok||!('token'in q))throw Error('missing quote');
  b.loseCreate();expect(await restartFamilyPlan('parent',card,q.token, pressed(q.notice.id))).toMatchObject({ok:false,error:'unconfirmed'});
  expect(b.holds.size).toBe(0);expect(b.startState()).toBe('open');
  const rows=supabaseCardRows(b.db);
  if(resolution==='background') {
   const row=await rows.cardRow(card);if(!row)throw Error('missing row');
   row.deletionQueued=true;
   const plan={id:'new',status:'active',defaultCard:'pm',startKey:b.startKey(),firstCharge:null};
   const result=await checkCardRow(row,{rows,stripe:{cardState:async()=>({gone:false,customerDefault:'pm',plans:[plan]}),setCustomerCard:async()=>{},setSubscriptionCard:async()=>{}},canWrite:()=>true,announcePlan:async()=>({status:'sent',emailId:'x'}),planEmailClaim:async()=> 'sent',alertTeam:async()=>({status:'sent',emailId:'x'})},Date.now()+120000);
   expect(result.plan).toBe('started');expect(b.startState()).toBe('started');
  } else {
   vi.spyOn(Date,'now').mockReturnValue(Date.now()+26*60*60*1000);
   expect(await endStuckPlanStart(b.client,{cardSetup:card,customer:'cus',generation:1,admin:'admin'},rows)).toEqual({ok:true});
   expect(b.startState()).toBe('team_ended');
  }
 });
}
it("clears a hold that an earlier request left behind",async()=>{
 const b=fixture();const q=await restartFamilyPlan('parent',card);if(!q.ok||!('token'in q))throw Error('missing quote');
 b.holds.add(card);b.failRead();await expect(restartFamilyPlan('parent',card,q.token, pressed(q.notice.id))).rejects.toThrow();
 expect(b.holds.size).toBe(0);
});

it("adds the durable first charge date to the Account tab's stored paid plan", async () => {
 const b=fixture();b.firstCharge("2026-12-13T18:00:00Z");
 expect(await adjustedPlan(b.db,"parent",card,{kind:"paying",nextCharge:"2027-01-13T18:00:00Z",monthly:59.99})).toMatchObject({monthly:59.99,firstCharge:"2026-12-13T18:00:00Z"});
});

it.each([
  [-86_400_000, false], [-600_000, false], [0, false], [120_000, false], [600_000, false], [600_001, true], [86_400_000, true],
])("uses a ten minute safety margin for a cancelled paid pause at offset %i", async (offset, future) => {
 const now=Date.parse("2026-11-09T00:00:00Z");
 const clock=vi.spyOn(Date,"now").mockReturnValue(now);
 try {
  const start=new Date(now+offset).toISOString(), end=new Date(now+offset+14*86_400_000).toISOString(), b=fixture();
  b.pauses.push({state:"applied",quote:{weeks:2,year:2026,used:0,subscription:"sub",kind:"paid",previousCharge:start,chargeAt:end,bookId:"book",targetNumber:2,late:false,earliest:null,latest:null,shippedAt:"2026-11-01",deliveredAt:"2026-11-03",today:"2026-11-05"}});
  b.cancel();
  expect(await adjustedPlan(b.db,"parent",card,{kind:"paying",nextCharge:end,monthly:79.99})).toEqual(future ? {kind:"ending",endsOn:start,free:false} : {kind:"unknown"});
 } finally { clock.mockRestore(); }
});

it("keeps a confirmed end from the provider plan", async () => {
 const b=fixture(); b.cancel();
 const ending={kind:"ending" as const,endsOn:"2026-11-09T00:01:00Z",free:false};
 const ended={kind:"ended" as const,endedOn:"2026-11-09T00:01:00Z"};
 expect(await adjustedPlan(b.db,"parent",card,ending)).toEqual(ending);
 expect(await adjustedPlan(b.db,"parent",card,ended)).toEqual(ended);
});
it("UNI-361: the pause context takes the oldest child's region before its v1 province, like _maya_family_window",async()=>{
 const contexts:Record<string,unknown>[]=[];
 const db=createClient<Database>("https://synthetic.invalid","synthetic",{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:async(input)=>{
  const name=new URL(String(input)).pathname.split('/').at(-1);
  if(name==='plan_control_context')return Response.json(contexts.shift());
  if(name==='plan_mailing_weeks')return Response.json(0);
  throw Error('Unexpected request '+name);
 }}});
 const store=supabasePauses(db,new Stripe("sk_test_region",{maxNetworkRetries:0})).store;
 const ctx=(region:Record<string,unknown>)=>({family:{timeZone:null,postal:null},province:'other',...region,child:'child',book:null,pauses:[],firstDelivered:true,blocked:false,cancelled:false});
 contexts.push(ctx({country:'CA',subdivision:'QC'}),ctx({country:'US',subdivision:'CA'}),ctx({}));
 const now=Date.parse("2026-11-09T05:30:00Z");
 const quebec=await store.context('parent',card,now);
 expect(quebec?.zone).toBe("America/Toronto");
 expect(quebec?.location).toEqual({timeZone:null,postal:null,province:'other',country:'CA',subdivision:'QC'});
 expect((await store.context('parent',card,now))?.zone).toBe("America/Los_Angeles");
 expect((await store.context('parent',card,now))?.zone).toBe("America/Vancouver");
});
it("UNI-361: reads 5-key region quotes and keeps 3-key quotes stored before the region without region keys",async()=>{
 const base={weeks:2,year:2026,used:0,subscription:'sub',kind:'trial',previousCharge:'2027-01-01T12:00:00.000Z',chargeAt:'2027-01-15T12:00:00.000Z',bookId:'book',targetNumber:2,late:false,earliest:null,latest:null,shippedAt:'2026-12-07T06:00:00Z',deliveredAt:'2026-12-09T18:00:00Z',today:'2026-12-16'};
 const region={...base,location:{timeZone:null,postal:null,province:'other',country:'CA',subdivision:'QC'}};
 const legacy={...base,targetNumber:3,late:true,location:{timeZone:null,postal:null,province:'other'}};
 const stored:unknown[]=[region,legacy];
 const admitted:unknown[]=[];
 const db=createClient<Database>("https://synthetic.invalid","synthetic",{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:async(input,init)=>{
  const name=new URL(String(input)).pathname.split('/').at(-1);
  if(name==='plan_control_operation')return Response.json({id:'op',state:'open',quote:stored.shift(),send:false});
  if(name==='admit_plan_pause'){const body=JSON.parse(String(init?.body));admitted.push(body.p_quote);return Response.json({id:'op',state:'open',quote:body.p_quote,send:true});}
  throw Error('Unexpected request '+name);
 }}});
 const pauses=supabasePauses(db,new Stripe("sk_test_region_quote",{maxNetworkRetries:0}));
 const fresh=await pauses.store.operation('parent',card,'t1');
 expect(fresh?.quote).toEqual(region);
 const old=await pauses.store.operation('parent',card,'t2');
 expect(old?.quote).toEqual(legacy);
 expect(Object.keys(old!.quote.location!)).toEqual(['timeZone','postal','province']);
 await pauses.store.admit('parent',card,'t3',fresh!.quote);
 expect((admitted[0] as {location:unknown}).location).toEqual(region.location);
});

describe("a child placed in Level 2", () => {
  const finished = (topicId: string, completed_at: string, status = "completed") => ({ child_id: "child", status, completed_at,
    result: { status: "placed", start: { levelId: `level-${topicId[0]}`, topicId } } });
  const lower = finished("2-7", "2026-12-01T00:00:00Z");
  const untouched = (b: ReturnType<typeof fixture>) => {
    expect(b.subscriptionReads()).toBe(0);
    expect(b.providerWrites).toEqual([]);
    expect(b.rpcs).toEqual([]);
    expect(b.plans).toHaveLength(1);
    expect(b.holds.size).toBe(0);
  };

  it("is refused at the price step and at the confirm step, before any call to Stripe", async () => {
    const b = fixture();
    b.tests([lower]);
    expect(await restartFamilyPlan("parent", card)).toEqual({ ok: false, error: "placed_lower" });
    expect(await restartFamilyPlan("parent", card, "a".repeat(64))).toEqual({ ok: false, error: "placed_lower" });
    untouched(b);
  });

  it("alerts staff about a blocked parent restart with no leftover hold", async () => {
    const b = fixture();
    b.tests([lower]);
    const alert = vi.fn();
    setProductObserver(alert);
    try {
      const response = await restartRoute(new Request("https://example.test/api/account/plan/restart", {
        method: "POST", headers: { origin: "https://example.test", "content-type": "application/json" },
        body: JSON.stringify({ card, action: "confirm", token: "a".repeat(64) }),
      }));
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ ok: false, error: "placed_lower" });
      expect(b.holds.size).toBe(0);
      expect(b.subscriptionReads()).toBe(0);
      expect(b.providerWrites).toHaveLength(0);
      expect(alert).toHaveBeenCalledExactlyOnceWith({ code: "billing.lower_placement_hold", attributes: { reason: "restart_refused", cardId: card } });
    } finally { setProductObserver(null); }
  });

  it("is refused on confirm when the newer test finished after the parent saw the price", async () => {
    const b = fixture();
    const quote = await restartFamilyPlan("parent", card);
    if (!quote.ok || !("token" in quote)) throw Error("missing quote");
    b.tests([lower]);
    expect(await restartFamilyPlan("parent", card, quote.token, pressed(quote.notice.id))).toEqual({ ok: false, error: "placed_lower" });
    expect(b.providerWrites).toEqual([]);
    expect(b.rpcs.some(({ name }) => name === "claim_agreed_plan_start")).toBe(false);
  });

  it("starts nothing when the newest test cannot be read", async () => {
    const b = fixture();
    b.tests("down");
    await expect(restartFamilyPlan("parent", card)).rejects.toThrow("lower placement");
    untouched(b);
  });

  it("goes by the latest finished test: an open or abandoned one changes nothing, a later Level 3 result lifts it", async () => {
    const b = fixture();
    b.tests([lower, finished("3-4", "2026-12-09T00:00:00Z", "in_progress"), finished("3-4", "2026-12-10T00:00:00Z", "abandoned")]);
    expect(await restartFamilyPlan("parent", card)).toEqual({ ok: false, error: "placed_lower" });
    b.tests([lower, finished("3-1", "2026-12-09T00:00:00Z")]);
    expect(await restartFamilyPlan("parent", card)).toMatchObject({ ok: true, state: "preview", price: 79.99 });
  });

  async function unfinished(tests: Parameters<ReturnType<typeof fixture>["tests"]>[0], landed = true) {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const b = fixture();
    const quote = await restartFamilyPlan("parent", card);
    if (!quote.ok || !("token" in quote)) throw Error("missing quote");
    b.loseCreate();
    expect(await restartFamilyPlan("parent", card, quote.token, pressed(quote.notice.id))).toEqual({ ok: false, error: "unconfirmed" });
    b.tests(tests);
    if (landed) b.plans.push({ ...b.plans[0], id: "new", status: "active", ended_at: null, default_payment_method: "pm", metadata: { start_key: b.startKey(), start_reason: "paid_restart" } });
    const seen: unknown[] = [];
    setProductObserver((event) => { seen.push(event); });
    const sweep = async () => {
      const checks = liveCardChecks("https://synthetic.invalid");
      if (!checks) throw Error("missing checks");
      const now = Date.now() + 120_000;
      return sweepCards(checks, { now: () => now, startBy: now + 60_000 });
    };
    return { b, seen, sweep };
  }
  const staffAlert = (reason: "plan_started" | "placement_unread") => ({ code: "billing.lower_placement_hold", attributes: { reason, cardId: card } });

  it("refuses a placement that arrives after the first restart check, before any create", async () => {
    const b = fixture();
    const quote = await restartFamilyPlan("parent", card);
    if (!quote.ok || !("token" in quote)) throw new Error("Missing quote");
    b.afterBilling(() => b.tests([lower]));
    expect(await restartFamilyPlan("parent", card, quote.token, pressed(quote.notice.id))).toEqual({ ok: false, error: "placed_lower" });
    expect(b.providerWrites).toHaveLength(0);
    expect(b.holds.size).toBe(0);
    expect(b.rpcs.some(({ name }) => name === "claim_agreed_plan_start")).toBe(false);
  });

  it("rechecks Stripe before releasing a reused restart hold when the second placement read is lower", async () => {
    const b = fixture();
    const quote = await restartFamilyPlan("parent", card);
    if (!quote.ok || !("token" in quote)) throw new Error("Missing quote");
    b.holds.add(card);
    b.afterBilling(() => { b.tests([lower]); b.failRead(); });
    const alert = vi.fn();
    setProductObserver(alert);
    try {
      expect(await restartFamilyPlan("parent", card, quote.token, pressed(quote.notice.id))).toEqual({ ok: false, error: "placed_lower" });
      expect(b.holds.has(card)).toBe(true);
      expect(b.providerWrites).toHaveLength(0);
      expect(alert).toHaveBeenCalledExactlyOnceWith({ code: "billing.lower_placement_hold", attributes: { reason: "retry", cardId: card } });
    } finally { setProductObserver(null); }
  });

  it.each(["lower", "unread"] as const)("alerts without changing a successful restart response when the confirmed placement is %s", async (status) => {
    const b = fixture();
    const quote = await restartFamilyPlan("parent", card);
    if (!quote.ok || !("token" in quote)) throw new Error("Missing quote");
    const alert = vi.fn();
    setProductObserver(alert);
    try {
      b.afterCreate(() => b.tests(status === "lower" ? [lower] : "down"));
      expect(await restartFamilyPlan("parent", card, quote.token, pressed(quote.notice.id))).toEqual({ ok: true, state: "started", price: 79.99, access: "open" });
      expect(b.providerWrites).toHaveLength(1);
      expect(alert).toHaveBeenCalledExactlyOnceWith(staffAlert(status === "lower" ? "plan_started" : "placement_unread"));
    } finally { setProductObserver(null); }
  });

  it.each([
    { read: "no plan", reason: null, released: true },
    { read: "matching plan", reason: "plan_found", released: true },
    { read: "Stripe unreadable", reason: "retry", released: false },
    { read: "card unreadable", reason: "retry", released: false },
    { read: "saved customer changed", reason: "customer_changed", released: false },
  ])("reconciles a leftover restart hold with $read", async ({ read, reason, released }) => {
    const b = fixture();
    const quote = await restartFamilyPlan("parent", card);
    if (!quote.ok || !("token" in quote)) throw new Error("Missing quote");
    const writes = b.providerWrites.length;
    const alert = vi.fn();
    setProductObserver(alert);
    try {
      b.holds.add(card);
      b.tests([lower]);
      if (read === "matching plan") b.plans.push({ id: "matched", status: "active", customer: "cus", metadata: { card_setup: card } });
      if (read === "Stripe unreadable") b.failRead();
      if (read === "card unreadable") b.failCardRead();
      if (read === "saved customer changed") b.changeCustomer();
      expect(await restartFamilyPlan("parent", card, quote.token, pressed(quote.notice.id))).toEqual({ ok: false, error: "placed_lower" });
      expect(b.holds.has(card)).toBe(!released);
      expect(b.providerWrites).toHaveLength(writes);
      if (reason) expect(alert).toHaveBeenCalledExactlyOnceWith({ code: "billing.lower_placement_hold", attributes: { reason, cardId: card } });
      else expect(alert).not.toHaveBeenCalled();
    } finally { setProductObserver(null); }
  });

  it("an unfinished restart that did reach Stripe is refused to the parent, and the sweep records its plan and tells staff once", async () => {
    const { b, seen, sweep } = await unfinished([lower]);
    try {
      expect(await restartFamilyPlan("parent", card)).toEqual({ ok: false, error: "placed_lower" });
      expect(b.startState()).toBe("open");
      expect(b.planState()).toMatchObject({ kind: "ended" });

      expect(await sweep()).toMatchObject({ due: 1, checked: 1, plans: 1, failed: 0 });
      expect(b.startState()).toBe("started");
      expect(b.rpcs.find(({ name }) => name === "finish_plan_start")!.body).toMatchObject({ p_card: card, p_state: "started", p_subscription: "new" });
      expect(b.planState()).toMatchObject({ kind: "paying" });
      expect(seen).toEqual([staffAlert("plan_started")]);

      await sweep();
      expect(seen).toEqual([staffAlert("plan_started")]);
      expect(b.providerWrites).toHaveLength(1);
    } finally { setProductObserver(null); }
  });

  it("an unfinished restart that never reached Stripe stays open, with no plan and no second charge", async () => {
    const { b, seen, sweep } = await unfinished([lower], false);
    try {
      expect(await sweep()).toMatchObject({ checked: 1, plans: 0, failed: 0 });
      expect(b.startState()).toBe("open");
      expect(b.planState()).toMatchObject({ kind: "ended" });
      expect(b.providerWrites).toHaveLength(1);
      expect(seen).toEqual([]);
    } finally { setProductObserver(null); }
  });

  it.each<[string, Parameters<ReturnType<typeof fixture>["tests"]>[0], unknown[]]>([["is at Level 3", [finished("3-4", "2026-12-01T00:00:00Z")], []], ["cannot be read", "down", [staffAlert("placement_unread")]]])(
    "the sweep records a lost restart's plan when the newest test %s", async (_name, tests, alerts) => {
      const { b, seen, sweep } = await unfinished(tests);
      try {
        expect(await sweep()).toMatchObject({ plans: 1, failed: 0 });
        expect(b.startState()).toBe("started");
        expect(b.planState()).toMatchObject({ kind: "paying" });
        expect(seen).toEqual(alerts);
      } finally { setProductObserver(null); }
    });
});
