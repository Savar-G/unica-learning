import Stripe from "stripe";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only",()=>({}));
import { startPlan } from "@/lib/stripe";
import { memoryBilling } from "@/lib/billing-memory";
import type { ReferralReservation, StartReferral } from "@/lib/referrals";

function fixture(paid=false,freeMonth=false) {
 const billing=memoryBilling({children:[{parentId:"p",childId:"c",firstName:"Synthetic",card:{id:"card",customer:"cus",saved:true}}],subscriptions:paid?[{id:"old",customer:"cus",status:"canceled",defaultCard:"pm"}]:[],freeMonth});
 const requests:URLSearchParams[]=[];const order:string[]=[];
 const s=new Stripe("sk_test_start_referral",{maxNetworkRetries:0,httpClient:Stripe.createFetchHttpClient(async(input,init)=>{
  const u=new URL(String(input)),method=init?.method??"GET",body=new URLSearchParams(String(init?.body??""));
  if(u.pathname==="/v1/subscriptions"&&method==="GET")return Response.json({data:paid?[{id:"old",status:"canceled",customer:"cus",metadata:{},created:1,items:{data:[]}}]:[],has_more:false});
  if(u.pathname==="/v1/products/unica_math")return Response.json({id:"unica_math"});
  if(u.pathname==="/v1/prices")return Response.json({data:[{id:"price",active:true,product:"unica_math",currency:"cad",unit_amount:7999,recurring:{interval:"month",interval_count:1,usage_type:"licensed"}}],has_more:false});
  if(u.pathname==="/v1/customers/cus")return Response.json({id:"cus",invoice_settings:{default_payment_method:{id:"pm",type:"card"}}});
  if(u.pathname==="/v1/subscriptions"&&method==="POST"){order.push("charge");requests.push(body);return Response.json({id:"new",status:body.has("trial_end")?"trialing":"active",customer:"cus",metadata:{start_key:body.get("metadata[start_key]")},created:2,items:{data:[]},trial_end:body.get("trial_end")?Number(body.get("trial_end")):null});}
  throw Error("Unexpected provider path "+u.pathname);
 })});
 const reservation:ReferralReservation={id:"op",key:"durable",parent:"p",child:"c",customer:"cus",invoice:null,subscription:null,coupon:"half",product:"unica_math",cents:7999,state:"reserved",createdAt:0,startKey:"start",allowed:true,policy:"clear"};
 const referrals:StartReferral={async settle(){},async reserve(input){order.push("reserve");return {...reservation,startKey:input.key};}};
 return{billing,s,referrals,requests,order};
}
it("reserves and attaches the referral before an immediate paid Restart can charge",async()=>{
 const f=fixture(true);const result=await startPlan(f.s,{cardSetup:"card",customer:"cus",currency:"CAD",price:79.99,deliveryConfirmed:false,purpose:"restart"},undefined,f.billing.store,f.referrals);
 expect(result.ok).toBe(true);expect(f.order).toEqual(["reserve","charge"]);expect(f.requests[0].get("discounts[0][coupon]")).toBe("half");expect(f.requests[0].has("trial_end")).toBe(false);
});
it("leaves the shared 30-day trial free and does not reserve or use its coupon",async()=>{
 const f=fixture(false,true);await startPlan(f.s,{cardSetup:"card",customer:"cus",currency:"CAD",price:79.99,deliveryConfirmed:true},undefined,f.billing.store,f.referrals);
 expect(f.order).toEqual(["charge"]);expect(f.requests[0].has("trial_end")).toBe(true);expect(f.requests[0].has("discounts[0][coupon]")).toBe(false);
});
it("uses the referral on the first payment of a family with no free month",async()=>{
 const f=fixture();expect(await startPlan(f.s,{cardSetup:"card",customer:"cus",currency:"CAD",price:79.99,deliveryConfirmed:true},undefined,f.billing.store,f.referrals)).toMatchObject({ok:true});
 expect(f.order).toEqual(["reserve","charge"]);expect(f.requests[0].get("discounts[0][coupon]")).toBe("half");expect(f.requests[0].has("trial_end")).toBe(false);
});
it("sends no immediate charge when durable referral admission fails",async()=>{
 const f=fixture(true);f.referrals.reserve=async()=>{throw Error("Database admission failed");};await expect(startPlan(f.s,{cardSetup:"card",customer:"cus",currency:"CAD",price:79.99,deliveryConfirmed:false,purpose:"restart"},undefined,f.billing.store,f.referrals)).rejects.toThrow("admission failed");expect(f.requests).toHaveLength(0);
 expect(f.billing.planStarts.get("card")?.at(-1)).toMatchObject({state:"refused"});
});

