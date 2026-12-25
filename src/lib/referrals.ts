import { referralCode, type ReferralError, type ReferralOverview, type ReferralResult } from "@/lib/referral-contract";

export const REFERRAL_RISKS = ["clear", "hold", "revoke"] as const;
export const REFERRAL_OPERATION_STATES = ["reserved", "applied", "used", "absent"] as const;
export const REFERRAL_REWARD_KINDS = ["incoming", "earned"] as const;
export const REFERRAL_EMAIL_STATES = ["sending", "sent", "unknown"] as const;

export interface ReferralCommand {
  action: "deletion_history" | "child_operations" | "attempt" | "tried" | "overview" | "apply" | "history" | "paid" | "risk" | "reserve" | "finish" | "start" | "start_result" | "due" | "checked" | "preview" | "correct" | "email_claim" | "email_result" | "email_admit" | "email_copy";
  parent?: string; code?: string; customer?: string; child?: string | null; invoice?: string; subscription?: string;
  key?: string; coupon?: string; product?: string; cents?: number; paidAt?: number; readOrder?: number;
  risk?: "clear" | "hold" | "revoke"; settled?: boolean; firstPaymentAt?: number; children?: string[]; customers?: string[]; paid?: boolean; complete?: boolean;
  operation?: string; result?: "applied" | "used" | "absent" | "refused" | "detached";
  actor?: string; reason?: string; preview?: string; reward?: string; token?: string;
  emailState?: "sent" | "refused" | "unknown"; emailId?: string; copy?: unknown;
  recipient?: string;
  limit?: number; now?: number;
}
export interface ReferralReservation {
  id: string; key: string; parent: string; child: string; customer: string;
  invoice: string | null; subscription: string | null; coupon: string; product: string; cents: number;
  qualification?: string | null;
  allowed: boolean;
  policy: "clear" | "hold" | "revoke";
  state: "reserved" | "applied" | "used" | "absent"; startKey: string | null; createdAt: number;
}
export interface ReferralOwner { parent: string; child: string | null; customer: string }
export interface ReferralEmail { reward: string; parent: string; email: string }
export interface ReferralDue {
  riskInvoices?: string[]; customers: ReferralOwner[]; reservations: ReferralReservation[]; emails: ReferralEmail[];
}
export interface ReferralReply {
  ok: boolean; error?: "invalid" | "self_referral" | "already_paid" | "already_applied" | "unavailable" | "family_unavailable" | "rate_limited" | "email_pending";
  overview?: ReferralOverview; reservation?: ReferralReservation | null; due?: ReferralDue;
  preview?: { token: string; before: string | null; after: string; used: number; unused: number; paid: boolean };
  financial?: { needed: boolean; customers: string[] };
  token?: string | null; admitted?: boolean;
  change?: "revoked" | "restored" | "late";
  withdrawn?: { family: string; invoice: string; reward: string }[];
}
export interface ReferralKnown {
  first: string | null; firstPaidAt: number | null; firstPaymentAt: number | null; receipts: string[];
  risks: Map<string, ReferralInvoice["risk"]>;
  operations: Pick<ReferralReservation, "invoice" | "startKey" | "state">[];
}
export interface ReferralSaved { codeClosed: boolean; noCustomer: boolean; unsettled: boolean }
export interface ReferralStore {
  command(command: ReferralCommand): Promise<ReferralReply>;
  saved(parent: string): Promise<ReferralSaved>;
  owner(customer: string): Promise<ReferralOwner | null>;
  customers(parent: string): Promise<string[]>;
  readOrder(): Promise<number>;
  known(by: { parent: string } | { first: string }): Promise<ReferralKnown>;
  earliest(parent: string, invoices: string[]): Promise<string>;
  idle(customers: string[], checkedSince: number): Promise<Map<string, number>>;
}
function parentError(reply: ReferralReply): ReferralError {
  return reply.error === "email_pending" ? "unavailable" : reply.error ?? "unavailable";
}
export interface ReferralInvoice {
  id: string; customer: string; subscription: string | null; startKey?: string | null; child?: string;
  status: "draft" | "open" | "paid" | "void" | "uncollectible";
  cents: number; paidCents: number; paidAt: number | null;
  actualPayment: boolean; modeMatches: boolean; program: boolean; monthly: boolean; renewal: boolean;
  risk: "clear" | "hold" | "revoke"; disputeClosed?: boolean; couponIds: string[]; otherDiscount: boolean;
}
export type ReferralListed = Pick<ReferralInvoice, "id" | "customer" | "subscription" | "startKey" | "status" | "cents" | "paidCents" | "paidAt" | "modeMatches" | "renewal" | "couponIds">
  & { detail?(): Promise<ReferralInvoice> };
