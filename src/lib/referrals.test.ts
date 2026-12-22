import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { FREE_MONTH_READ_MS, applyReferral, reconcileReferralInvoice, recordReferralInvoice, recoverReferrals, referralOverview, referralStarts, type ReferralInvoice, type ReferralProvider, type ReferralReservation } from "@/lib/referrals";
import { memoryReferrals } from "@/lib/referrals-memory";
import { memoryTransport } from "@/lib/email-delivery-memory";
import { sendReferralRewards } from "@/lib/referral-email";

const origin = "https://unica.test";
function fixture() {
  let time = 1_800_000_000_000;
  const memory = memoryReferrals(() => time);
  memory.addFamily("source", "U-SOURCE1", ["a", "b"]);
  memory.addFamily("new", "U-NEWNEW1", ["c", "d"]);
  const invoices = new Map<string, ReferralInvoice>();
  const applied: ReferralReservation[] = [], withdrawn: ReferralReservation[] = [];
  const fail = { history: false, afterApply: false, mode: false };
  const provider: ReferralProvider = {
    async invoices(customer) { if (fail.history) throw Error("History unreadable"); return [...invoices.values()].filter(i => i.customer === customer).map(i => ({ ...i, couponIds: [...i.couponIds] })); },
    async invoice(id) { const i = invoices.get(id); if (!i) throw Error("Missing invoice"); return { ...i, modeMatches: !fail.mode, couponIds: [...i.couponIds] }; },
    async coupon() { return { id: "half", product: "unica_math" }; },
    async apply(invoice, reservation) { if (!invoices.get(invoice.id)!.couponIds.includes("half")) { applied.push({ ...reservation }); invoices.get(invoice.id)!.couponIds = ["half"]; } if (fail.afterApply) throw Error("Response lost"); },
    async withdraw(invoice, reservation) { withdrawn.push(reservation); invoices.get(invoice.id)!.couponIds = []; },
    async startResult(r) { const i = [...invoices.values()].find(i => i.startKey === r.startKey); return { invoice: i ?? null, absent: !i }; },
  };
  const services = { store: memory.store, provider };
  const invoice = (id: string, child: string, over: Partial<ReferralInvoice> = {}) => {
    const item: ReferralInvoice = { id, customer: `cus-${child}`, subscription: `sub-${child}`, status: "paid", cents: 7999, paidCents: 4000,
      paidAt: time + 1000, actualPayment: true, modeMatches: true, program: true, monthly: true, renewal: true, risk: "clear", couponIds: [], otherDiscount: false, ...over };
    invoices.set(id, item); return item;
  };
  const redeem = () => applyReferral("new", " u-source1 ", services, origin);
  const earn = async (id = "paid", child = "c") => { const i = invoice(id, child); await recordReferralInvoice(i, services); return i; };
  return { memory, services, fail, invoice, invoices, applied, withdrawn, redeem, earn, advance: (ms: number) => { time += ms; } };
}
const draft = { status: "draft" as const, paidCents: 0, paidAt: null, actualPayment: false };

