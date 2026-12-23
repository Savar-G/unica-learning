import Stripe from "stripe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { reconcileReferralInvoice, recordFamilyPayments, recoverReferrals, referralStarts, refreshReferralHistory, type ReferralReservation } from "@/lib/referrals";
import { memoryReferrals } from "@/lib/referrals-memory";
import { REFERRAL_COUPON_ID, stripeReferrals } from "@/lib/referral-stripe";

const START = 1_800_000_000, KIDS = ["one", "two", "three"];
interface Paper { id: string; child: string; status: string; paid: number; at: number | null; half?: boolean; start?: boolean; refunded?: boolean; dispute?: string; outside?: number }
type Answer = Record<string, unknown> | null;

async function world(...papers: Paper[]) {
  const memory = memoryReferrals(() => START * 1000), invoices = new Map(papers.map((p) => [p.id, p])), plans = new Map(KIDS.map((k) => [k, "active"]));
  memory.addFamily("friend", "U-FRIEND1", ["friend"]);
  memory.addFamily("family", "U-FAMILY1", KIDS);
  await memory.store.command({ action: "apply", parent: "family", code: "U-FRIEND1" });
  const lie: { list?: (raw: Record<string, unknown>[], after: string | null) => Record<string, unknown>[] | null; direct?: (raw: Answer) => Answer; answer?: (path: string, query: URLSearchParams) => Answer | undefined; param?: string } = {};
  const page = (data: unknown[]) => ({ object: "list", data, has_more: false });
  const raw = (p: Paper) => ({ id: p.id, object: "invoice", customer: `cus-${p.child}`, livemode: false, status: p.status, subtotal: 7999, amount_paid: p.paid, amount_paid_off_stripe: p.outside ?? 0, status_transitions: { paid_at: p.at && START + p.at },
    billing_reason: p.start ? "subscription_create" : "subscription_cycle", discounts: p.half ? [{ id: `di_${p.id}`, source: { type: "coupon", coupon: REFERRAL_COUPON_ID } }] : [], parent: { subscription_details: { subscription: `sub_${p.child}`, metadata: { start_key: `start-${p.child}` } } } });
  const answer = (method: string, url: URL, body: URLSearchParams): Answer => {
    const query = url.searchParams, [, , what, id, part] = url.pathname.split("/"), of = (prefix: string) => invoices.get(id.slice(prefix.length))!;
    const lied = lie.answer?.(url.pathname, query);
    if (lied !== undefined) return lied;
    if (part === "lines") return page([{ id: "il", pricing: { price_details: { price: "price" } }, parent: { subscription_item_details: { proration: false } }, discounts: [] }]);
    if (part === "void") { invoices.get(id)!.status = "void"; return raw(invoices.get(id)!); }
    if (what === "invoices" && id && method === "DELETE") { invoices.delete(id); return { id, object: "invoice", deleted: true }; }
    if (what === "invoices" && id && method === "POST") invoices.get(id)!.half = body.has("discounts[0][coupon]");
    if (what === "invoices" && id) { const p = invoices.get(id), found = p ? raw(p) : null; return lie.direct ? lie.direct(found) : found; }
    if (what === "invoices") {
      const mine = [...invoices.values()].filter((p) => `cus-${p.child}` === query.get("customer")).map(raw), after = query.get("starting_after"), told = lie.list ? lie.list(mine, after) : mine;
      return told && { ...page(told), has_more: !after && told.length > 0 && !!lie.list && told.length < mine.length && "more" in lie };
    }
    if (what === "customers") return id ? { id, livemode: false, discount: null } : page([...KIDS.map((k) => ({ id: `cus-${k}`, livemode: false, metadata: { parent_id: "family" } })), { id: "cus-friend", livemode: false, metadata: { parent_id: "friend" } }]);
    if (what === "subscriptions") {
      const plan = (k: string) => ({ id: `sub_${k}`, livemode: false, customer: `cus-${k}`, status: plans.get(k) ?? "active", metadata: { start_key: `start-${k}` }, items: { has_more: false, data: [{ price: { product: "unica_math" } }] } });
      return id ? plan(id.slice(4)) : page([plan(query.get("customer")!.slice(4))]);
    }
    if (what === "prices") return { id, livemode: false, product: "unica_math", recurring: { interval: "month", interval_count: 1 } };
    if (what === "invoice_payments") { const p = invoices.get(query.get("invoice")!)!; return page(p.outside ? [] : [{ id: `inpay_${p.id}`, invoice: p.id, status: "paid", amount_paid: p.paid, payment: { type: "payment_intent", payment_intent: `pi_${p.id}` } }]); }
    if (what === "payment_intents") return { id, livemode: false, customer: `cus-${of("pi_").child}`, status: "succeeded", amount_received: of("pi_").paid, latest_charge: `ch_${id.slice(3)}` };
    if (what === "charges") return { id, livemode: false, customer: `cus-${of("ch_").child}`, paid: true, status: "succeeded", captured: true, amount_captured: of("ch_").paid, amount_refunded: of("ch_").refunded ? of("ch_").paid : 0, disputed: !!of("ch_").dispute };
    if (what === "disputes") { const { dispute } = invoices.get(query.get("charge")!.slice(3))!; return page(dispute ? [{ id: "dp", livemode: false, status: dispute }] : []); }
    throw new Error(`Unexpected Stripe request ${url.pathname}`);
  };
  const client = new Stripe("sk_test_agreement", { maxNetworkRetries: 0, httpClient: Stripe.createFetchHttpClient(async (input, init) => {
    const url = new URL(String(input)), told = answer(init?.method ?? "GET", url, new URLSearchParams(String(init?.body ?? "")));
    return told ? Response.json(told) : Response.json({ error: { type: "invalid_request_error", code: "resource_missing", param: lie.param ?? (url.pathname === "/v1/invoices" ? "customer" : "id"), message: "No such object" } }, { status: 404 });
  }) });
  const provider = stripeReferrals(client, false), services = { store: memory.store, provider: { ...provider, coupon: async () => ({ id: REFERRAL_COUPON_ID, product: "unica_math" }) } }, starts = referralStarts(services);
  const reserve = (child: string, key = `start-${child}`) => starts.reserve({ card: child, customer: `cus-${child}`, key, cents: 7999 });
  const state = () => ({ rewards: memory.snapshot().rewards.map((r) => `${r.kind} ${r.risk}`).sort(), operations: memory.snapshot().operations.map((o) => o.state) });
  const nothingChanges = async (run: () => Promise<unknown>, why: RegExp | string = "history incomplete") => {
    const before = state();
    await expect(run()).rejects.toThrow(why);
    expect(state()).toEqual(before);
  };
  return { memory, invoices, plans, lie, services, starts, reserve, state, nothingChanges, reconcile: (id: string) => reconcileReferralInvoice(id, services),
    held: async (child: string, invoice: string, result: "applied" | "used") => {
      const operation = await reserve(child);
      await memory.store.command({ action: "finish", operation: operation!.id, invoice, subscription: `sub_${child}`, result });
      return { ...operation!, invoice, subscription: `sub_${child}`, state: result } as ReferralReservation;
    } };
}
const early = (over: Partial<Paper> = {}): Paper => ({ id: "early", child: "one", status: "paid", paid: 7999, at: 60, ...over });
const late = (over: Partial<Paper> = {}): Paper => ({ id: "late", child: "two", status: "paid", paid: 7999, at: 120, ...over });
const change = (id: string, over: Record<string, unknown>) => (raw: Record<string, unknown>[]) => raw.map((i) => i.id === id ? { ...i, ...over } : i);
const without = (id: string) => (raw: Record<string, unknown>[]) => raw.filter((i) => i.id !== id);

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => { log = vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "info").mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