export interface ReferralChange { customer: string | null; at: number }
export interface ReferralProvider {
  familyCustomers?(parent: string): Promise<string[]>;
  retire?(reservation: ReferralReservation): Promise<"closed" | "absent" | "pending">;
  enrolled?(customer: string): Promise<boolean>;
  startAllowed?(customer: string): Promise<boolean>;
  withdraw?(invoice: ReferralInvoice, reservation: ReferralReservation): Promise<"committed" | void>;
  invoices(customer: string): Promise<ReferralListed[]>;
  changes?(since: number): Promise<ReferralChange[]>;
  invoice(id: string): Promise<ReferralInvoice>;
  look(id: string): Promise<ReferralListed | null>;
  coupon(): Promise<{ id: string; product: string }>;
  apply(invoice: ReferralInvoice, reservation: ReferralReservation): Promise<void>;
}
export interface Referrals {
  store: ReferralStore; provider: ReferralProvider;
  freeMonth?(parent: string): Promise<boolean>;
}

function accepted(reply: ReferralReply): ReferralReply {
  if (!reply.ok) throw new Error(`Referral command refused: ${reply.error ?? "unavailable"}`);
  return reply;
}

const positive = (invoice: ReferralListed) => invoice.status === "paid" && invoice.paidCents > 0;
const closed = (invoice: ReferralListed) => invoice.status === "void" || (invoice.status === "paid" && invoice.paidCents === 0);
const final = (invoice: ReferralListed) => invoice.status === "paid" || invoice.status === "void";
const qualifies = (invoice: ReferralInvoice) => invoice.actualPayment && invoice.program && invoice.monthly && !!invoice.subscription;

export function incomplete(why: string): Error {
  console.error("[referrals] Referral history incomplete", why);
  return new Error("Referral history incomplete");
}
const facts = (invoice: ReferralListed) => JSON.stringify([invoice.status, invoice.paidCents, invoice.paidAt, invoice.couponIds, invoice.subscription]);
const agree = (one: ReferralListed, other: ReferralListed) => (!final(one) && !final(other)) || facts(one) === facts(other);
const staysFirst = (invoice: ReferralListed, known: ReferralKnown) => positive(invoice) && !!invoice.subscription && invoice.paidAt === known.firstPaidAt;
function confirmed(invoice: ReferralInvoice, known: ReferralKnown): ReferralInvoice {
  if (known.risks.get(invoice.id) === "hold" && invoice.risk === "clear" && !invoice.disputeClosed) throw incomplete(`${invoice.id} had an open dispute, and Stripe shows no closed one`);
  return invoice;
}
function noted({ change }: ReferralReply, invoice: ReferralListed, risk: ReferralInvoice["risk"]): void {
  if (change === "late") console.info("[referrals] Older answer ignored", `${invoice.id} was read before a newer answer or a revocation was saved`);
  else if (change) console.info(`[referrals] Rewards ${change}`, `${invoice.id} ${change === "restored" ? "is the family's first payment and is good" : risk === "revoke" ? "was refunded or its dispute was lost" : "shows a payment before the code was used"}`);
}
async function reportWithdrawn({ withdrawn = [] }: ReferralReply, provider: ReferralProvider): Promise<void> {
  for (const { family, invoice, reward } of withdrawn) {
    const now = await provider.look(invoice).catch(() => undefined);
    if (now === null || (now && (final(now) || now.couponIds.length))) continue;
    console.error("[referrals] Unpaid invoice lost its discount", `family ${family}, invoice ${invoice}, reward ${reward}: a wrong answer took the discount off, and the reward is back. Put the discount back while the invoice is a draft, or refund the difference`);
  }
}