describe("referral public commands", () => {
  it("releases a reserved discount after a definitive full-price payment and keeps it for the next renewal", async () => {
    const f = fixture(); await f.redeem();
    const invoice = f.invoice("paid-without-discount", "c", draft);
    f.services.provider.apply = async () => { throw Error("Invoice finalized before the write"); };
    await expect(reconcileReferralInvoice(invoice.id, f.services)).rejects.toThrow("finalized");
    invoice.status = "paid"; invoice.paidCents = 7999; invoice.actualPayment = true; invoice.paidAt = 1_800_000_001_000;
    await reconcileReferralInvoice(invoice.id, f.services);
    expect(f.memory.snapshot().operations.find(o => o.invoice === invoice.id)?.state).toBe("absent");
    let applied = false;
    f.services.provider.apply = async () => { applied = true; };
    f.invoice("later-renewal", "c", draft);
    await reconcileReferralInvoice("later-renewal", f.services);
    expect(applied).toBe(true);
  });
  it("refuses a stale reward email recipient after correction and sends only to the current family", async () => {
    const f = fixture(); await f.redeem(); await f.earn();
    f.memory.addFamily("correct", "U-CORRECT1", []);
    const base = f.services.store.command.bind(f.services.store);
    let changed = false;
    f.services.store.command = async command => {
      if (command.action === "email_claim" && !changed) {
        changed = true;
        const preview = await base({ action: "preview", parent: "new", code: "U-CORRECT1", actor: "admin", reason: "Correct family" });
        await base({ action: "correct", parent: "new", actor: "admin", preview: preview.preview!.token });
      }
      return base(command);
    };
    const mail = memoryTransport();
    await sendReferralRewards(f.services.store, mail.transport, origin, () => true);
    expect(mail.delivered).toHaveLength(0);
    await sendReferralRewards(f.services.store, mail.transport, origin, () => true);
    expect(mail.delivered.map(m => m.to)).toEqual(["correct@example.test"]);
  });
  it("keeps an incoming benefit after a credit-funded zero initial invoice, including replay", async () => {
    const f = fixture();
    await f.redeem();
    const reservation = await referralStarts(f.services).reserve({ card: "card-c", customer: "cus-c", key: "zero-start", cents: 7999 });
    expect(reservation).not.toBeNull();
    const zero = f.invoice("zero-start-invoice", "c", { status: "paid", paidCents: 0, actualPayment: false, renewal: false, startKey: "zero-start", couponIds: ["half"] });
    await recordReferralInvoice(zero, f.services);
    await recordReferralInvoice(zero, f.services);
    f.invoice("next-paid-renewal", "c", draft);
    await reconcileReferralInvoice("next-paid-renewal", f.services);
    expect(f.applied).toHaveLength(1);
    expect(f.applied[0].invoice).toBe("next-paid-renewal");
    expect(f.memory.snapshot().rewards.filter(r => r.kind === "earned")).toHaveLength(0);
  });
  it("does not transfer a reward while an email result is unknown", async () => {
    const f = fixture(); await f.redeem(); await f.earn();
    f.memory.addFamily("correct", "U-CORRECT1", []);
    const mail = memoryTransport(); mail.answerNext("lose_answer");
    await sendReferralRewards(f.services.store, mail.transport, origin, () => true);
    const preview = await f.services.store.command({ action: "preview", parent: "new", code: "U-CORRECT1", actor: "admin", reason: "Correct family" });
    expect(await f.services.store.command({ action: "correct", parent: "new", actor: "admin", preview: preview.preview!.token })).toMatchObject({ ok: false, error: "email_pending" });
    expect(f.memory.snapshot().rewards.find(r => r.kind === "earned")?.parent).toBe("source");
  });
  it("tracks a committed finalized discount through revocation until the monthly invoice is paid", async () => {
    const f = fixture();
    await f.redeem();
    const qualifying = await f.earn();
    const renewal = f.invoice("source-renewal", "a", draft);
    await reconcileReferralInvoice(renewal.id, f.services);
    renewal.status = "open";
    qualifying.risk = "revoke";
    f.services.provider.withdraw = async () => "committed";
    await reconcileReferralInvoice(renewal.id, f.services);
    expect(f.memory.snapshot().operations.find(o => o.invoice === renewal.id)?.state).toBe("applied");
    renewal.status = "paid"; renewal.paidCents = 4000; renewal.actualPayment = true; renewal.paidAt = qualifying.paidAt! + 1000;
    await reconcileReferralInvoice(renewal.id, f.services);
    expect(f.memory.snapshot().operations.find(o => o.invoice === renewal.id)?.state).toBe("used");
    expect(f.applied).toHaveLength(1);
  });
  it("normalizes a permanent code and never exposes the other family's identity", async () => {
    const f = fixture(); const result = await f.redeem();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.overview.appliedCode).toBe("U-SOURCE1");
    expect(result.overview.shareUrl).toBe("https://unica.test/start?referral=U-NEWNEW1");
    expect(Object.keys(result.overview).sort()).toEqual(["appliedCode","benefitApplied","canApply","code","keepsFreeMonth","pendingReferrals","rewardsEarned","rewardsRemaining","shareUrl"]);
    expect((await referralOverview("source", f.services, origin))).toMatchObject({ ok: true, overview: { pendingReferrals: 1 } });
  });
  it.each([
    ["trial", { paidCents: 0, cents: 0, actualPayment: false }],
    ["failed", { status: "open", actualPayment: false }],
    ["manual", { actualPayment: false }],
    ["other product", { program: false }],
    ["one-off", { subscription: null }],
  ] as const)("does not qualify a %s invoice", async (_name, over) => {
    const f = fixture(); await f.redeem(); await recordReferralInvoice(f.invoice("no", "c", over), f.services);
    expect(f.memory.snapshot().rewards.filter(r => r.kind === "earned")).toHaveLength(0);
  });
  it("serializes duplicate and concurrent sibling payments into one reward and notification", async () => {
    const f = fixture(); await f.redeem();
    const first = f.invoice("first", "c"), sibling = f.invoice("sibling", "d");
    await Promise.all([first,first,sibling,sibling].map(i => recordReferralInvoice(i, f.services)));
    expect(f.memory.snapshot().rewards.filter(r => r.kind === "earned")).toHaveLength(1);
    const transport = memoryTransport();
    await Promise.all([sendReferralRewards(f.services.store, transport.transport, origin, () => true),sendReferralRewards(f.services.store, transport.transport, origin, () => true)]);
    expect(transport.delivered).toHaveLength(1);
    expect(transport.delivered[0].text).not.toContain("new");
  });
  it("keeps an unknown email claim and recovers refused or deferred sends", async () => {
    const f = fixture(); await f.redeem(); await f.earn();
    const transport = memoryTransport(); transport.answerNext("refuse", "lose_answer");
    await sendReferralRewards(f.services.store, transport.transport, origin, () => false);
    await sendReferralRewards(f.services.store, transport.transport, origin, () => true);
    await sendReferralRewards(f.services.store, transport.transport, origin, () => true);
    await sendReferralRewards(f.services.store, transport.transport, origin, () => true);
    expect(transport.delivered).toHaveLength(1);
    expect(f.memory.snapshot().rewards.find(r => r.kind === "earned")?.email).toBe("unknown");
  });
  it.each([7999,5999,3999])( "discounts the existing %i-cent invoice without changing its price", async cents => {
    const f = fixture(); await f.redeem(); f.invoice("draft", "c", { ...draft, cents });
    await reconcileReferralInvoice("draft", f.services);
    expect(f.applied[0]).toMatchObject({ cents, coupon: "half" });
    expect(f.invoices.get("draft")!.cents).toBe(cents);
  });
  it("never consumes a zero trial or replaces an unrelated discount", async () => {
    const f = fixture(); await f.redeem();
    f.invoice("zero", "c", { ...draft, cents: 0 }); f.invoice("other", "c", { ...draft, otherDiscount: true });
    await reconcileReferralInvoice("zero", f.services); await reconcileReferralInvoice("other", f.services);
    expect(f.applied).toHaveLength(0); expect(f.memory.snapshot().operations).toHaveLength(0);
  });
  it("freezes enrolled children, excludes assessment-only children and admits later children only to later rewards", async () => {
    const f = fixture(); f.memory.addChild("new", "assessment", false); await f.redeem();
    f.invoice("first", "c", draft); await reconcileReferralInvoice("first", f.services);
    f.memory.addChild("new", "later");
    const incoming = f.memory.snapshot().rewards.find(r => r.kind === "incoming")!;
    expect([...incoming.children.keys()].sort()).toEqual(["c","d"]);
    f.invoice("later-invoice", "later", draft); await reconcileReferralInvoice("later-invoice", f.services);
    expect(f.applied).toHaveLength(1);
  });
  it("lets an active sibling use separate later rewards while another sibling waits", async () => {
    const f = fixture(); await f.redeem(); await f.earn();
    f.memory.addFamily("second", "U-SECOND1", ["e"]);
    await applyReferral("second","U-SOURCE1",f.services,origin);
    await recordReferralInvoice(f.invoice("second-paid","e"), f.services);
    f.invoice("a-one", "a", draft); await reconcileReferralInvoice("a-one", f.services);
    Object.assign(f.invoices.get("a-one")!, { status: "paid", paidCents: 4000, actualPayment: true, couponIds: ["half"] });
    await recordReferralInvoice(f.invoices.get("a-one")!, f.services);
    f.invoice("a-two", "a", draft); await reconcileReferralInvoice("a-two", f.services);
    expect(f.applied.map(o => o.invoice)).toEqual(["a-one","a-two"]);
    const rs=f.memory.snapshot().rewards.filter(r=>r.parent==="source");
    expect(rs[0].children.get("b")).toBe("unused"); expect(rs).toHaveLength(2);
  });
  it("retains the reservation after accepted write/response loss and retries no second benefit", async () => {
    const f = fixture(); await f.redeem(); f.invoice("draft","c",draft); f.fail.afterApply = true;
    await expect(reconcileReferralInvoice("draft",f.services)).rejects.toThrow("Response lost");
    f.advance(60*86400000); f.fail.afterApply = false;
    await recoverReferrals(f.services,()=>true);
    expect(f.applied).toHaveLength(1); expect(f.memory.snapshot().operations).toHaveLength(1);
  });
  it("says why a customer could not be checked, without the customer's id", async () => {
    const f = fixture(); f.invoice("one", "a");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    f.services.provider.invoices = async () => { throw Object.assign(new Error("No such customer: 'cus-a'"), { code: "resource_missing" }); };
    expect((await recoverReferrals(f.services, () => true)).failed).toBeGreaterThan(0);
    expect(log).toHaveBeenCalledWith("[referrals] customer not checked", "resource_missing");
    f.services.provider.invoices = async () => { throw Object.assign(new Error("Too many requests for cus-a"), { type: "StripeRateLimitError", statusCode: 429 }); };
    await recoverReferrals(f.services, () => true);
    expect(log).toHaveBeenCalledWith("[referrals] customer not checked", "StripeRateLimitError 429");
    expect(JSON.stringify(log.mock.calls)).not.toContain("cus-");
    log.mockRestore();
  });
  it("keeps an uncertain immediate start even when no subscription is yet visible", async () => {
    const f = fixture(); await f.redeem();
    const reservation = await referralStarts(f.services).reserve({card:"card",customer:"cus-c",key:"frozen",cents:5999});
    expect(reservation).toMatchObject({cents:5999,startKey:"frozen"}); f.advance(100*86400000);
    await recoverReferrals(f.services,()=>true);
    expect(f.memory.snapshot().operations[0].state).toBe("reserved");
    const again=await referralStarts(f.services).reserve({card:"card",customer:"cus-c",key:"frozen",cents:7999});
    expect(again?.cents).toBe(5999);
  });
  it("freezes the absence of a reward under the immediate-start key", async () => {
    const f=fixture(); const starts=referralStarts(f.services);
    expect(await starts.reserve({card:"a",customer:"cus-a",key:"no-discount",cents:7999})).toBeNull();
    await f.redeem(); await f.earn();
    expect(await starts.reserve({card:"a",customer:"cus-a",key:"no-discount",cents:7999})).toBeNull();
    expect(await starts.reserve({card:"a",customer:"cus-a",key:"later-key",cents:7999})).not.toBeNull();
  });
  it.each(["hold","revoke"] as const)("withdraws an unused discount on current %s risk",async risk=>{
    const f=fixture();await f.redeem();const paid=await f.earn();f.invoice("benefit","a",draft);await reconcileReferralInvoice("benefit",f.services);
    paid.risk=risk;await recordReferralInvoice(paid,f.services);await reconcileReferralInvoice("benefit",f.services);
    expect(f.withdrawn).toHaveLength(1);expect(f.invoices.get("benefit")!.couponIds).toEqual([]);
    if(risk==="hold"){paid.risk="clear";await recordReferralInvoice(paid,f.services);await reconcileReferralInvoice("benefit",f.services);expect(f.invoices.get("benefit")!.couponIds).toEqual(["half"]);}
  });
  it("keeps used discounts and rejects reordered risk revival",async()=>{
    const f=fixture();await f.redeem();const paid=await f.earn();f.invoice("used","a",draft);await reconcileReferralInvoice("used",f.services);
    const used=f.invoices.get("used")!;Object.assign(used,{status:"paid",paidCents:4000,couponIds:["half"]});await recordReferralInvoice(used,f.services);
    await f.services.store.command({action:"risk",parent:"new",invoice:paid.id,risk:"revoke",readOrder:1000});
    await f.services.store.command({action:"risk",parent:"new",invoice:paid.id,risk:"clear",readOrder:999});
    const reward=f.memory.snapshot().rewards.find(r=>r.kind==="earned")!;
    expect(reward.risk).toBe("revoke");expect(reward.children.get("a")).toBe("used");expect(reward.children.get("b")).toBe("unused");
  });
  it("refuses self-referral, unreadable history, old paid families and a wrong provider mode",async()=>{
    const f=fixture();expect(await applyReferral("source","U-SOURCE1",f.services,origin)).toMatchObject({ok:false,error:"self_referral"});
    f.fail.history=true;expect(await f.redeem()).toMatchObject({ok:false,error:"unavailable"});f.fail.history=false;
    f.invoice("old","d",{actualPayment:false});expect(await f.redeem()).toMatchObject({ok:false,error:"already_paid"});
    f.fail.mode=true;await expect(reconcileReferralInvoice("old",f.services)).rejects.toThrow("mode mismatch");
  });
  it("counts invalid attempts and makes retries of a confirmed code idempotent",async()=>{
    const f=fixture();await f.redeem();await f.redeem();expect(f.memory.snapshot().rewards.filter(r=>r.kind==="incoming")).toHaveLength(1);
    for(let i=0;i<11;i++)await applyReferral("new","unknown",f.services,origin);
    expect(await applyReferral("new","unknown",f.services,origin)).toMatchObject({ok:false,error:"rate_limited"});
  });
  it("retains lifetime payment history and other entitlements after child and source-family deletion",async()=>{
    const f=fixture();await f.redeem();await f.earn();f.memory.deleteChild("new","c");
    expect(f.memory.snapshot().families.find(f=>f.id==="new")?.hadPaid).toBe(true);
    f.memory.deleteFamily("new");expect(f.memory.snapshot().rewards.filter(r=>r.parent==="source"&&r.kind==="earned")).toHaveLength(1);
    f.invoice("survivor","b",draft);await reconcileReferralInvoice("survivor",f.services);expect(f.applied).toHaveLength(1);
  });
  it("audits a previewed correction without creating another award or rewriting used benefits",async()=>{
    const f=fixture();await f.redeem();await f.earn();f.memory.addFamily("correct","U-CORRECT1",["z"]);
    f.invoice("used","a",draft);await reconcileReferralInvoice("used",f.services);
    const p=await f.services.store.command({action:"preview",parent:"new",actor:"admin",code:"U-CORRECT1",reason:"Correct code supplied"});
    expect(p.preview?.unused).toBe(2);
    await f.services.store.command({action:"correct",parent:"new",actor:"admin",preview:p.preview!.token});
    expect(f.memory.snapshot().audits).toHaveLength(1);expect(f.memory.snapshot().rewards.filter(r=>r.kind==="earned")).toHaveLength(1);
    expect(f.memory.snapshot().rewards.find(r=>r.kind==="earned")!.parent).toBe("source");
  });
});