describe("the list and the invoice itself disagree about a payment", () => {
  it.each([["not paid", { status: "open", amount_paid: 0, status_transitions: { paid_at: null } }], ["paid with nothing", { amount_paid: 0 }], ["paid with less", { amount_paid: 100 }], ["paid later", { status_transitions: { paid_at: START + 900 } }], ["void", { status: "void", amount_paid: 0 }]])("changes nothing when the list shows the family's first payment as %s", async (_name, over) => {
    const w = await world(early(), late({ refunded: true }));
    w.lie.list = change("early", over);
    await w.nothingChanges(() => w.reconcile("early"));
    expect(log).toHaveBeenCalledWith("[referrals] Referral history incomplete", expect.stringContaining("early"));
    expect(JSON.stringify(log.mock.calls)).not.toContain("cus-");
    w.lie.list = undefined;
    await w.reconcile("late");
    expect(w.state().rewards).toEqual(["earned clear", "incoming clear"]);
  });
  it.each(["the refund's webhook", "recovery"])("changes nothing on %s when the list shows a payment on record as not paid", async (caller) => {
    const w = await world(early(), late());
    await w.reconcile("early");
    w.invoices.get("late")!.refunded = true;
    w.lie.list = change("early", { status: "open", amount_paid: 0 });
    if (caller === "recovery") expect((await recoverReferrals(w.services, () => true)).failed).toBeGreaterThan(0);
    else await w.nothingChanges(() => w.reconcile("late"));
    expect(w.state().rewards).toEqual(["earned clear", "incoming clear"]);
  });
});