export const READS_AT_ONCE = 5;
export async function readInTurns<T, R>(items: readonly T[], read: (item: T) => Promise<R>): Promise<R[]> {
  const all: R[] = [];
  for (let at = 0; at < items.length; at += READS_AT_ONCE) all.push(...await Promise.all(items.slice(at, at + READS_AT_ONCE).map(read)));
  return all;
}

async function decidingPayment(paid: ReferralListed[], detail: (invoice: ReferralListed) => Promise<ReferralInvoice>, earliest: (ids: string[]) => Promise<string>): Promise<ReferralInvoice | null> {
  for (let at = 0, end = 1; at < paid.length; at = end, end += READS_AT_ONCE) {
    while (end < paid.length && paid[end].paidAt === paid[end - 1].paidAt) end++;
    const able = (await readInTurns(paid.slice(at, end).filter((i) => i.subscription), detail)).filter(qualifies);
    const tied = able.filter((i) => i.paidAt === able[0].paidAt);
    if (tied.length < 2) { if (tied.length) return tied[0]; continue; }
    const id = await earliest(tied.map((i) => i.id));
    return tied.find((i) => i.id === id) ?? null;
  }
  return null;
}

async function bindStart(invoice: ReferralListed, parent: string, store: ReferralStore): Promise<void> {
  if (!invoice.startKey || invoice.renewal || !(invoice.couponIds.length || closed(invoice) || positive(invoice))) return;
  accepted(await store.command({ action: "start_result", parent, customer: invoice.customer, key: invoice.startKey, invoice: invoice.id, subscription: invoice.subscription ?? "", result: closed(invoice) ? "absent" : "applied" }));
}

export async function recordFamilyPayments(parent: string, { store, provider }: Referrals, seen: ReferralInvoice | string | null = null, order?: number): Promise<{ customers: string[]; invoices: ReferralListed[] }> {
  const readOrder = order ?? await store.readOrder();
  const bound = async (customers?: string[]) => {
    const { financial } = accepted(await store.command({ action: "deletion_history", parent, customers }));
    if (!financial) throw new Error("Referral history unreadable");
    return financial.customers;
  };
  const customers = [...new Set([...await bound(), ...await (provider.familyCustomers?.(parent) ?? Promise.resolve([]))])].sort();
  const read = typeof seen === "string" ? null : seen, seenId = read?.id ?? (typeof seen === "string" ? seen : null);
  const known = await store.known({ parent });
  const invoices = (await readInTurns(customers, (customer) => provider.invoices(customer))).flat();
  if (invoices.some((i) => !i.modeMatches)) throw new Error("Referral provider mode mismatch");
  if ((await bound(customers)).some((customer) => !customers.includes(customer))) throw incomplete("a customer was added during the read");

  const listed = new Map(invoices.map((i) => [i.id, i]));
  const invoicesOf = (...states: ReferralReservation["state"][]) => known.operations.filter((o) => states.includes(o.state)).flatMap((o) => o.invoice ?? invoices.find((i) => o.startKey && i.startKey === o.startKey && !i.renewal)?.id ?? []);
  const spent = new Set(invoicesOf("used")), released = new Set(invoicesOf("absent"));
  const discounted = (id: string) => { const i = listed.get(id); return !!i && positive(i) && i.couponIds.length > 0; };
  const settling = new Set([...invoicesOf("reserved", "applied"), ...[...released].filter(discounted)]);
  const required = new Set([known.first, seenId, ...known.risks.keys(), ...known.receipts, ...spent, ...released, ...settling].filter((id) => id !== null));
  const paid = invoices.filter(positive).sort((a, b) => (a.paidAt ?? 0) - (b.paidAt ?? 0));
  const later = known.firstPaymentAt !== null && !(paid.length && paid[0].paidAt! <= known.firstPaymentAt);
  const asked = (id: string) => { const i = listed.get(id); return later || id === read?.id || settling.has(id) || !i || !positive(i) || (id === known.first && !staysFirst(i, known)); };
  const direct = new Map(await readInTurns([...required].filter(asked),
    async (id) => [id, id === read?.id ? read : await provider.look(id)] as const));
  for (const id of required) {
    const there = listed.get(id), here = direct.get(id);
    if (!there && here === null && released.has(id) && id !== known.first) continue;
    if (!there || here === null) throw incomplete(`${id} is recorded, and Stripe leaves it out`);
    if (here && !agree(here, there)) throw incomplete(`${id} differs between Stripe's list and the invoice itself`);
    if (spent.has(id) && !discounted(id)) throw incomplete(`${id} is recorded as paid, and Stripe shows something else`);
  }

  if (read) confirmed(read, known);
  const details = new Map<string, Promise<ReferralInvoice>>();
  const look = async (invoice: ReferralListed) => {
    const shown = invoice.id === read?.id ? read : await (invoice.detail?.() ?? provider.invoice(invoice.id));
    if (invoice.id === known.first && !qualifies(shown) && qualifies(await provider.invoice(invoice.id))) throw incomplete(`${invoice.id} is recorded as the family's first payment, and Stripe's answers about it differ`);
    return confirmed(shown, known);
  };
  const detail = (invoice: ReferralListed) => details.get(invoice.id) ?? details.set(invoice.id, look(invoice)).get(invoice.id)!;
  const first = await decidingPayment(paid, detail, (ids) => store.earliest(parent, ids));
  const record = async (invoice: ReferralListed, decides: boolean, risk: ReferralInvoice["risk"], settled = false) => {
    const reply = accepted(await store.command({ action: "paid", parent, customer: invoice.customer, invoice: invoice.id,
      subscription: invoice.subscription ?? "", cents: invoice.paidCents, risk, paidAt: invoice.paidAt ?? 0, paid: decides, readOrder, ...(settled && { settled, firstPaymentAt: paid[0].paidAt ?? 0 }) }));
    noted(reply, invoice, risk);
    await reportWithdrawn(reply, provider);
  };
  const unbound = known.operations.some((o) => o.state === "absent" && !o.invoice) ? released : [];
  const touched = [...new Set([...settling, ...unbound])].flatMap((id) => listed.get(id) ?? []);
  await readInTurns(touched.filter(positive), detail);
  if (known.first && (first?.id !== known.first || first.paidAt !== known.firstPaidAt)) console.info("[referrals] First payment corrected", `${known.first} was on record, and Stripe's complete answer shows ${first?.id ?? "none"}`);
  for (const invoice of touched) await bindStart(invoice, parent, store);
  if (first) await record(first, true, first.risk, true);
  if (paid[0] && paid[0].id !== first?.id) await record(paid[0], false, "clear");
  if (read && positive(read) && read.id !== first?.id) await record(read, qualifies(read), read.risk);
  for (const invoice of touched) {
    if (closed(invoice)) accepted(await store.command({ action: "finish", invoice: invoice.id, result: "absent" }));
    else if (positive(invoice)) accepted(await store.command({ action: "finish", parent, customer: invoice.customer, invoice: invoice.id, ...(invoice.couponIds.length ? { coupon: invoice.couponIds[0], result: "used" } : { result: "absent" }) }));
  }
  return { customers, invoices };
}

