import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { applyReferral, reconcileReferralInvoice, recoverReferrals, referralStarts, type ReferralInvoice, type ReferralProvider } from "@/lib/referrals";
import { memoryReferrals } from "@/lib/referrals-memory";

const START = 1_800_000_000_000;
const PAID = { renewal: "child-1", first: "child-2", second: "child-3" } as const;
type Name = keyof typeof PAID;
type Step = { name: string; run: () => Promise<unknown> };
const NAMES = Object.keys(PAID) as Name[];

function random(seed: number) {
  let state = seed;
  const next = () => { state = (state * 1_664_525 + 1_013_904_223) >>> 0; return state / 2 ** 32; };
  const pick = <T,>(items: readonly T[]) => items[Math.floor(next() * items.length)];
  return { next, pick, shuffle: <T,>(items: readonly T[]) => items.map((item) => [next(), item] as const).sort((a, b) => a[0] - b[0]).map(([, item]) => item) };
}

async function world() {
  const memory = memoryReferrals(() => START), invoices = new Map<string, ReferralInvoice>(), out = { customer: "" };
  memory.addFamily("friend", "U-FRIEND1", ["friend-1", "friend-2"]);
  memory.addFamily("family", "U-FAMILY1", Object.values(PAID));
  const copy = (i: ReferralInvoice) => ({ ...i, couponIds: [...i.couponIds] });
  const provider: ReferralProvider = {
    async invoices(customer) { if (out.customer === customer) throw new Error("Stripe cannot be read"); return [...invoices.values()].filter((i) => i.customer === customer).map(copy); },
    async invoice(id) { return copy(invoices.get(id)!); },
    async look(id) { const i = invoices.get(id); return i ? copy(i) : null; },
    async coupon() { return { id: "half", product: "unica_math" }; },
    async apply() {},
  };
  const services = { store: memory.store, provider }, starts = referralStarts(services);
  const reserve = (child: string) => starts.reserve({ card: child, customer: `cus-${child}`, key: `start-${child}`, cents: 7999 });
  expect(await applyReferral("family", "U-FRIEND1", services, "https://unica.test")).toMatchObject({ ok: true });
  for (const name of ["first", "second"] as const) expect(await reserve(PAID[name])).toMatchObject({ coupon: "half" });
  memory.addChild("family", "child-4", false);
  for (const name of NAMES) {
    const child = PAID[name], start = name !== "renewal";
    invoices.set(name, { id: name, customer: `cus-${child}`, subscription: `sub-${child}`, startKey: start ? `start-${child}` : null, status: "open", cents: 7999, paidCents: 0, paidAt: null, actualPayment: false,
      modeMatches: true, program: true, monthly: true, renewal: !start, risk: "clear", couponIds: start ? ["half"] : [], otherDiscount: false });
  }
  const rewards = () => memory.snapshot().rewards;
  const siblingStarts = async () => {
    const waiting = () => memory.snapshot().operations.filter((o) => o.parent === "family" && (o.state === "reserved" || o.state === "applied"));
    for (const operation of waiting()) await starts.settle(operation);
    return waiting().length ? "refused" : reserve("child-4");
  };
  return { services, invoices, out, rewards, reserve, siblingStarts };
}

async function story(seed: number) {
  const { next, pick, shuffle } = random(seed), w = await world(), log: string[] = [];
  const order = shuffle(NAMES), sameSecond = next() < 0.25, ends = pick(["refund", "refund", "dispute", "void", "credit", "none"] as const), target = pick(NAMES);
  const decides = () => [...w.invoices.values()].filter((i) => i.status === "paid" && i.paidCents > 0).sort((a, b) => a.paidAt! - b.paidAt! || (a.id < b.id ? -1 : 1))[0];
  const fail = (what: string) => { throw new Error(`seed ${seed}: ${what}\n${order.join(" then ")}${sameSecond ? " in the same second" : ""}, ${target} ends in ${ends}\n${log.join("\n")}`); };
  const settle = (name: Name, second: number) => {
    const unpaid = name === target && (ends === "void" || ends === "credit");
    Object.assign(w.invoices.get(name)!, { status: unpaid && ends === "void" ? "void" : "paid", paidAt: START + 1000 * second, ...(!unpaid && { paidCents: 4000, actualPayment: true }) });
  };
  const atStripe: Step[] = sameSecond ? [{ name: "all are paid", run: async () => { for (const name of order) settle(name, 1); } }]
    : order.map((name, n) => ({ name: `${name} is paid`, run: async () => settle(name, n + 1) }));
  if (ends === "refund" || ends === "dispute") atStripe.push({ name: `${ends} of ${target}`, run: async () => { w.invoices.get(target)!.risk = ends === "refund" ? "revoke" : "hold"; } });
  const friend: Step = { name: "the referring family starts", run: async () => {
    const got = await w.reserve("friend-1");
    if (got?.allowed && decides()?.risk !== "clear") fail("the referring family has a discount that the earliest payment did not earn");
  } };
  const webhook = (name: Name): Step => ({ name: `webhook for ${name}`, run: () => reconcileReferralInvoice(name, w.services) });
  const here = shuffle([...shuffle([...NAMES, ...NAMES]).slice(0, 3).map(webhook), friend, { name: "a sibling starts", run: w.siblingStarts }, { name: "recovery runs", run: () => recoverReferrals(w.services, () => true) }]);
  const steps = [...atStripe];
  if (next() < 0.4) steps.push(...here);
  else for (const step of here) steps.splice(Math.floor(next() * (steps.length + 1)), 0, step);
  const state = () => JSON.stringify(w.rewards().map((r) => [r.kind, r.risk]));
  for (const { name, run } of steps) {
    const before = state(), reads = name !== friend.name && here.some((step) => step.name === name);
    w.out.customer = reads && next() < 0.2 ? `cus-${pick(Object.values(PAID))}` : "";
    const also = reads && !w.out.customer && next() < 0.2 ? webhook(pick(NAMES)) : null;
    const [answer] = await Promise.allSettled([run(), also?.run()]);
    if (answer.status === "rejected" && answer.reason.message.startsWith("seed")) throw answer.reason;
    log.push(`${name}${also ? ` together with ${also.name}` : ""}${w.out.customer ? ` while ${w.out.customer} cannot be read` : ""}: ${answer.status}`);
    if (w.out.customer && answer.status === "rejected" && state() !== before) fail("a reward changed although Stripe could not be read");
    w.out.customer = "";
    const lost = w.rewards().find((r) => r.risk === "revoke");
    if (lost && decides()?.risk !== "revoke") fail(`the ${lost.kind} reward is gone, and the earliest payment is ${decides()?.id}, ${decides()?.risk}`);
  }
  for (const name of shuffle(NAMES)) await reconcileReferralInvoice(name, w.services);
  await recoverReferrals(w.services, () => true);
  const want = decides(), left = w.rewards().map((r) => `${r.kind} ${r.risk}`).sort().join(", ");
  if (left !== `earned ${want.risk}, incoming ${want.risk}`) fail(`${want.id} decides and is ${want.risk}, but the family has ${left}`);
  if (!!(await w.reserve("friend-2"))?.allowed !== (want.risk === "clear")) fail(`the referring family's next start is wrong, ${want.id} is ${want.risk}`);
}

beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

it("judges a referral from the family's earliest payment in every order of payments, refunds, voids and starts", async () => {
  const wrong: string[] = [];
  for (let seed = 1; seed <= 4000; seed++) await story(seed).catch((e: Error) => { wrong.push(e.message); });
  expect(wrong.length, `${wrong.length} of 4000 are wrong. ${wrong[0]}`).toBe(0);
});

describe("a referral with one clear and one refunded payment", () => {
  const paid = (id: string, customer: string, second: number, risk: ReferralInvoice["risk"]): ReferralInvoice => ({ id, customer, subscription: `sub-${id}`, status: "paid", cents: 7999, paidCents: 7999,
    paidAt: START + second * 1000, actualPayment: true, modeMatches: true, program: true, monthly: true, renewal: true, risk, couponIds: [], otherDiscount: false });
  async function family(invoices: ReferralInvoice[]) {
    const w = await world(), listed = w.services.provider.invoices, seen: string[] = [], glitch = { customer: "" }, command = w.services.store.command.bind(w.services.store);
    w.invoices.clear();
    for (const invoice of invoices) w.invoices.set(invoice.id, invoice);
    w.services.provider.invoices = async (customer) => glitch.customer === customer ? [] : listed(customer);
    w.services.store.command = async (c) => { const reply = await command(c); seen.push(...w.rewards().map((r) => `${r.kind} ${r.risk}`)); return reply; };
    return { ...w, seen, glitch };
  }
  const risks = (w: { rewards(): { kind: string; risk: string }[] }) => w.rewards().map((r) => `${r.kind} ${r.risk}`).sort();

  it.each(["the first payment's webhook", "the refund's webhook", "recovery", "a sibling's start"])("changes nothing on %s while Stripe leaves the first payment out of its list", async (caller) => {
    const w = await family([paid("early", "cus-child-1", 1, "clear"), paid("late", "cus-child-2", 2, "revoke")]);
    if (caller !== "the first payment's webhook") await w.services.store.command({ action: "paid", parent: "family", customer: "cus-child-1", invoice: "early", subscription: "sub-early", cents: 7999, risk: "clear", paidAt: START + 1000, paid: true, readOrder: 1 });
    const before = risks(w);
    w.glitch.customer = "cus-child-1";
    const held = { id: "none", key: "none", parent: "family", child: "child-4", customer: "cus-child-4", invoice: null, subscription: null, coupon: "half", product: "unica_math", cents: 7999, allowed: true, policy: "clear", state: "reserved", startKey: "none", createdAt: 0 } as const;
    if (caller === "recovery") expect((await recoverReferrals(w.services, () => true)).failed).toBeGreaterThan(0);
    else await expect(caller === "a sibling's start" ? referralStarts(w.services).settle(held) : reconcileReferralInvoice(caller.startsWith("the first") ? "early" : "late", w.services)).rejects.toThrow("history incomplete");
    expect(risks(w)).toEqual(before);
    w.glitch.customer = "";
    await reconcileReferralInvoice("late", w.services);
    expect(risks(w)).toEqual(["earned clear", "incoming clear"]);
  });

  it.each([["in_A", "in_b"], ["in_b", "in_A"]])("lets %s and %s, paid in the same second, decide in the database's order at every moment", async (clear, refunded) => {
    const w = await family([paid(clear, "cus-child-1", 1, "clear"), paid(refunded, "cus-child-2", 1, "revoke")]), gone = refunded < clear;
    await reconcileReferralInvoice(clear, w.services);
    await reconcileReferralInvoice(refunded, w.services);
    expect(risks(w)).toEqual(gone ? ["earned revoke", "incoming revoke"] : ["earned clear", "incoming clear"]);
    expect(w.seen).not.toContain(gone ? "earned clear" : "earned revoke");
  });
});