describe("an invoice that only a discount knows", () => {
  it.each(["used", "applied"] as const)("changes nothing while Stripe leaves out the invoice of a discount that is %s", async (result) => {
    const w = await world(early({ start: true, half: true, paid: 4000 }), late({ refunded: true }));
    await w.held("one", "early", result);
    w.lie.list = without("early");
    await w.nothingChanges(() => w.reconcile("late"));
    w.lie.list = undefined;
    await w.reconcile("late");
    expect(w.state()).toEqual({ rewards: ["earned clear", "incoming clear"], operations: ["used"] });
  });
  it("changes nothing when a used discount is gone from its paid invoice", async () => {
    const w = await world(early({ start: true, half: true, paid: 4000 }), late({ refunded: true }));
    await w.held("one", "early", "used");
    w.lie.list = change("early", { discounts: [] });
    await w.nothingChanges(() => w.reconcile("late"));
  });
});

describe("a discount is given back only when its invoice shows that it was not used", () => {
  const unused = { "leaves out the discount": { discounts: [] }, "shows nothing paid": { amount_paid: 0 }, "shows it void": { status: "void", amount_paid: 0 } };
  it.each(Object.entries(unused))("keeps the discount when the list %s", async (_name, over) => {
    const w = await world(early({ start: true, half: true, paid: 4000 })), operation = await w.held("one", "early", "applied");
    w.lie.list = change("early", over);
    for (const run of [() => w.reconcile("early"), () => w.starts.settle(operation), () => w.reserve("one", "again")]) await w.nothingChanges(run);
    w.lie.list = undefined;
    await w.reconcile("early");
    expect(w.state().operations).toEqual(["used"]);
  });
  it.each(Object.entries(unused))("keeps the discount when only the invoice itself %s", async (_name, over) => {
    const w = await world(early({ start: true, half: true, paid: 4000 })), operation = await w.held("one", "early", "applied");
    w.lie.direct = (raw) => ({ ...raw, ...over });
    for (const run of [() => w.reconcile("early"), () => w.starts.settle(operation), () => w.reserve("one", "again")]) await w.nothingChanges(run);
  });
  it.each(["/v1/prices/price", "/v1/customers/cus-one", "/v1/subscriptions/sub_one"])("keeps the discount when %s is missing, not the invoice", async (path) => {
    const w = await world(early({ start: true, half: true, status: "open", paid: 0, at: null }));
    await w.held("one", "early", "applied");
    w.plans.set("one", "canceled");
    w.lie.answer = (asked) => asked === path ? null : undefined;
    await w.nothingChanges(() => w.reserve("one", "again"), "No such object");
  });
  it.each([["its plan still runs", "active", undefined], ["the list still has it", "canceled", (raw: Record<string, unknown>[]) => raw]])("keeps the discount when the invoice is missing and %s", async (_name, status, list) => {
    const w = await world(early({ start: true, half: true, status: "draft", paid: 0, at: null }));
    await w.held("one", "early", "applied");
    w.plans.set("one", status);
    w.lie.direct = () => null;
    w.lie.list = list;
    if (!list) w.lie.list = () => [];
    await w.nothingChanges(() => w.reserve("one", "again"));
  });
  it("gives the discount back after a restart was cut off between deleting the draft and noting it", async () => {
    const w = await world(early({ start: true, half: true, status: "draft", paid: 0, at: null }));
    await w.held("one", "early", "applied");
    w.plans.set("one", "canceled");
    w.invoices.delete("early");
    expect(await w.reserve("one", "again")).toMatchObject({ coupon: REFERRAL_COUPON_ID });
    expect(w.state().operations).toEqual(["absent", "reserved"]);
  });
  it("uses the discount when the earlier invoice turns out to be paid at a restart", async () => {
    const w = await world(early({ start: true, half: true, paid: 4000 }));
    await w.held("one", "early", "applied");
    expect(await w.reserve("one", "again")).toBeNull();
    expect(w.state()).toEqual({ rewards: ["earned clear", "incoming clear"], operations: ["used"] });
  });
});