async function recordHistory(parent: string, { store }: Referrals, customers: string[], invoices: ReferralListed[]): Promise<void> {
  accepted(await store.command({ action: "history", parent, customers, paid: invoices.some(positive), complete: true }));
}

export async function refreshReferralHistory(parent: string, services: Referrals, seen: ReferralInvoice | null = null, order?: number): Promise<ReferralListed[]> {
  await services.store.customers(parent);
  const { customers, invoices } = await recordFamilyPayments(parent, services, seen, order);
  await recordHistory(parent, services, customers, invoices);
  return invoices;
}

export const FREE_MONTH_READ_MS = 2500;
function withinFreeMonthRead(read: Promise<boolean>): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), FREE_MONTH_READ_MS); });
  return Promise.race([read, late]).finally(() => clearTimeout(timer));
}

async function provenOverview(parent: string, { store }: Referrals, keepsFreeMonth: Promise<boolean>): Promise<ReferralOverview | "recheck-history" | null> {
  const saved = await store.saved(parent);
  if (saved.unsettled || !(saved.codeClosed || saved.noCustomer)) return null;
  await keepsFreeMonth;
  const { ok, overview } = await store.command({ action: "overview", parent });
  if (!ok || !overview) return null;
  if (saved.codeClosed || overview.appliedCode || overview.benefitApplied) return { ...overview, canApply: false };
  const latest = await store.saved(parent).catch(() => null);
  if (!latest || (!latest.codeClosed && !latest.noCustomer)) return "recheck-history";
  if (latest.unsettled) return null;
  if (!latest.codeClosed) return { ...overview, canApply: true };
  const fresh = await store.command({ action: "overview", parent });
  return fresh.ok && fresh.overview ? { ...fresh.overview, canApply: false } : null;
}

