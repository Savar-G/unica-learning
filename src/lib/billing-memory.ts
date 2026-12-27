import Stripe from "stripe";
import { CardWriteRefused, PLAN_ANSWER_MS, PLAN_KEY_MS, PLAN_RETRY_MS, type CardRow, type CardState, type PlanStart } from "@/lib/card-reconcile";
import { RUNNING_PLAN } from "@/lib/parent-plan";
import { PLAN_PRICES, type PlanCurrency } from "@/lib/site";
import type { BillingProvider, BillingStore, CardUpdateRequest, CardUpdateSession, ProviderInvoice } from "@/lib/billing";

export interface MemoryBillingChild {
  parentId: string;
  childId: string;
  firstName: string;
  card: { id: string; customer: string | null; saved: boolean; currency?: PlanCurrency } | null;
}

export interface MemorySubscription {
  id: string;
  customer: string;
  status: string;
  defaultCard: string | null;
  startKey?: string | null;
}

export interface MemoryPaymentMethod {
  id: string;
  type: string;
}

type Operation = "family" | "card" | "invoices" | "create" | "read" | "state" | "setDefault" | "record" | "settle" | "rows" | "note" | "admit" | "send" | "finish" | "planEmail" | "alert";

export interface MemoryCardRow {
  sessionId: string | null;
  created: number | null;
  paymentMethod: string | null;
  applied: boolean;
  needsRepair: boolean;
  changedAt: number;
  checkedAt: number | null;
}

