// @vitest-environment happy-dom
import {act,createElement} from "react";
import {createRoot, type Root} from "react-dom/client";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {CancelPlan,PlanControl} from "@/components/account-plan";
const f=vi.hoisted(()=>({refresh:vi.fn(),fetch:vi.fn()}));
vi.mock("next/navigation",()=>({useRouter:()=>({refresh:f.refresh})}));
let container:HTMLDivElement,root:Root;
beforeEach(()=>{vi.resetAllMocks();vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);vi.stubGlobal("fetch",f.fetch);container=document.createElement('div');document.body.append(container);root=createRoot(container);});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();vi.unstubAllGlobals();});
async function click(text:string){const button=[...container.querySelectorAll('button')].find(b=>b.textContent===text);if(!button)throw Error('Button missing: '+text);await act(async()=>button.click());}
const preview={ok:true,state:'preview',token:'a'.repeat(64),weeks:1,remaining:5,year:2026,charge:'December 15, 2026',earliest:'November 20, 2026',latest:'December 2, 2026',late:false,targetNumber:2};
it('shows server dates before confirmation and retains the exact token after an uncertain answer',async()=>{
 f.fetch.mockResolvedValueOnce(Response.json(preview)).mockResolvedValueOnce(Response.json({ok:false,error:'pending'},{status:409})).mockResolvedValueOnce(Response.json({...preview,state:'applied'}));
 await act(async()=>root.render(createElement(PlanControl,{cardId:'card',name:'Leah',mode:'pause'})));
 await click('Pause plan');expect(f.fetch).not.toHaveBeenCalled();await click('Review new dates');
 expect(container.textContent).toContain('Next charge: December 15, 2026.');expect(container.textContent).toContain('November 20, 2026 to December 2, 2026');expect(container.textContent).toContain('5 weeks remain in 2026');
 await click('Confirm pause');expect(container.querySelector('[role="alert"]')?.textContent).toContain('cannot confirm');expect(f.refresh).not.toHaveBeenCalled();
 await click('Confirm pause');expect(f.refresh).toHaveBeenCalledTimes(1);
 const calls=f.fetch.mock.calls.map(c=>JSON.parse(c[1].body));expect(calls.map(c=>c.action)).toEqual(['preview','confirm','confirm']);expect(calls[1].token).toBe(calls[2].token);
});
it('states the late cutoff without assigning dates to the later workbook',async()=>{
 f.fetch.mockResolvedValue(Response.json({...preview,late:true,targetNumber:3}));
 await act(async()=>root.render(createElement(PlanControl,{cardId:'card',name:'Leah',mode:'pause'})));await click('Pause plan');await click('Review new dates');
 expect(container.textContent).toContain('The next workbook keeps its mailing range.');expect(container.textContent).toContain('applies from workbook 3');
});
it('reviews immediate paid Restart and never adds a free month or delay',async()=>{
 f.fetch.mockResolvedValueOnce(Response.json({ok:true,state:'preview',price:49,currency:'CAD',token:'b'.repeat(64),notice:{id:'n0',version:'2026-12-22'}})).mockResolvedValueOnce(Response.json({ok:true,state:'started',price:49}));
 await act(async()=>root.render(createElement(PlanControl,{cardId:'card',name:'Leah',mode:'restart'})));await click('Restart plan');await click('Review price');
 expect(container.textContent).toContain('We charge no more than CAD 49.00 immediately');expect(container.textContent).toContain('If a referral reward applies, this charge is CAD 24.50.');expect(container.textContent).toContain('Your regular price is CAD 49.00 a month');expect(container.textContent).toContain('A restart has no free month.');
 await click('Confirm restart');expect(f.refresh).toHaveBeenCalledTimes(1);expect(container.textContent).toContain('We will prepare');
});
it('keeps cancellation visibly unresolved for a pending command',async()=>{
 f.fetch.mockResolvedValue(Response.json({ok:false,error:'pending'},{status:409}));
 await act(async()=>root.render(createElement(CancelPlan,{cardId:'card',name:'Leah',consequence:'The plan ends.'})));await click('Cancel plan');await click('Yes, cancel plan');
 expect(f.refresh).not.toHaveBeenCalled();expect(container.querySelector('[role="alert"]')?.textContent).toContain('could not confirm cancellation');
});
it('checks a pending pause after a reload without sending a new confirmation',async()=>{
 f.fetch.mockResolvedValue(Response.json({...preview,state:'applied'}));
 await act(async()=>root.render(createElement(PlanControl,{cardId:'card',name:'Leah',mode:'pause',pending:true})));
 await click('Check pause');expect(f.fetch).toHaveBeenCalledTimes(1);expect(JSON.parse(f.fetch.mock.calls[0][1].body).action).toBe('preview');expect(f.refresh).toHaveBeenCalledTimes(1);
});
it('shows Update card after a confirmed payment refusal and asks for a new price review',async()=>{
 f.fetch.mockResolvedValueOnce(Response.json({ok:true,state:'preview',price:49,currency:'CAD',token:'b'.repeat(64),notice:{id:'n0',version:'2026-12-22'}}))
  .mockResolvedValueOnce(Response.json({ok:false,error:'payment_refused'},{status:409}));
 await act(async()=>root.render(createElement(PlanControl,{cardId:'card',name:'Leah',mode:'restart'})));
 await click('Restart plan');await click('Review price');await click('Confirm restart');
 expect(container.querySelector('[role="alert"]')?.textContent).toContain('Your payment did not go through');
 expect([...container.querySelectorAll('button')].map(b=>b.textContent)).toContain('Update card');
 expect([...container.querySelectorAll('button')].map(b=>b.textContent)).toContain('Review price');
 expect(f.refresh).not.toHaveBeenCalled();
});
it('tells a parent whose St. Matthew\'s discount is missing to email us',async()=>{
 f.fetch.mockResolvedValueOnce(Response.json({ok:true,state:'preview',price:49,currency:'CAD',token:'b'.repeat(64),notice:{id:'n0',version:'2026-12-22'}})).mockResolvedValueOnce(Response.json({ok:false,error:'signup_discount'},{status:409}));
 await act(async()=>root.render(createElement(PlanControl,{cardId:'card',name:'Leah',mode:'restart'})));
 await click('Restart plan');await click('Review price');await click('Confirm restart');
 expect(container.querySelector('[role="alert"]')?.textContent).toBe("Your St. Matthew's discount is not on this plan yet. Please email us and we will add it. contact@unicalearning.com.");
});
it.each(['allowance','not_delivered','unsupported','stale','pending','unconfirmed','needs_team','no_card','payment_refused','signup_discount','not_agreed','not_ended','failed','lost'])('never tells a parent that nothing was charged after the error %s',async error=>{
 const quote=()=>Response.json({ok:true,state:'preview',price:49,currency:'CAD',token:'b'.repeat(64),notice:{id:'n0',version:'2026-12-22'}});
 f.fetch.mockResolvedValueOnce(quote());
 if(error==='lost')f.fetch.mockRejectedValueOnce(new Error('lost'));else f.fetch.mockResolvedValueOnce(Response.json({ok:false,error},{status:409})).mockResolvedValueOnce(quote());
 await act(async()=>root.render(createElement(PlanControl,{cardId:'card',name:'Leah',mode:'restart'})));
 await click('Restart plan');await click('Review price');await click('Confirm restart');
 const words=container.querySelector('[role="alert"]')?.textContent;expect(words).toBeTruthy();expect(words).not.toMatch(/nothing|not (been )?charged/i);
});
it('keeps the restart confirmation after the refresh turns the control into Pause',async()=>{
 f.fetch.mockResolvedValueOnce(Response.json({ok:true,state:'preview',price:49,currency:'CAD',token:'b'.repeat(64),notice:{id:'n0',version:'2026-12-22'}})).mockResolvedValueOnce(Response.json({ok:true,state:'started',price:49}));
 await act(async()=>root.render(createElement(PlanControl,{cardId:'card',name:'Leah',mode:'restart'})));await click('Restart plan');await click('Review price');await click('Confirm restart');
 await act(async()=>root.render(createElement(PlanControl,{cardId:'card',name:'Leah',mode:'pause'})));
 expect(container.querySelector('[role="status"]')?.textContent).toBe('The paid plan has restarted. We will prepare the next workbook from the current learning profile.');
 expect(container.textContent).not.toContain('The pause is saved.');
});
it('says the pause is saved after a confirmed pause',async()=>{
 f.fetch.mockResolvedValueOnce(Response.json(preview)).mockResolvedValueOnce(Response.json({...preview,state:'applied'}));
 await act(async()=>root.render(createElement(PlanControl,{cardId:'card',name:'Leah',mode:'pause'})));await click('Pause plan');await click('Review new dates');await click('Confirm pause');
 expect(container.querySelector('[role="status"]')?.textContent).toBe('The pause is saved. Your mailing and charge dates have changed.');
});
const restartQuote=(id:string,version:string)=>Response.json({ok:true,state:'preview',price:79.99,currency:'CAD',token:'t',notice:{id,version}});
it('shows the agreement next to Confirm restart, linked to that version of the notice, and sends back which one it was',async()=>{
 f.fetch.mockResolvedValueOnce(restartQuote('n1','2026-12-20')).mockResolvedValueOnce(Response.json({ok:true,state:'started',price:79.99}));
 await act(async()=>root.render(createElement(PlanControl,{cardId:'card',name:'Leah',mode:'restart'})));await click('Restart plan');
 expect(container.textContent).not.toContain('you agree');await click('Review price');
 expect(container.textContent).toContain('By restarting the plan, you agree to our terms and to how Maya, our AI Teaching Assistant, works.');
 expect(container.querySelector('.plan-agree a:last-of-type')?.getAttribute('href')).toBe('/account/maya-notice?version=2026-12-20');
 await click('Confirm restart');
 expect(JSON.parse(String(f.fetch.mock.calls.at(-1)?.[1]?.body))).toMatchObject({action:'confirm',token:'t',notice:'n1'});
});
it('shows the price and the new notice again when the notice changed before Confirm restart',async()=>{
 f.fetch.mockResolvedValueOnce(restartQuote('n1','2026-12-20')).mockResolvedValueOnce(Response.json({ok:false,error:'not_agreed'},{status:409})).mockResolvedValueOnce(restartQuote('n2','2026-12-22'));
 await act(async()=>root.render(createElement(PlanControl,{cardId:'card',name:'Leah',mode:'restart'})));
 await click('Restart plan');await click('Review price');await click('Confirm restart');
 expect(f.fetch).toHaveBeenCalledTimes(3);
 expect(container.querySelector('[role="alert"]')?.textContent).toBe('The notice about how Maya works changed. Read the new notice, then confirm again. Questions? Email contact@unicalearning.com.');
 expect(container.querySelector('.plan-agree a:last-of-type')?.getAttribute('href')).toBe('/account/maya-notice?version=2026-12-22');
 expect(container.textContent).toContain('Confirm restart');
});
it('does not say that the notice changed when only the restart did',async()=>{
 f.fetch.mockResolvedValueOnce(restartQuote('n1','2026-12-22')).mockResolvedValueOnce(Response.json({ok:false,error:'not_agreed'},{status:409})).mockResolvedValueOnce(restartQuote('n2','2026-12-22'));
 await act(async()=>root.render(createElement(PlanControl,{cardId:'card',name:'Leah',mode:'restart'})));
 await click('Restart plan');await click('Review price');await click('Confirm restart');
 expect(container.querySelector('[role="alert"]')?.textContent).toBe('The plan or its dates changed. Review the new dates before you confirm. contact@unicalearning.com.');
 expect(container.textContent).toContain('Confirm restart');
});
it.each([
 ['the other restart went through',Response.json({ok:true,state:'started',price:79.99}),'The paid plan has restarted. We will prepare the next workbook from the current learning profile.'],
 ['the other restart is not confirmed',Response.json({ok:false,error:'unconfirmed'},{status:409}),'We cannot confirm this change yet. Check again before you make another change or delete the account. contact@unicalearning.com.'],
])('says one true thing when the notice changed while another tab restarted the plan: %s',async(_,answer,words)=>{
 f.fetch.mockResolvedValueOnce(restartQuote('n1','2026-12-20')).mockResolvedValueOnce(Response.json({ok:false,error:'not_agreed'},{status:409})).mockResolvedValueOnce(answer);
 await act(async()=>root.render(createElement(PlanControl,{cardId:'card',name:'Leah',mode:'restart'})));
 await click('Restart plan');await click('Review price');await click('Confirm restart');
 expect([...container.querySelectorAll('[role="status"],[role="alert"]')].map(e=>e.textContent)).toEqual([words]);
 expect(container.textContent).not.toContain('Nothing was charged');
});
it('reviews a US restart in US dollars',async()=>{
 f.fetch.mockResolvedValueOnce(Response.json({ok:true,state:'preview',price:55.99,currency:'USD',token:'b'.repeat(64),notice:{id:'n0',version:'2026-12-22'}}));
 await act(async()=>root.render(createElement(PlanControl,{cardId:'card',name:'Leah',mode:'restart'})));await click('Restart plan');await click('Review price');
 expect(container.textContent).toContain('We charge no more than USD 55.99 immediately');expect(container.textContent).toContain('this charge is USD 27.99');expect(container.textContent).not.toContain('CAD');
});
it('offers no Confirm restart without the agreement it would be made with',async()=>{
 f.fetch.mockResolvedValueOnce(Response.json({ok:true,state:'preview',price:79.99,currency:'CAD',token:'t'})).mockResolvedValueOnce(Response.json({ok:false,error:'unconfirmed'},{status:409}));
 await act(async()=>root.render(createElement(PlanControl,{cardId:'card',name:'Leah',mode:'restart'})));await click('Restart plan');
 for(let tries=0;tries<2;tries++){
  await click('Review price');
  expect(container.textContent).not.toContain('Confirm restart');
  expect(container.querySelector('[role="alert"]')?.textContent).toBe('We cannot confirm this change yet. Check again before you make another change or delete the account. contact@unicalearning.com.');
 }
});
it('asks for a new agreement from Check restart when the earlier restart never went out',async()=>{
 f.fetch.mockResolvedValueOnce(restartQuote('n3','2026-12-22')).mockResolvedValueOnce(Response.json({ok:true,state:'started',price:79.99}));
 await act(async()=>root.render(createElement(PlanControl,{cardId:'card',name:'Leah',mode:'restart',pending:true})));await click('Check restart');
 expect(container.textContent).toContain('By restarting the plan, you agree to our terms');await click('Confirm restart');
 expect(JSON.parse(String(f.fetch.mock.calls.at(-1)?.[1]?.body))).toMatchObject({action:'confirm',token:'t',notice:'n3'});
});