export async function referralOverview(parent: string, services: Referrals, origin: string, later?: (work: () => Promise<void>) => void): Promise<ReferralResult> {
  try {
    const keepsFreeMonth = withinFreeMonthRead(Promise.resolve().then(() => services.freeMonth?.(parent)).then(keeps => keeps === true, () => false));
    const refresh = refreshReferralHistory(parent, services);
    refresh.catch(() => {});
    let overview = later ? await provenOverview(parent, services, keepsFreeMonth).catch(() => null) : null;
    if (overview && overview !== "recheck-history") later!(() => refresh.then(() => {}, (e) => notChecked("family history", e)));
    else {
      const invoices = await refresh;
      if (overview === "recheck-history" && !invoices.some(positive)) await refreshReferralHistory(parent, services);
      const reply = await services.store.command({ action: "overview", parent });
      if (!reply.ok || !reply.overview) return { ok: false, error: parentError(reply) };
      overview = reply.overview;
    }
    return { ok: true, overview: { ...overview, shareUrl: new URL(`/start?referral=${overview.code}`, origin).href, keepsFreeMonth: await keepsFreeMonth } };
  } catch { return { ok: false, error: "unavailable" }; }
}

export async function applyReferral(parent: string, input: unknown, services: Referrals, origin: string): Promise<ReferralResult> {
  const code = referralCode(input);
  try {
    const attempt = await services.store.command({ action: "attempt", parent });
    if (!attempt.ok) return { ok: false, error: parentError(attempt) };
    if (!code) {
      return { ok: false, error: "invalid" };
    }
    await refreshReferralHistory(parent, services);
    const result = await services.store.command({ action: "apply", parent, code });
    if (!result.ok) return { ok: false, error: parentError(result) };
    return referralOverview(parent, services, origin);
  } catch { return { ok: false, error: "unavailable" }; }
}

export async function recordReferralInvoice(invoice: ReferralInvoice, services: Referrals, order?: number): Promise<void> {
  if (!invoice.modeMatches) throw new Error("Referral provider mode mismatch");
  const { store } = services, owner = await store.owner(invoice.customer);
  if (owner && final(invoice)) await recordFamilyPayments(owner.parent, services, invoice, order);
  else if (owner) await bindStart(invoice, owner.parent, store);
  else if (closed(invoice)) accepted(await store.command({ action: "finish", invoice: invoice.id, result: "absent" }));
  else await recordRisk(invoice, await store.known({ first: invoice.id }), services, order ?? await store.readOrder());
}

const stillFirst = (invoice: ReferralInvoice, known: ReferralKnown) => staysFirst(invoice, known) && qualifies(invoice);
async function recordRisk(invoice: ReferralInvoice, known: ReferralKnown, { store }: Referrals, readOrder: number): Promise<void> {
  if (!known.first) return;
  if (!stillFirst(invoice, known)) throw incomplete(`${invoice.id} is recorded as the family's first payment, and Stripe shows something else`);
  noted(accepted(await store.command({ action: "risk", invoice: invoice.id, risk: confirmed(invoice, known).risk, readOrder })), invoice, invoice.risk);
}

async function checkQualification(id: string, services: Referrals): Promise<void> {
  const readOrder = await services.store.readOrder();
  const invoice = await services.provider.invoice(id);
  if (!invoice.modeMatches) throw new Error("Referral qualification mode mismatch");
  const known = await services.store.known({ first: id }), owner = await services.store.owner(invoice.customer);
  const same = stillFirst(invoice, known) && (invoice.risk === "hold" || (invoice.risk === "clear" && known.risks.get(id) === "clear"));
  if (owner && !same) await recordFamilyPayments(owner.parent, services, invoice, readOrder);
  else await recordRisk(invoice, known, services, readOrder);
}

const settleReferralStart = (reservation: ReferralReservation, services: Referrals) => recordFamilyPayments(reservation.parent, services, reservation.invoice);