it("returns an unused cancelled invoice benefit to the same child's paid Restart",async()=>{
 const f=fixture();await f.redeem();f.invoice("old-unpaid","c",draft);await reconcileReferralInvoice("old-unpaid",f.services);
 let retired=0;f.services.provider.retire=async()=>{retired++;return "absent";};
 const result=await referralStarts(f.services).reserve({card:"card",customer:"cus-c",key:"restart",cents:5999});
 expect(retired).toBe(1);expect(result?.coupon).toBe("half");expect(f.memory.snapshot().operations.map(o=>o.state)).toEqual(["absent","reserved"]);
});
it("reads the qualifying payment again before an earned discount can be dispatched",async()=>{
 const f=fixture();await f.redeem();const source=await f.earn();source.risk="revoke";
 f.invoice("draft","a",draft);await reconcileReferralInvoice("draft",f.services);
 expect(f.applied).toHaveLength(0);expect(f.memory.snapshot().rewards.find(r=>r.kind==="earned")!.risk).toBe("revoke");
});
it("keeps a confirmed incoming benefit after the source code is removed by deletion",async()=>{
 const f=fixture();await f.redeem();f.memory.deleteFamily("source");const result=await referralOverview("new",f.services,origin);
 expect(result).toMatchObject({ok:true,overview:{appliedCode:null,benefitApplied:true,canApply:false}});
});
it("waits for an actual subscription payment after a manual paid mark",async()=>{
 const f=fixture();await f.redeem();await recordReferralInvoice(f.invoice("manual","c",{actualPayment:false}),f.services);
 expect(f.memory.snapshot().rewards.filter(r=>r.kind==="earned")).toHaveLength(0);
 f.advance(2000);await f.earn("actual","c");expect(f.memory.snapshot().rewards.filter(r=>r.kind==="earned")).toHaveLength(1);
});