const start={cardSetup:"card",customer:"cus",currency:"CAD" as const,price:79.99,deliveryConfirmed:true};
describe("while an earlier start of the family still holds the referral reward",()=>{
 const waiting=(state:ReferralReservation["state"],open:boolean)=>{
  const f=fixture(),settled:string[]=[];let undecided=true;
  const operation:ReferralReservation={id:"earlier",key:"k",parent:"p",child:"d",customer:"cus",invoice:null,subscription:null,coupon:"half",product:"unica_math",cents:5999,state,createdAt:0,startKey:"earlier",allowed:true,policy:"clear"};
  const store={...f.billing.store,
   claimPlanStart:async(...args:Parameters<typeof f.billing.store.claimPlanStart>)=>{if(undecided)throw Error("plan start admission: plan_start_reward_undecided");return f.billing.store.claimPlanStart(...args);},
   cardRow:async(id:string)=>{settled.push(`row ${id}`);return id==="earlier card"?null:f.billing.store.cardRow(id);},
   rewardStartsToSettle:async()=>[{card:"earlier card",purpose:"initial" as const,open,operation}]};
  const referrals:StartReferral={...f.referrals,settle:async o=>{settled.push(o.id);undecided=false;}};
  return{...f,store,referrals,settled,decide:()=>{undecided=false;}};
 };
 it("settles that start first, then starts at once",async()=>{
  const f=waiting("reserved",false);expect(await startPlan(f.s,start,undefined,f.store,f.referrals)).toMatchObject({ok:true});
  expect(f.settled).toEqual(["row card","earlier","row card"]);expect(f.requests).toHaveLength(1);
 });
 it("looks for the plan of a start that is still open, and does not read a payment that is already on record",async()=>{
  const f=waiting("absent",true);expect(await startPlan(f.s,start,undefined,f.store,f.referrals)).toEqual({ok:false,error:"unavailable"});
  expect(f.settled).toEqual(["row card","row earlier card"]);expect(f.requests).toHaveLength(0);expect(f.billing.planStarts.get("card")).toBeUndefined();
 });
 it("sends and saves nothing while Stripe cannot be read, and the next press can start",async()=>{
  const f=waiting("applied",false),log=vi.spyOn(console,"error").mockImplementation(()=>{});
  try{expect(await startPlan(f.s,start,undefined,f.store,{...f.referrals,settle:async()=>{throw Error("Stripe down");}})).toEqual({ok:false,error:"unavailable"});}finally{log.mockRestore();}
  expect(f.requests).toHaveLength(0);expect(f.billing.planStarts.get("card")).toBeUndefined();
  f.decide();expect(await startPlan(f.s,start,undefined,f.store,f.referrals)).toMatchObject({ok:true});
 });
});
const withSignup=(f:ReturnType<typeof fixture>,answer:{coupon:string}|"missing"|null)=>({...f.referrals,signupDiscount:async({customer}:{customer:string})=>{expect(customer).toBe("cus");f.order.push("signup");return answer;}});
it.each(["initial","restart"] as const)("charges nothing on a %s when the family's saved sign-up discount cannot be added",async purpose=>{
 const f=fixture(purpose==="restart");
 expect(await startPlan(f.s,{...start,purpose},undefined,f.billing.store,withSignup(f,"missing"))).toEqual({ok:false,error:"signup_discount"});
 expect(f.requests).toHaveLength(0);expect(f.order).toEqual(["signup"]);
 expect(f.billing.planStarts.get("card")??[]).toHaveLength(0);
});
it("answers unconfirmed when the discount is missing and an earlier start may have reached Stripe",async()=>{
 const f=fixture();f.s.subscriptions.create=(async()=>{throw new Stripe.errors.StripeConnectionError({message:"lost",type:"api_error"});}) as never;
 expect(await startPlan(f.s,start,undefined,f.billing.store,f.referrals)).toEqual({ok:false,error:"unconfirmed"});
 vi.useFakeTimers({now:Date.now()+120_000});
 try{expect(await startPlan(f.s,start,undefined,f.billing.store,withSignup(f,"missing"))).toEqual({ok:false,error:"unconfirmed"});}finally{vi.useRealTimers();}
});
it("reads the card once when the discount is missing, so the answer never depends on a later read",async()=>{
 const f=fixture();let reads=0;
 const store={...f.billing.store,cardRow:async(id:string)=>{if(reads++)throw Error("Database down");return f.billing.store.cardRow(id);}};
 expect(await startPlan(f.s,start,undefined,store,withSignup(f,"missing"))).toEqual({ok:false,error:"signup_discount"});
 expect(reads).toBe(1);expect(f.requests).toHaveLength(0);
});
it("puts the saved sign-up discount on the first charge, and keeps the referral for another month",async()=>{
 const f=fixture();expect(await startPlan(f.s,start,undefined,f.billing.store,withSignup(f,{coupon:"school"}))).toMatchObject({ok:true});
 expect(f.order).toEqual(["signup","signup","charge"]);expect(f.requests[0].get("discounts[0][coupon]")).toBe("school");expect(f.requests[0].has("discounts[1][coupon]")).toBe(false);
});
it.each([null,"missing"] as const)("sends nothing when a sibling used the sign-up discount, or it went away, while this press waited: %s",async later=>{
 const f=fixture();let reads=0;
 const referrals={...f.referrals,signupDiscount:async()=>reads++?later:{coupon:"school"}};
 expect(await startPlan(f.s,start,undefined,f.billing.store,referrals)).toEqual({ok:false,error:"unconfirmed"});
 expect(f.requests).toHaveLength(0);expect(f.billing.planStarts.get("card")?.at(-1)?.state).toBe("refused");
});
it("sends nothing when free days appear after the discount was chosen, and the next press can start",async()=>{
 const f=fixture(false,true);expect(await startPlan(f.s,start,undefined,f.billing.store,withSignup(f,{coupon:"school"}))).toEqual({ok:false,error:"signup_discount"});
 expect(f.requests).toHaveLength(0);expect(f.billing.planStarts.get("card")).toBeUndefined();
 expect(await startPlan(f.s,start,undefined,f.billing.store,withSignup(f,null))).toMatchObject({ok:true});
});
it.each([{monthlyCents:7999,free:true},{monthlyCents:5999,free:false}])("sends nothing when the admitted terms are not the ones the admin read: %j",async expected=>{
 const f=fixture();expect(await startPlan(f.s,{...start,expect:expected},undefined,f.billing.store,f.referrals)).toEqual({ok:false,error:"offer_changed"});
 expect(f.requests).toHaveLength(0);expect(f.billing.planStarts.get("card")).toBeUndefined();
 expect(await startPlan(f.s,{...start,expect:{monthlyCents:7999,free:false}},undefined,f.billing.store,f.referrals)).toMatchObject({ok:true});
});