async function currentReservation(reservation: ReferralReservation, services: Referrals): Promise<ReferralReservation> {
  if (reservation.qualification) {
    await checkQualification(reservation.qualification, services);
    const reply = accepted(await services.store.command({ action: reservation.startKey ? "start" : "reserve", parent: reservation.parent, child: reservation.child,
      customer: reservation.customer, invoice: reservation.invoice ?? undefined, key: reservation.startKey ?? undefined,
      subscription: reservation.subscription ?? undefined, cents: reservation.cents, coupon: reservation.coupon, product: reservation.product }));
    if (!reply.reservation) throw new Error("Referral reservation disappeared");
    return reply.reservation;
  }
  return reservation;
}

async function enrolledReferralChildren(parent: string, services: Referrals): Promise<string[]> {
  if (!services.provider.enrolled) return [];
  const children: string[] = [];
  for (const customer of await services.store.customers(parent)) {
    const owner = await services.store.owner(customer);
    if (owner?.parent === parent && owner.child && await services.provider.enrolled(customer)) children.push(owner.child);
  }
  return children;
}

export async function reconcileReferralInvoice(id: string, services: Referrals): Promise<void> {
  const order = await services.store.readOrder();
  const invoice = await services.provider.invoice(id);
  if (!invoice.modeMatches) throw new Error("Referral provider mode mismatch");
  const ownerForHistory = positive(invoice) ? await services.store.owner(invoice.customer) : null;
  if (ownerForHistory) await refreshReferralHistory(ownerForHistory.parent, services, invoice, order);
  else await recordReferralInvoice(invoice, services, order);
  if (!["draft", "open", "uncollectible"].includes(invoice.status) || invoice.cents <= 0 || !invoice.program || !invoice.monthly || !invoice.renewal || !invoice.subscription) return;
  const owner = await services.store.owner(invoice.customer);
  if (!owner) return;

  const children = await enrolledReferralChildren(owner.parent, services);
  const coupon = await services.provider.coupon();
  const reply = accepted(await services.store.command({ action: "reserve", ...owner, invoice: invoice.id, subscription: invoice.subscription,
    children, paid: invoice.status === "draft" && !invoice.otherDiscount, cents: invoice.cents, coupon: coupon.id, product: coupon.product }));
  let reservation = reply.reservation;
  if (!reservation || reservation.state === "used" || reservation.state === "absent") return;
  reservation = await currentReservation(reservation, services);
  if (!reservation.allowed) {
    if (!services.provider.withdraw) throw new Error("Referral withdrawal unavailable");
    const result = await services.provider.withdraw(invoice, reservation);
    accepted(await services.store.command({ action: "finish", operation: reservation.id, result: result === "committed" ? "applied" : "detached" }));
    return;
  }
  await services.provider.apply(invoice, reservation);
  accepted(await services.store.command({ action: "finish", operation: reservation.id, result: "applied" }));
}

export interface StartReferral {
  reserve(input: { card: string; customer: string; key: string; cents: number }): Promise<ReferralReservation | null>;
  settle(reservation: ReferralReservation): Promise<void>;
  signupDiscount?(input: { customer: string; purpose: "initial" | "restart" }): Promise<{ coupon: string } | "missing" | null>;
}
export function referralStarts(services: Referrals): StartReferral {
  return {
    async settle(reservation) { await settleReferralStart(reservation, services); },
    async reserve(input) {
      const owner = await services.store.owner(input.customer);
      if (!owner?.child) throw new Error("Referral start owner missing");
      const old = accepted(await services.store.command({ action: "child_operations", ...owner })).due;
      if (!old) throw new Error("Referral child operations unreadable");
      for (const operation of old.reservations) {
        if (operation.startKey === input.key) continue;
        if (!services.provider.retire) throw new Error("Referral previous invoice needs recovery");
        const result = await services.provider.retire(operation);
        if (result === "pending") throw new Error("Referral previous invoice is uncertain");
        if (result === "closed") await settleReferralStart(operation, services);
        else accepted(await services.store.command({ action: "finish", operation: operation.id, result }));
      }
      const children = await enrolledReferralChildren(owner.parent, services);
      const allowed = await (services.provider.startAllowed?.(input.customer) ?? Promise.resolve(true));
      const coupon = await services.provider.coupon();
      const reply = accepted(await services.store.command({ action: "start", ...owner, key: input.key, children, paid: allowed, cents: input.cents, coupon: coupon.id, product: coupon.product }));
      return reply.reservation ? currentReservation(reply.reservation, services) : null;
    },
  };
}