describe("the old offer's free month on the referral overview", () => {
  it("is false for a family with no old-offer card, including when no read is wired", async () => {
    const f = fixture();
    expect(await referralOverview("new", f.services, origin)).toMatchObject({ ok: true, overview: { keepsFreeMonth: false } });
    expect(await referralOverview("new", { ...f.services, freeMonth: async () => false }, origin)).toMatchObject({ ok: true, overview: { keepsFreeMonth: false } });
  });
  it("is true only when the family's read says it saved a card under the old offer", async () => {
    const f = fixture();
    const freeMonth = vi.fn(async (parent: string) => parent === "new");
    expect(await referralOverview("new", { ...f.services, freeMonth }, origin)).toMatchObject({ ok: true, overview: { keepsFreeMonth: true } });
    expect(await referralOverview("source", { ...f.services, freeMonth }, origin)).toMatchObject({ ok: true, overview: { keepsFreeMonth: false } });
    expect(freeMonth).toHaveBeenCalledWith("new");
  });
  it("carries the answer after a code is confirmed", async () => {
    const f = fixture();
    const result = await applyReferral("new", "U-SOURCE1", { ...f.services, freeMonth: async () => true }, origin);
    expect(result).toMatchObject({ ok: true, overview: { appliedCode: "U-SOURCE1", keepsFreeMonth: true } });
  });
  it("makes no promise when the read fails, and still shows the referral details", async () => {
    const f = fixture();
    const failing = { ...f.services, freeMonth: async () => { throw Error("Card read failed"); } };
    expect(await referralOverview("new", failing, origin)).toMatchObject({ ok: true, overview: { code: "U-NEWNEW1", keepsFreeMonth: false } });
    const throwing = { ...f.services, freeMonth: () => { throw Error("Sync failure"); } };
    expect(await referralOverview("new", throwing, origin)).toMatchObject({ ok: true, overview: { keepsFreeMonth: false } });
  });
});

