// @vitest-environment happy-dom
import { createElement, createRef, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach,beforeEach,expect,it,vi } from "vitest";
import { ReferralCard,type ReferralEntryHandle } from "@/components/referral-card";
import { keepReferralDraft } from "@/lib/referral-draft";
const overview={code:"U-OWNOWN1",shareUrl:"https://unica.test/start?referral=U-OWNOWN1",rewardsEarned:2,rewardsRemaining:1,pendingReferrals:3,appliedCode:null as string|null,canApply:true};
let host:HTMLDivElement,root:Root;
beforeEach(()=>{(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT=true;keepReferralDraft("",localStorage);host=document.createElement("div");document.body.append(host);root=createRoot(host);});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();});
async function render(result:unknown){vi.stubGlobal("fetch",vi.fn().mockResolvedValue(Response.json(result)));await act(async()=>root.render(createElement(ReferralCard)));}
it("shows accurate counts and a visible input label",async()=>{await render({ok:true,overview});expect(host.textContent).toContain("3 pending referrals. 2 rewards earned. 1 rewards remaining.");const input=host.querySelector("input")!;expect(host.querySelector(`label[for="${input.id}"]`)?.textContent).toBe("Referral code");});
it("shows no invented counts after a read failure",async()=>{await render({ok:false,error:"unavailable"});expect(host.textContent).toContain("could not confirm");expect(host.textContent).not.toContain("0 rewards");expect(host.querySelector("input")).toBeNull();});
it("retains an invalid code and stops card navigation until confirmation",async()=>{
 keepReferralDraft("U-TYPED11",localStorage);const ref=createRef<ReferralEntryHandle>();
 const fetch=vi.fn().mockResolvedValueOnce(Response.json({ok:true,overview})).mockResolvedValue(Response.json({ok:false,error:"invalid"}));vi.stubGlobal("fetch",fetch);
 await act(async()=>root.render(createElement(ReferralCard,{entryOnly:true,ref})));let confirmed=true;await act(async()=>{confirmed=await ref.current!.confirm();});expect(confirmed).toBe(false);expect(host.querySelector("input")!.value).toBe("U-TYPED11");expect(host.textContent).toContain("could not use this referral code");
});
it("brings the reason into view when a code is refused",async()=>{
 keepReferralDraft("U-TYPED11",localStorage);const ref=createRef<ReferralEntryHandle>();const seen:(string|null)[]=[];
 const scroll=vi.spyOn(Element.prototype,"scrollIntoView").mockImplementation(function(this:Element){seen.push(this.textContent);});
 const frames:(()=>void)[]=[];vi.stubGlobal("requestAnimationFrame",(run:()=>void)=>frames.push(run));
 vi.stubGlobal("fetch",vi.fn().mockResolvedValueOnce(Response.json({ok:true,overview})).mockResolvedValue(Response.json({ok:false,error:"invalid"})));
 await act(async()=>root.render(createElement(ReferralCard,{entryOnly:true,ref})));await act(async()=>{await ref.current!.confirm();});frames.forEach(run=>run());
 expect(seen).toHaveLength(1);expect(seen[0]).toContain("could not use this referral code");scroll.mockRestore();
});
it("does not overwrite a confirmed code with a new share draft",async()=>{
 keepReferralDraft("U-NEWNEW1",localStorage);await render({ok:true,overview:{...overview,appliedCode:"U-CONFIRM1",canApply:false}});expect(host.textContent).toContain("Referral code confirmed: U-CONFIRM1");expect(host.querySelector("input")).toBeNull();
});
it("reports copy failure and keeps a selectable code",async()=>{await render({ok:true,overview});Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async()=>{throw Error("Denied");}}});const button=[...host.querySelectorAll("button")].find(b=>b.textContent==="Copy code")!;await act(async()=>button.click());expect(host.textContent).toContain("We could not copy it");expect(host.textContent).toContain("U-OWNOWN1");});
const FREE="Your free month stays.";
const confirmIn=async(keepsFreeMonth?:boolean)=>{
 const after={...overview,appliedCode:"U-SOURCE1",canApply:false,...(keepsFreeMonth===undefined?{}:{keepsFreeMonth})};
 const before={...overview,...(keepsFreeMonth===undefined?{}:{keepsFreeMonth})};
 vi.stubGlobal("fetch",vi.fn().mockResolvedValueOnce(Response.json({ok:true,overview:before})).mockResolvedValue(Response.json({ok:true,overview:after})));
 const ref=createRef<ReferralEntryHandle>();await act(async()=>root.render(createElement(ReferralCard,{ref})));
 const input=host.querySelector("input")!;await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(input,"U-SOURCE1");input.dispatchEvent(new Event("input",{bubbles:true}));});
 const scope=host.textContent!;let ok=false;await act(async()=>{ok=await ref.current!.confirm();});expect(ok).toBe(true);return{scope,after:host.textContent!};
};
it.each([["a new family with no saved card",undefined],["a family whose free month has ended or who saved under the new checkout",false]] as const)("never promises a free month to %s",async(_,keeps)=>{
 const {scope,after}=await confirmIn(keeps);
 expect(scope).toContain("The discount covers each enrolled child, including the sibling price. Separate referrals give separate discounted months.");
 expect(scope).not.toContain(FREE);expect(after).not.toContain(FREE);
 expect(after).toContain("Referral code confirmed: U-SOURCE1. Your family gets 50% off one paid month for each enrolled child.");
 expect(after).toContain("Referral code confirmed.");expect(after).not.toMatch(/ {2}/);
});
it("keeps the free month line for a family that saved a card under the old offer",async()=>{
 const {scope,after}=await confirmIn(true);
 expect(scope).toContain("The discount covers each enrolled child, including the sibling price. Your free month stays. Separate referrals give separate discounted months.");
 expect(after).toContain("Referral code confirmed: U-SOURCE1. Your family gets 50% off one paid month for each enrolled child. Your free month stays.");
 expect(after).toContain("Referral code confirmed. Your free month stays.");
});