export function memoryBilling({ children, invoices = {}, subscriptions = [], paymentMethods = {}, customerDefaults = {}, freeMonth = false }: {
  children: MemoryBillingChild[];
  invoices?: Record<string, ProviderInvoice[]>;
  subscriptions?: MemorySubscription[];
  paymentMethods?: Record<string, MemoryPaymentMethod[]>;
  customerDefaults?: Record<string, string>;
  freeMonth?: boolean;
}) {
  const sessions = new Map<string, CardUpdateSession>();
  const created: CardUpdateRequest[] = [];
  const updates = new Map<string, MemoryCardRow>();
  const planStarts = new Map<string, PlanStart[]>();
  const family = { freeMonth, agreed: true };
  const familyWindows = new Map<string, { child: string; key: string; end: string | null; confirmed: boolean }>();
  const childPrices = new Map<string, { monthly: number; key: string; confirmed: boolean }>();
  const endedBy = new Map<string, string>();
  const claims = new Map<string, { holder: string; at: number; sentBy: string | null; notice: string }>();
  const endStart = (cardId: string, start: PlanStart, state: "refused" | "team_ended") => {
    const child = children.find((c) => c.card?.id === cardId);
    if (child) {
      const window = familyWindows.get(child.parentId), price = childPrices.get(child.childId);
      if (window?.key === start.key && !window.confirmed) familyWindows.delete(child.parentId);
      if (price?.key === start.key && !price.confirmed) childPrices.delete(child.childId);
    }
    Object.assign(start, { state, finished: Date.now() });
    return true;
  };
  const refuseStart = (cardId: string, generation: number, claim: string, final = false) => {
    const start = startOf(cardId, generation), held = claims.get(`${cardId}:${generation}`);
    if (start?.state !== "open" || held?.holder !== claim || (held.sentBy !== null && held.sentBy !== claim && !final)) return false;
    return endStart(cardId, start, "refused");
  };
  const newestStart = (cardId: string) => planStarts.get(cardId)?.at(-1) ?? null;
  const startOf = (cardId: string, generation: number) => planStarts.get(cardId)?.find((s) => s.generation === generation);
  const calls: Record<Operation, number> = { family: 0, card: 0, invoices: 0, create: 0, read: 0, state: 0, setDefault: 0, record: 0, settle: 0, rows: 0, note: 0, admit: 0, send: 0, finish: 0, planEmail: 0, alert: 0 };
  const refuseOnSubscription = new Set<string>();
  const detached = new Set<string>();
  const failDetach = new Map<string, "error" | "refused" | "raced">();
  const ownerOf = (method: string) => Object.entries(paymentMethods).find(([, list]) => list.some((m) => m.id === method))?.[0] ?? null;
  const detach = (method: string) => {
    const owner = ownerOf(method);
    if (owner) paymentMethods[owner] = paymentMethods[owner].filter((m) => m.id !== method);
    detached.add(method);
  };
  const fail: Partial<Record<Operation, Error>> = {};
  const failInvoicesOf = new Set<string>();
  let duringNextWrite: (() => Promise<void>) | null = null;
  const begin = (operation: Operation) => {
    calls[operation]++;
    if (fail[operation]) throw fail[operation];
  };
  const childOfCard = (parentId: string, cardId: string) => children.find((c) => c.parentId === parentId && c.card?.id === cardId);
  const rowOfCard = (cardId: string) => {
    const child = children.find((c) => c.card?.id === cardId);
    return child && updates.get(child.childId);
  };
  const newRow = (): MemoryCardRow => ({ sessionId: null, created: null, paymentMethod: null, applied: false, needsRepair: false, changedAt: Date.now(), checkedAt: null });
  const cardRowOf = (child: MemoryBillingChild, row: MemoryCardRow): CardRow => ({
    cardId: child.card!.id, customer: child.card!.customer!, session: row.sessionId, paymentMethod: row.paymentMethod, needsRepair: row.needsRepair,
    planStart: newestStart(child.card!.id) && { ...newestStart(child.card!.id)! },
  });
  const rowWhere = (test: (c: MemoryBillingChild) => boolean) => {
    const child = children.find((c) => c.card?.customer && test(c));
    const row = child && updates.get(child.childId);
    return child && row ? cardRowOf(child, row) : null;
  };

  const store: BillingStore = {
    async family(parentId) {
      begin("family");
      return children.filter((c) => c.parentId === parentId).map((c) => ({
        childId: c.childId, firstName: c.firstName, cardId: c.card?.id ?? null, customer: c.card?.customer ?? null, cardSaved: c.card?.saved ?? false,
      }));
    },
    async card(parentId, cardId) {
      begin("card");
      const child = childOfCard(parentId, cardId);
      return child?.card ? { cardId: child.card.id, childId: child.childId, currency: child.card.currency ?? "CAD", customer: child.card.customer, cardSaved: child.card.saved } : null;
    },
    async recordCard(cardId, card) {
      begin("record");
      const child = childOfCard(card.parentId, cardId);
      if (!child) return { state: "no_match" };
      let row = updates.get(child.childId);
      if (!row) updates.set(child.childId, row = newRow());
      let recorded = false;
      if (row.sessionId === null || row.created === null || card.created > row.created || (card.created === row.created && card.session > row.sessionId)) {
        Object.assign(row, { sessionId: card.session, created: card.created, paymentMethod: card.paymentMethod, applied: false, needsRepair: true, changedAt: Date.now() });
        recorded = true;
      }
      return { state: "row", session: row.sessionId, paymentMethod: row.paymentMethod, needsRepair: row.needsRepair, recorded };
    },
    async settleCard(cardId, session, confirmed) {
      begin("settle");
      const row = rowOfCard(cardId);
      if (!row) return { state: "newer", session: null, paymentMethod: null };
      if (row.sessionId !== session) return { state: "newer", session: row.sessionId, paymentMethod: row.paymentMethod };
      if (confirmed) {
        Object.assign(row, { needsRepair: false, applied: row.sessionId !== null });
        return { state: "settled" };
      }
      if (row.paymentMethod) row.needsRepair = true;
      return { state: "flagged" };
    },
    async cardRow(cardId) {
      begin("rows");
      return rowWhere((c) => c.card?.id === cardId);
    },
    async cardRowOfCustomer(customer) {
      begin("rows");
      return rowWhere((c) => c.card?.customer === customer);
    },
    async dueCardRows(changedAfter, limit) {
      begin("rows");
      return children.flatMap((c) => {
        const row = updates.get(c.childId);
        const start = c.card && newestStart(c.card.id);
        return row && c.card?.customer && (start?.state === "open" || start?.email === "pending" || (row.paymentMethod && (row.needsRepair || row.changedAt > changedAfter))) ? [{ child: c, row }] : [];
      }).sort((a, b) => (a.row.checkedAt ?? -1) - (b.row.checkedAt ?? -1)).slice(0, limit).map(({ child, row }) => cardRowOf(child, row));
    },
    async noteCardChecked(cardId) {
      begin("note");
      const row = rowOfCard(cardId);
      if (row) row.checkedAt = Date.now();
    },
    async claimPlanStart(cardId, generation, key, card, claim, terms) {
      begin("admit");
      const child = children.find((c) => c.card?.id === cardId);
      if (!child) throw new Error("plan_start_no_card_setup");
      if (!updates.has(child.childId)) updates.set(child.childId, newRow());
      const latest = newestStart(cardId);
      if ((latest?.generation ?? 0) === generation - 1 && latest?.state !== "open") {
        const known = familyWindows.get(child.parentId);
        if (known && !known.confirmed) throw Error("family_start_pending");
        const window = known ?? { child: child.childId, key, end: family.freeMonth && terms.purpose === "initial" ? new Date(Date.now() + 30 * 86400000).toISOString() : null, confirmed: false };
        const prior = childPrices.get(child.childId);
        const monthlyCents = Math.min(terms.monthlyCents, prior?.monthly ?? Math.round(PLAN_PRICES[child.card?.currency ?? "CAD"][window.child === child.childId ? "first" : "sibling"] * 100));
        const trialEnd = terms.purpose === "initial" && window.end && Date.parse(window.end) > Date.now() ? window.end : null;
        if (terms.expect && (monthlyCents > terms.expect.monthlyCents || (terms.expect.free && !trialEnd))) throw new Error("plan start admission: plan_start_offer_changed");
        if (terms.paid && trialEnd) throw new Error("plan start admission: plan_start_free_month");
        if (!family.agreed) throw new Error("plan start admission: plan_start_not_agreed");
        familyWindows.set(child.parentId, window);
        childPrices.set(child.childId, { monthly: monthlyCents, key: prior?.confirmed ? prior.key : key, confirmed: prior?.confirmed ?? false });
        const start: PlanStart = { purpose: terms.purpose, monthlyCents, familyTerms: true, trialEnd, generation, key, card, at: Date.now(), state: "open", subscription: null, firstCharge: null, finished: null, email: "none", alert: null };
        planStarts.set(cardId, [...(planStarts.get(cardId) ?? []), start]);
        claims.set(`${cardId}:${generation}`, { holder: claim, at: Date.now(), sentBy: null, notice: terms.notice });
        return { ...start, claim: "held" };
      }
      if (!latest) throw new Error("plan_start_generation_gap");
      const held = claims.get(`${cardId}:${latest.generation}`);
      if (latest.state !== "open" || latest.generation !== generation || Date.now() - (held?.at ?? latest.at) < PLAN_ANSWER_MS) return { ...latest, claim: "busy" };
      if (held && held.sentBy === null) return { ...latest, claim: refuseStart(cardId, generation, held.holder) ? "withdrawn" : "busy" };
      if (held?.notice !== terms.notice) throw new Error("plan start admission: plan_start_agreed_earlier");
      claims.set(`${cardId}:${generation}`, { ...held, holder: claim, at: Date.now() });
      return { ...latest, claim: "held" };
    },
    async sendPlanStart(cardId, generation, claim) {
      begin("send");
      const start = startOf(cardId, generation), held = claims.get(`${cardId}:${generation}`);
      if (start?.state !== "open" || held?.holder !== claim || Date.now() - start.at >= PLAN_RETRY_MS) return false;
      const window = familyWindows.get(children.find((c) => c.card?.id === cardId)?.parentId ?? "");
      if (window?.key === start.key && !window.confirmed && window.end && Date.parse(window.end) <= held.at + 30 * 86400000 - 30_000) return false;
      held.sentBy ??= claim;
      return true;
    },
    async refusePlanStart(cardId, generation, claim, final) {
      begin("finish");
      return refuseStart(cardId, generation, claim, final);
    },
    async finishPlanStart(cardId, generation, outcome) {
      begin("finish");
      const start = startOf(cardId, generation);
      if (start?.state !== "open") return;
      const child = children.find(c => c.card?.id === cardId);
      if (child) {
        const window = familyWindows.get(child.parentId), price = childPrices.get(child.childId);
        if (window?.key === start.key) window.confirmed = true;
        if (price) price.confirmed = true;
      }
      Object.assign(start, {
        state: outcome.state, finished: Date.now(),
        subscription: outcome.subscription,
        firstCharge: outcome.state === "started" ? outcome.firstCharge : null,
        email: outcome.state === "started" && outcome.email ? "pending" : "none",
      });
    },
    async rewardStartsToSettle() {
      return [];
    },
    async notePlanEmail(cardId, generation, state) {
      begin("planEmail");
      const start = startOf(cardId, generation);
      if (start?.email === "pending") start.email = state;
    },
    async claimPlanAlert(cardId, generation) {
      begin("alert");
      const start = startOf(cardId, generation);
      if (start?.state !== "open" || start.alert !== null || Date.now() - start.at < PLAN_KEY_MS) return false;
      start.alert = "sending";
      return true;
    },
    async notePlanAlert(cardId, generation, note) {
      begin("alert");
      const start = startOf(cardId, generation);
      if (start?.alert === "sending") start.alert = note.state === "released" ? null : note.state;
    },
    async teamEndPlanStart(cardId, generation, admin) {
      begin("finish");
      const start = startOf(cardId, generation);
      if (start?.state !== "open" || Date.now() - start.at < PLAN_KEY_MS) return false;
      endedBy.set(`${cardId}:${generation}`, admin);
      return endStart(cardId, start, "team_ended");
    },
  };

  const provider: BillingProvider = {
    async invoices(customer) {
      begin("invoices");
      if (failInvoicesOf.has(customer)) throw new Error("Stripe down");
      return invoices[customer] ?? [];
    },
    async createCardUpdate(request) {
      begin("create");
      created.push(request);
      const id = `cs_test_${created.length}`;
      sessions.set(id, { id, ref: request.ref, customer: request.customer, created: 1_800_000_000 + created.length * 60, paymentMethod: null });
      return `https://checkout.stripe.test/${id}`;
    },
    async readCardUpdate(id) {
      begin("read");
      return sessions.get(id) ?? null;
    },
    async cardState(customer): Promise<CardState> {
      begin("state");
      return {
        gone: false, customerDefault: customerDefaults[customer] ?? null,
        plans: subscriptions.filter((s) => s.customer === customer).map((s) => ({ id: s.id, status: s.status, defaultCard: s.defaultCard, startKey: s.startKey ?? null, firstCharge: new Date(1_900_000_000_000).toISOString() })),
      };
    },
    async setSubscriptionCard(id, card) {
      if (fail.setDefault) throw fail.setDefault;
      const during = duringNextWrite;
      duringNextWrite = null;
      await during?.();
      if (refuseOnSubscription.has(card)) throw new CardWriteRefused("Stripe refused the subscription write");
      const subscription = subscriptions.find((s) => s.id === id && RUNNING_PLAN.has(s.status));
      if (subscription) subscription.defaultCard = card;
    },
    async setCustomerCard(customer, card) {
      begin("setDefault");
      const during = duringNextWrite;
      duringNextWrite = null;
      await during?.();
      customerDefaults[customer] = card;
    },
  };

  const stripe = new Stripe("sk_test_memory", { maxNetworkRetries: 0, httpClient: Stripe.createFetchHttpClient(async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const answer = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if (url.pathname === "/v1/subscriptions" && method === "GET") {
      return answer({ object: "list", has_more: false, data: subscriptions.filter((s) => s.customer === url.searchParams.get("customer")).map((s) => ({ id: s.id, status: s.status, default_payment_method: s.defaultCard, metadata: { ...(s.startKey ? { start_key: s.startKey } : {}) }, trial_end: 1_900_000_000 })) });
    }
    if (url.pathname === "/v1/subscriptions" && method === "POST") {
      const form = new URLSearchParams(String(init?.body ?? ""));
      const id = `sub_memory_${subscriptions.length + 1}`;
      subscriptions.push({ id, customer: form.get("customer")!, status: "trialing", defaultCard: form.get("default_payment_method"), startKey: form.get("metadata[start_key]") });
      return answer({ id, status: "trialing", default_payment_method: form.get("default_payment_method"), metadata: { start_key: form.get("metadata[start_key]") }, trial_end: 1_900_000_000 });
    }
    if (url.pathname.startsWith("/v1/subscriptions/") && method === "POST") {
      const form = new URLSearchParams(String(init?.body ?? ""));
      const id = url.pathname.split("/").at(-1)!;
      const subscription = subscriptions.find((s) => s.id === id);
      const card = form.get("default_payment_method")!;
      if (!subscription || refuseOnSubscription.has(card)) return new Response(JSON.stringify({ error: { type: "invalid_request_error", message: "Refused" } }), { status: 400 });
      subscription.defaultCard = card;
      return answer({ id });
    }
    if (url.pathname.startsWith("/v1/customers/") && method === "POST") {
      const form = new URLSearchParams(String(init?.body ?? ""));
      const customer = url.pathname.split("/").at(-1)!;
      customerDefaults[customer] = form.get("invoice_settings[default_payment_method]")!;
      return answer({ id: customer });
    }
    if (url.pathname.startsWith("/v1/customers/") && method === "GET") {
      const customer = url.pathname.split("/").at(-1)!;
      const chosen = customerDefaults[customer];
      const saved = chosen ? paymentMethods[customer]?.find((m) => m.id === chosen) ?? { id: chosen, type: "card" } : null;
      return answer({ id: customer, invoice_settings: { default_payment_method: saved } });
    }
    const methodPath = /^\/v1\/payment_methods\/([^/]+)(\/detach)?$/.exec(url.pathname);
    if (methodPath) {
      const [, method, detaching] = methodPath;
      const owner = ownerOf(method);
      if (!owner && !detached.has(method)) return new Response(JSON.stringify({ error: { type: "invalid_request_error", code: "resource_missing", message: "No such PaymentMethod" } }), { status: 404 });
      if (!detaching) return answer({ id: method, object: "payment_method", customer: owner });
      const failure = failDetach.get(method);
      if (failure === "error") return new Response(JSON.stringify({ error: { type: "api_error", message: "down" } }), { status: 500 });
      if (failure === "refused") return new Response(JSON.stringify({ error: { type: "invalid_request_error", message: "This PaymentMethod cannot be detached." } }), { status: 400 });
      if (failure === "raced") detach(method);
      if (!ownerOf(method)) return new Response(JSON.stringify({ error: { type: "invalid_request_error", message: "The payment method you provided is not attached to a customer so detachment is impossible." } }), { status: 400 });
      detach(method);
      return answer({ id: method, object: "payment_method", customer: null });
    }
    if (url.pathname === "/v1/payment_methods") {
      const of = paymentMethods[url.searchParams.get("customer")!] ?? [];
      return answer({ object: "list", has_more: false, data: of.filter((m) => m.type === url.searchParams.get("type")).slice(0, 1) });
    }
    if (url.pathname === "/v1/prices") {
      const key = url.searchParams.get("lookup_keys[0]") ?? "";
      const amount = Number(key.split("_").at(-1));
      return answer({ data: [{ id: `price_${amount}`, active: true, currency: key.split("_")[2], product: "unica_math", unit_amount: amount, recurring: { interval: "month", interval_count: 1, usage_type: "licensed" } }], has_more: false });
    }
    if (url.pathname.startsWith("/v1/products/")) return answer({ id: url.pathname.split("/").at(-1) });
    throw new Error(`Unexpected Stripe request ${method} ${url.pathname}`);
  }) });

  return {
    store,
    provider,
    stripe,
    calls,
    fail,
    failInvoicesOf,
    created,
    subscriptions,
    paymentMethods,
    customerDefaults,
    refuseOnSubscription,
    detached,
    failDetach,
    updates,
    planStarts,
    claims,
    family,
    endedBy,
    complete(id: string, paymentMethod: string, type = "card") {
      const session = sessions.get(id);
      if (!session) throw new Error("No such session");
      session.paymentMethod = paymentMethod;
      (paymentMethods[session.customer] ??= []).unshift({ id: paymentMethod, type });
    },
    addSession(session: CardUpdateSession) {
      sessions.set(session.id, session);
    },
    duringNextWrite(run: () => Promise<void>) {
      duringNextWrite = run;
    },
  };
}