describe("a slow free-month read", () => {
  it("drops the sentence instead of holding the referral details", async () => {
    vi.useFakeTimers();
    try {
      const f = fixture();
      const pending = referralOverview("new", { ...f.services, freeMonth: () => new Promise<boolean>(() => {}) }, origin);
      await vi.advanceTimersByTimeAsync(FREE_MONTH_READ_MS);
      expect(await pending).toMatchObject({ ok: true, overview: { code: "U-NEWNEW1", keepsFreeMonth: false } });
    } finally { vi.useRealTimers(); }
  });
});

it.each([["a zero-dollar invoice", 0, "absent"], ["a discounted payment", 4000, "used"]] as const)("settles an earlier start from Stripe's answer: %s", async (_name, paidCents, state) => {
  for (const known of [false, true]) {
    const f = fixture(); await f.redeem();
    const starts = referralStarts(f.services), held = await starts.reserve({ card: "card", customer: "cus-c", key: "first", cents: 7999 });
    await starts.settle(held!);
    expect(f.memory.snapshot().operations[0].state, "Stripe has no plan yet").toBe("reserved");
    f.invoice("in-first", "c", { startKey: "first", renewal: false, paidCents, actualPayment: paidCents > 0, couponIds: ["half"] });
    await starts.settle({ ...held!, invoice: known ? "in-first" : null });
    expect(f.memory.snapshot().operations.map((o) => o.state)).toEqual([state]);
  }
});