describe("a hold ends only when Stripe shows the dispute as closed", () => {
  const empty = { object: "list", data: [], has_more: false };
  it.each([["no payment", "/v1/invoice_payments"], ["no lines", "/v1/invoices/early/lines"], ["no dispute", "/v1/disputes"]])("keeps the hold when Stripe answers with %s", async (_name, path) => {
    const w = await world(early({ dispute: "needs_response" }));
    await w.reconcile("early");
    expect(w.state().rewards).toEqual(["earned hold", "incoming hold"]);
    w.lie.answer = (asked) => asked === path ? empty : undefined;
    await w.nothingChanges(() => w.reconcile("early"));
    expect((await recoverReferrals(w.services, () => true)).failed).toBeGreaterThan(0);
    expect(w.state().rewards).toEqual(["earned hold", "incoming hold"]);
    w.lie.answer = undefined;
    w.invoices.get("early")!.dispute = "won";
    await w.reconcile("early");
    expect(w.state().rewards).toEqual(["earned clear", "incoming clear"]);
  });
  it("keeps the hold when the charge no longer says that it was disputed", async () => {
    const w = await world(early({ dispute: "needs_response" }));
    await w.reconcile("early");
    w.invoices.get("early")!.dispute = undefined;
    await w.nothingChanges(() => w.reconcile("early"));
  });
  it("counts money that Stripe says was paid outside Stripe, and refuses a payment that is only partly explained", async () => {
    const w = await world(early({ outside: 7999 }));
    await w.reconcile("early");
    expect(w.state().rewards).toEqual(["incoming clear"]);
    w.invoices.get("early")!.outside = 4000;
    await w.nothingChanges(() => w.reconcile("early"));
  });
});

it("changes nothing when Stripe stops knowing the customer after the first page", async () => {
  const w = await world(early(), early({ id: "refunded", at: 90, refunded: true }));
  Object.assign(w.lie, { more: true, list: (raw: Record<string, unknown>[], after: string | null) => after ? null : raw.slice(1) });
  w.lie.answer = (path) => path === "/v1/customers/cus-one" ? null : undefined;
  await expect(w.services.provider.invoices("cus-one")).rejects.toThrow("history incomplete");
});