function notChecked(what: string, e: unknown) {
  const { code, type, statusCode, message } = (e ?? {}) as { code?: string; type?: string; statusCode?: number; message?: string };
  // External (Stripe API): an error's code is optional, and its message can name the customer.
  console.error(`[referrals] ${what} not checked`, code ?? (type ? `${type} ${statusCode ?? ""}`.trim() : message ?? "failed"));
}

const awaitsDiscount = (invoice: ReferralListed) => invoice.renewal && invoice.cents > 0 && (invoice.status === "draft" || (["open", "uncollectible"].includes(invoice.status) && invoice.couponIds.length > 0));

const CUSTOMERS_AT_ONCE = 8;
const IDLE_RECHECK_MS = 3 * 3_600_000;
const CHECK_TAKES_MS = 5 * 60_000;

function idleReader(customers: string[], { store, provider }: Referrals) {
  let changes: Promise<ReferralChange[]> | undefined;
  return async () => {
    if (!provider.changes) throw new Error("Referral changes unavailable");
    const since = Date.now() - IDLE_RECHECK_MS, idle = await store.idle(customers, since);
    if (!idle.size) return idle;
    for (const { customer, at } of await (changes ??= provider.changes(since - CHECK_TAKES_MS))) {
      for (const c of customer ? [customer] : customers) {
        const checkedAt = idle.get(c);
        if (checkedAt !== undefined && at >= Math.floor(checkedAt / 1000) * 1000 - CHECK_TAKES_MS) idle.delete(c);
      }
    }
    return idle;
  };
}

export async function recoverReferrals(services: Referrals, inTime: () => boolean): Promise<{ checked: number; failed: number }> {
  const due = accepted(await services.store.command({ action: "due", limit: CUSTOMERS_AT_ONCE })).due;
  if (!due) throw new Error("Referral recovery read failed");
  let checked = 0, failed = 0;
  const families = new Map<string, ReturnType<typeof recordFamilyPayments>>();
  const family = (parent: string) => {
    if (!families.has(parent)) families.set(parent, recordFamilyPayments(parent, services));
    return families.get(parent)!;
  };
  for (const id of due.riskInvoices ?? []) {
    if (!inTime()) break;
    try {
      await checkQualification(id, services);
      checked++;
    } catch (e) { failed++; notChecked("risk invoice", e); }
  }
  for (const reservation of due.reservations) {
    if (!inTime()) break;
    try {
      const current = (await family(reservation.parent)).invoices.find((i) => i.id === reservation.invoice);
      if (current && !final(current)) await reconcileReferralInvoice(current.id, services);
      checked++;
    } catch (e) { failed++; notChecked("reservation", e); }
  }
  const readIdle = idleReader(due.customers.map((c) => c.customer), services);
  const othersWait = due.customers.length >= CUSTOMERS_AT_ONCE;
  let idle: Map<string, number> | null = null, stale = false;
  for (const owner of due.customers) {
    if (!inTime()) break;
    try {
      if (!idle || (stale && idle.has(owner.customer))) {
        idle = await readIdle().catch((e: unknown) => { notChecked("last checks", e); return new Map<string, number>(); });
        stale = false;
      }
      const age = Date.now() - (idle.get(owner.customer) ?? -Infinity);
      if (age >= 0 && age < IDLE_RECHECK_MS) {
        if (othersWait) accepted(await services.store.command({ action: "tried", customer: owner.customer }));
        continue;
      }
      stale = true;
      accepted(await services.store.command({ action: "overview", parent: owner.parent }));
      accepted(await services.store.command({ action: "tried", customer: owner.customer }));
      const { customers, invoices } = await family(owner.parent);
      await recordHistory(owner.parent, services, customers, invoices);
      for (const invoice of invoices.filter((i) => i.customer === owner.customer && awaitsDiscount(i))) {
        if (!inTime()) throw new Error("Referral recovery time limit");
        await reconcileReferralInvoice(invoice.id, services);
      }
      accepted(await services.store.command({ action: "checked", customer: owner.customer }));
      checked++;
    } catch (e) { failed++; notChecked("customer", e); }
  }
  return { checked, failed };
}