describe("a revocation that came from a wrong answer", () => {
  const taken = ["earned revoke", "incoming revoke"], good = ["earned clear", "incoming clear"], page = (data: unknown[]) => ({ object: "list", data, has_more: false });
  const bare = (id: string) => (path: string) => path === `/v1/invoices/${id}/lines` ? page([{ id: "il", pricing: null, parent: null, discounts: [] }]) : undefined;
  type World = Awaited<ReturnType<typeof world>>;
  const unlisted = async (w: World) => {
    w.lie.list = change("early", { status: "open", amount_paid: 0, status_transitions: { paid_at: null } });
    await expect(w.reconcile("early")).rejects.toThrow("history incomplete");
    await w.reconcile("late");
  };
  const WRONG: Record<string, (w: World) => Promise<void>> = {
    "the list shows the first invoice as open": unlisted,
    "the list shows the first invoice as paid with nothing": async (w) => { w.lie.list = change("early", { amount_paid: 0 }); await w.reconcile("late"); },
    "the list leaves out the first invoice's plan": async (w) => { w.lie.list = change("early", { parent: null }); await w.reconcile("late"); },
    "the first invoice's lines have no price": async (w) => { w.lie.answer = bare("early"); await w.reconcile("late"); },
    "a later refunded payment has an earlier time": async (w) => { await w.reconcile("early"); w.invoices.get("late")!.at = 30; await w.reconcile("late"); },
    "the first payment on record is shown without a price": async (w) => { await w.reconcile("early"); w.lie.answer = bare("early"); await w.reconcile("late"); },
  };
  const REPAIR: Record<string, (w: World) => Promise<unknown>> = { "the payment's notice": (w) => w.reconcile("early"), "the refund's notice": (w) => w.reconcile("late"), recovery: async (w) => expect(await recoverReferrals(w.services, () => true)).toMatchObject({ failed: 0 }) };
  const right = (w: World) => { w.lie.list = w.lie.answer = undefined; w.invoices.get("late")!.at = 120; };

  it.each(Object.keys(WRONG).flatMap((wrong) => Object.keys(REPAIR).map((repair) => [wrong, repair])))("is undone once when %s, and then %s brings the right answer", async (wrong, repair) => {
    const info = vi.mocked(console.info), w = await world(early(), late({ refunded: true }));
    await WRONG[wrong](w);
    expect(w.state().rewards).toEqual(taken);
    expect(info).toHaveBeenCalledWith("[referrals] Rewards revoked", expect.stringContaining("late was refunded"));
    right(w);
    await REPAIR[repair](w);
    expect(w.state().rewards).toEqual(good);
    expect(info).toHaveBeenCalledWith("[referrals] Rewards restored", expect.stringContaining("early is the family's first payment"));
    const told = info.mock.calls.filter(([what]) => String(what).startsWith("[referrals] Rewards")).length, rewards = w.memory.snapshot().rewards;
    for (const again of Object.values(REPAIR)) await again(w);
    expect(w.memory.snapshot().rewards).toEqual(rewards);
    expect(info.mock.calls.filter(([what]) => String(what).startsWith("[referrals] Rewards"))).toHaveLength(told);
  });
  it.each([["refunded", { refunded: true }], ["lost in a dispute", { dispute: "lost" }]])("does not protect a first payment that is really %s afterwards", async (_name, over) => {
    const w = await world(early(), late({ refunded: true }));
    await unlisted(w);
    right(w);
    await w.reconcile("early");
    Object.assign(w.invoices.get("early")!, over);
    await w.reconcile("early");
    expect(w.state().rewards).toEqual(taken);
    for (const again of Object.values(REPAIR)) await again(w);
    expect(w.state().rewards).toEqual(taken);
  });
  it("comes back on hold while the first payment is disputed", async () => {
    const w = await world(early({ dispute: "needs_response" }), late({ refunded: true }));
    await unlisted(w);
    right(w);
    await w.reconcile("late");
    expect(w.state().rewards).toEqual(["earned hold", "incoming hold"]);
  });
  it("leaves a used discount used", async () => {
    const w = await world(early({ start: true, half: true, paid: 4000 }), late({ refunded: true }));
    await w.held("one", "early", "used");
    w.invoices.get("late")!.at = 30;
    await w.reconcile("late");
    expect(w.state()).toEqual({ rewards: taken, operations: ["used"] });
    right(w);
    await w.reconcile("late");
    expect(w.state()).toEqual({ rewards: good, operations: ["used"] });
    expect(await w.reserve("one", "again")).toBeNull();
  });
  it.each([["refund", { refunded: true }], ["lost dispute", { dispute: "lost" }]].flatMap(([name, over]) => [[name, "revocation", over], [name, "good answer", over]] as const))("stays after a %s when two passes overlap and the %s is saved first", async (_name, first, over) => {
    const w = await world(early()), { store } = w.services, gate = () => { let open = () => {}; const opened = new Promise<void>((resolve) => { open = resolve; }); return { open, opened }; };
    await w.reconcile("early");
    const order = await store.readOrder(), read = gate(), save = gate();
    const answered = recordFamilyPayments("family", { ...w.services, store: { ...store, command: async (c) => { if (c.action === "paid") { read.open(); await save.opened; } return store.command(c); } } });
    await read.opened;
    Object.assign(w.invoices.get("early")!, over);
    const refund = () => recordFamilyPayments("family", w.services, "early", order);
    if (first === "revocation") await refund();
    save.open();
    await answered;
    if (first !== "revocation") await refund();
    expect(w.state().rewards).toEqual(taken);
    expect(vi.mocked(console.info).mock.calls.some(([what]) => what === "[referrals] Older answer ignored")).toBe(first === "revocation");
    expect(await w.reserve("two")).toBeNull();
    Object.assign(w.invoices.get("early")!, { refunded: false, dispute: undefined });
    await w.reconcile("early");
    expect(w.state().rewards).toEqual(good);
  });
  it("takes the read number before the first question to Stripe", async () => {
    const w = await world(early()), seen: string[] = [], { store, provider } = w.services;
    const traced = { store: { ...store, readOrder: () => { seen.push("number"); return store.readOrder(); } },
      provider: Object.fromEntries(Object.entries(provider).map(([name, ask]) => [name, (...args: never[]) => { seen.push("Stripe"); return (ask as (...a: never[]) => unknown)(...args); }])) as unknown as typeof provider };
    await reconcileReferralInvoice("early", traced);
    const passes: (() => Promise<unknown>)[] = [() => reconcileReferralInvoice("early", traced), () => recoverReferrals(traced, () => true), () => refreshReferralHistory("family", traced), () => recordFamilyPayments("family", traced, "early")];
    for (const pass of passes) { seen.length = 0; await pass(); expect(seen[0]).toBe("number"); }
  });
  it.each([["a draft", {}, true], ["open", { status: "open" }, true], ["void", { status: "void" }, false], ["paid", { status: "paid", paid: 7999, at: 200 }, false], ["unreadable", null, true]] as const)("reports an unpaid invoice that lost its discount to the wrong answer: %s", async (_name, over, told) => {
    const w = await world(early(), late({ refunded: true }), { id: "month", child: "three", status: "draft", paid: 0, at: null });
    await w.reconcile("early");
    await w.reconcile("month");
    expect(w.invoices.get("month")!.half).toBe(true);
    w.invoices.get("late")!.at = 30;
    await w.reconcile("late");
    await w.reconcile("month");
    expect(w.invoices.get("month")!.half).toBe(false);
    expect(w.state().operations).toEqual(["absent"]);
    right(w);
    if (over) Object.assign(w.invoices.get("month")!, over);
    const { store, provider } = w.services, command = store.command.bind(store), look = provider.look, down = vi.fn(async () => { throw new Error("down"); });
    store.command = async (c) => { const reply = await command(c); provider.look = !over && reply.change === "restored" ? down : look; return reply; };
    log.mockClear();
    await w.reconcile("early");
    expect(w.state().rewards).toEqual(good);
    expect(down).toHaveBeenCalledTimes(over ? 0 : 1);
    const lines = () => log.mock.calls.filter(([what]: unknown[]) => what === "[referrals] Unpaid invoice lost its discount");
    expect(lines()).toEqual(told ? [["[referrals] Unpaid invoice lost its discount", expect.stringMatching(/family family, invoice month, reward reward-\d+/)]] : []);
    await w.reconcile("early");
    expect(lines()).toHaveLength(told ? 1 : 0);
  });
  it("is not undone by a wrong time in the list alone", async () => {
    const w = await world(early({ refunded: true }), late());
    await w.reconcile("early");
    expect(w.state().rewards).toEqual(taken);
    w.lie.list = change("early", { status_transitions: { paid_at: START + 900 } });
    await w.nothingChanges(() => w.reconcile("late"));
  });
});

describe("the details of every payment that settles something are complete", () => {
  const empty = { object: "list", data: [], has_more: false };
  it("counts a payment that Stripe lists twice only once", async () => {
    const w = await world(early()), part = { id: "inpay_part", invoice: "early", status: "paid", amount_paid: 4000, payment: { type: "payment_intent", payment_intent: "pi_early" } };
    w.lie.answer = (path) => path === "/v1/invoice_payments" ? { ...empty, data: [part, part] } : undefined;
    await w.nothingChanges(() => w.reconcile("early"));
  });
  it.each([["payments", true], ["lines", true], ["payments", false]])("settles no discount of a later invoice whose %s are empty (discount shown: %s)", async (what, half) => {
    const w = await world(early(), late({ start: true, half, paid: half ? 4000 : 7999 }));
    await w.reconcile("early");
    await w.held("two", "late", "applied");
    w.lie.answer = (path, query) => (what === "lines" ? path === "/v1/invoices/late/lines" : path === "/v1/invoice_payments" && query.get("invoice") === "late") ? empty : undefined;
    await w.nothingChanges(() => w.reconcile("early"));
    w.lie.answer = undefined;
    await w.reconcile("early");
    expect(w.state().operations).toEqual([half ? "used" : "absent"]);
  });
  it("keeps both holds after a won dispute while the list leaves out the disputed payment", async () => {
    const w = await world(early({ dispute: "needs_response" }), late()), { store } = w.services, command = store.command.bind(store);
    store.command = async (c) => { const reply = await command(c); return reply.due && c.action === "due" ? { ...reply, due: { ...reply.due, riskInvoices: ["early"] } } : reply; };
    await w.reconcile("early");
    w.invoices.get("early")!.dispute = "won";
    w.lie.list = without("early");
    expect((await recoverReferrals(w.services, () => true)).failed).toBeGreaterThan(0);
    expect(w.state().rewards).toEqual(["earned hold", "incoming hold"]);
    w.lie.list = undefined;
    expect(await recoverReferrals(w.services, () => true)).toMatchObject({ failed: 0 });
    expect(w.state().rewards).toEqual(["earned clear", "incoming clear"]);
  });
  it("keeps the discount when Stripe says that a price is missing, not the invoice", async () => {
    const w = await world(early({ start: true, half: true, status: "draft", paid: 0, at: null }));
    await w.held("one", "early", "applied");
    w.plans.set("one", "canceled");
    w.invoices.delete("early");
    w.lie.param = "price";
    await w.nothingChanges(() => w.reserve("one", "again"), "No such object");
  });
});
