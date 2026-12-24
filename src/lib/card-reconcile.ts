import { RUNNING_PLAN } from "@/lib/parent-plan";
import { rereadPlan, type PlanRead, type PlanStates } from "@/lib/plan-state";
import type { ReferralReservation } from "@/lib/referrals";

export const CARD_WATCH_MS = 7 * 24 * 60 * 60 * 1000;
// External (Stripe API): retains idempotency keys and replays cached results (including refusals) for 24 hours, so retries after refusal need a new key.
export const PLAN_KEY_MS = 24 * 60 * 60 * 1000;
export const PLAN_RETRY_MS = 23 * 60 * 60 * 1000;
export const PLAN_ANSWER_MS = 60_000;
const CARD_TRIES = 3;
const SWEEP_LIMIT = 200;

const PLAN_OVER: ReadonlySet<string> = new Set(["canceled", "incomplete_expired"]);
export const planNotOver = (status: string) => !PLAN_OVER.has(status);

export interface RecordedCard {
  parentId: string;
  session: string;
  created: number;
  issuedAt?: string;
  paymentMethod: string;
}

export interface NewestCard {
  session: string | null;
  paymentMethod: string | null;
}

export type CardRecord =
  | { state: "no_match" }
  | ({ state: "row"; needsRepair: boolean; recorded: boolean } & NewestCard);

export type CardSettle =
  | ({ state: "newer" } & NewestCard)
  | { state: "settled" }
  | { state: "flagged" };

export type PlanStartState =
  | "open"
  | "started"
  | "other"
  | "refused"
  | "team_ended";

export type PlanEmail = "none" | "pending" | "sent" | "unknown";

export interface PlanStart {
  purpose?: "initial" | "restart";
  monthlyCents?: number | null;
  familyTerms?: boolean;
  trialEnd?: string | null;
  generation: number;
  key: string;
  card: string;
  at: number;
  state: PlanStartState;
  subscription: string | null;
  firstCharge: string | null;
  finished: number | null;
  email: PlanEmail;
  alert: "sending" | "sent" | "unknown" | null;
}

export type PlanStartOutcome =
  | { state: "started"; subscription: string; firstCharge: string | null; email: boolean }
  | { state: "other"; subscription: string };

export type StartClaim = "held" | "busy" | "withdrawn";

export interface StartTerms {
  purpose: "initial" | "restart";
  monthlyCents: number;
  revision?: string;
  expect?: { monthlyCents: number; free: boolean };
  paid?: boolean;
  notice: string;
  preview?: string;
}

export interface CardRow extends NewestCard {
  cardId: string;
  customer: string;
  deletionQueued?: boolean;
  needsRepair: boolean;
  planStart: PlanStart | null;
}

export interface RewardStart {
  card: string | null;
  purpose: "initial" | "restart";
  open: boolean;
  operation: ReferralReservation;
}

export interface CardRows {
  startTerms?(cardId: string, generation: number): Promise<{ purpose: "initial" | "restart"; monthlyCents: number | null; familyTerms?: boolean; trialEnd?: string | null }>;
  recordCard(cardId: string, card: RecordedCard): Promise<CardRecord>;
  settleCard(cardId: string, session: string | null, confirmed: boolean): Promise<CardSettle>;
  cardRow(cardId: string): Promise<CardRow | null>;
  cardRowOfCustomer(customer: string): Promise<CardRow | null>;
  dueCardRows(changedAfter: number, limit: number): Promise<CardRow[]>;
  noteCardChecked(cardId: string): Promise<void>;
  claimPlanStart(cardId: string, generation: number, key: string, card: string, claim: string, terms: StartTerms): Promise<PlanStart & { claim: StartClaim }>;
  sendPlanStart(cardId: string, generation: number, claim: string, signup?: boolean): Promise<boolean>;
  refusePlanStart(cardId: string, generation: number, claim: string, final?: boolean): Promise<boolean>;
  finishPlanStart(cardId: string, generation: number, outcome: PlanStartOutcome): Promise<void>;
  rewardStartsToSettle(cardId: string): Promise<RewardStart[]>;
  notePlanEmail(cardId: string, generation: number, state: "sent" | "unknown"): Promise<void>;
  claimPlanAlert(cardId: string, generation: number): Promise<boolean>;
  notePlanAlert(cardId: string, generation: number, note: { state: "sent" | "unknown" | "released"; emailId?: string; error?: string }): Promise<void>;
  teamEndPlanStart(cardId: string, generation: number, admin: string): Promise<boolean>;
}

export interface PlanCard {
  id: string;
  status: string;
  defaultCard: string | null;
  startKey: string | null;
  firstCharge: string | null;
  paidRestart?: boolean;
}

export interface CardState {
  gone: boolean;
  customerDefault: string | null;
  plans: PlanCard[];
}

export class CardWriteRefused extends Error {}

export interface CardStripe {
  cardState(customer: string): Promise<CardState>;
  setSubscriptionCard(subscription: string, card: string): Promise<void>;
  setCustomerCard(customer: string, card: string): Promise<void>;
}

export interface CardSeams {
  rows: CardRows;
  stripe: CardStripe;
  canWrite: () => boolean;
}

export function writeWindow(ms = 35_000, startedAt = Date.now()): () => boolean {
  const last = startedAt + ms;
  return () => Date.now() < last;
}

const isWrong = (plan: PlanCard, card: string) => RUNNING_PLAN.has(plan.status) && plan.defaultCard !== card;

// External (Stripe Billing): charges a subscription's default_payment_method over the Customer's invoice_settings.default_payment_method, so update the subscription first.
export async function convergeCard(customer: string, card: string, { stripe, canWrite }: Pick<CardSeams, "stripe" | "canWrite">, made?: PlanCard): Promise<{ wrote: number; confirmed: boolean }> {
  const before = await stripe.cardState(customer);
  if (before.gone) return { wrote: 0, confirmed: true };
  const unlisted = made && !before.plans.some((p) => p.id === made.id) ? [made] : [];
  const plans = [...before.plans, ...unlisted].filter((p) => isWrong(p, card));
  const writeCustomer = before.customerDefault !== card;
  if (plans.length === 0 && !writeCustomer) return { wrote: 0, confirmed: true };
  let wrote = 0;
  const check = () => {
    if (!canWrite()) throw new Error("The time for a card write is over");
  };
  for (const plan of plans) {
    check();
    await stripe.setSubscriptionCard(plan.id, card);
    wrote++;
  }
  if (writeCustomer) {
    check();
    await stripe.setCustomerCard(customer, card);
    wrote++;
  }
  try {
    const after = await stripe.cardState(customer);
    return { wrote, confirmed: after.gone || (after.customerDefault === card && !after.plans.some((p) => isWrong(p, card))) };
  } catch (e) {
    console.error("[billing] card read after a write failed", e instanceof Error ? e.message : "failed");
    return { wrote, confirmed: false };
  }
}

export interface CardSettled {
  session: string | null;
  wrote: number;
  failure: unknown;
}

export async function settleNewestCard(cardId: string, customer: string, first: NewestCard, seams: CardSeams, made?: PlanCard): Promise<CardSettled> {
  let target = first;
  let wrote = 0;
  let failure: unknown = null;
  for (let tries = 0; tries < CARD_TRIES; tries++) {
    if (!target.paymentMethod) return { session: target.session, wrote, failure: null };
    let confirmed = false;
    failure = null;
    try {
      const done = await convergeCard(customer, target.paymentMethod, seams, made);
      wrote += done.wrote;
      confirmed = done.confirmed;
    } catch (e) {
      failure = e;
      console.error("[billing] card write failed", e instanceof Error ? e.message : "failed");
    }
    const answer = await seams.rows.settleCard(cardId, target.session, confirmed);
    if (answer.state !== "newer") return { session: target.session, wrote, failure };
    target = { session: answer.session, paymentMethod: answer.paymentMethod };
  }
  return { session: target.session, wrote, failure: failure ?? new Error("Card updates kept overtaking this one") };
}

export type SendOutcome = { status: "sent"; emailId: string } | { status: "refused"; error: string } | { status: "unknown"; error: string } | { status: "busy" };

export interface CardCheckSeams extends CardSeams {
  planStarted?(row: CardRow, start: PlanStart): Promise<void>;
  announcePlan(row: CardRow, start: PlanStart): Promise<SendOutcome | { status: "not_sent"; released: boolean }>;
  planEmailClaim(cardId: string, generation: number): Promise<"pending" | "sent" | "unknown">;
  alertTeam(row: CardRow, start: PlanStart): Promise<SendOutcome>;
}

export type PlanCheck =
  | "none"
  | "waiting"
  | "started"
  | "other"
  | "needs_team";

export const startedOutcome = (plan: PlanCard, emailAllowed = true): PlanStartOutcome => ({
  state: "started", subscription: plan.id, firstCharge: plan.firstCharge, email: emailAllowed && !plan.paidRestart && planNotOver(plan.status) && plan.firstCharge !== null,
});

export type PressStep =
  | { step: "landed"; plan: PlanCard }
  | { step: "other"; plan: PlanCard }
  | { step: "already" }
  | { step: "unconfirmed" }
  | { step: "needs_team" }
  | { step: "admit"; generation: number; card: string | null };

export function pressStep(start: PlanStart | null, plans: PlanCard[], now: number): PressStep {
  const running = plans.find((p) => planNotOver(p.status));
  if (!start) return running ? { step: "already" } : { step: "admit", generation: 1, card: null };
  if (start.state === "open") {
    const landed = plans.find((p) => p.startKey === start.key);
    if (landed) return { step: "landed", plan: landed };
    if (running) return { step: "other", plan: running };
    const age = now - start.at;
    if (age >= PLAN_KEY_MS) return { step: "needs_team" };
    if (age >= PLAN_RETRY_MS) return { step: "unconfirmed" };
    return { step: "admit", generation: start.generation, card: start.card };
  }
  if (running) return { step: "already" };
  if ((start.state === "started" || start.state === "other") && !plans.some((p) => p.id === start.subscription)) return { step: "already" };
  return { step: "admit", generation: start.generation + 1, card: null };
}

const closed = (start: PlanStart, outcome: PlanStartOutcome, now: number): PlanStart => ({
  ...start, state: outcome.state, finished: now,
  subscription: outcome.subscription,
  firstCharge: outcome.state === "started" ? outcome.firstCharge : null,
  email: outcome.state === "started" && outcome.email ? "pending" : "none",
});

async function checkOpenStart(row: CardRow, start: PlanStart, seams: CardCheckSeams, now: number): Promise<{ plan: PlanCheck; start: PlanStart; justClosed: boolean }> {
  if (now - start.at < PLAN_ANSWER_MS) return { plan: "waiting", start, justClosed: false };
  const { plans } = await seams.stripe.cardState(row.customer);
  const step = pressStep(start, plans, now);
  if (step.step === "landed") {
    const outcome = startedOutcome(step.plan, !row.deletionQueued);
    await seams.rows.finishPlanStart(row.cardId, start.generation, outcome);
    return { plan: "started", start: closed(start, outcome, now), justClosed: true };
  }
  if (step.step !== "needs_team" && !(step.step === "other" && now - start.at >= PLAN_KEY_MS)) return { plan: "waiting", start, justClosed: false };
  if (start.alert === null) {
    if (!seams.canWrite()) throw new Error("The time for the team's alert is over");
    const sent = await seams.alertTeam(row, start);
    if (sent.status === "refused") throw new Error(`The team's alert did not go: ${sent.error}`);
  }
  return { plan: "needs_team", start, justClosed: false };
}

async function tellParent(row: CardRow, start: PlanStart, seams: CardCheckSeams, justClosed: boolean, now: number): Promise<PlanEmail> {
  if (start.email !== "pending") return start.email;
  if (!justClosed && start.finished !== null && now - start.finished < PLAN_ANSWER_MS) return "pending";
  if (!seams.canWrite()) return "pending";
  const sent = await seams.announcePlan(row, start);
  if (sent.status === "not_sent") return "pending";
  if (sent.status === "refused") throw new Error(`The plan email did not go: ${sent.error}`);
  const state = sent.status === "busy" ? await seams.planEmailClaim(row.cardId, start.generation) : sent.status;
  if (state !== "pending") await seams.rows.notePlanEmail(row.cardId, start.generation, state);
  return state;
}

export interface CardCheck {
  wrote: number;
  plan: PlanCheck;
  email: PlanEmail;
  failure: unknown;
}

async function writePlanState(row: CardRow, start: PlanStart, seams: CardCheckSeams) {
  try {
    await seams.planStarted?.(row, start);
  } catch (e) {
    console.error("[billing] plan state after a closed start failed", e instanceof Error ? e.message : "failed");
  }
}

export async function checkCardRow(row: CardRow, seams: CardCheckSeams, now = Date.now()): Promise<CardCheck> {
  const card = row.deletionQueued ? { wrote: 0, failure: null } : await settleNewestCard(row.cardId, row.customer, row, seams);
  if (!row.planStart) return { wrote: card.wrote, plan: "none", email: "none", failure: card.failure };
  let start = row.planStart;
  let plan: PlanCheck = "none";
  let justClosed = false;
  try {
    if (start.state === "open") ({ plan, start, justClosed } = await checkOpenStart(row, start, seams, now));
    if (justClosed) await writePlanState(row, start, seams);
    return { wrote: card.wrote, plan, email: row.deletionQueued ? "none" : await tellParent(row, start, seams, justClosed, now), failure: card.failure };
  } catch (e) {
    console.error("[billing] plan start check failed", e instanceof Error ? e.message : "failed");
    return { wrote: card.wrote, plan: start.state === "open" && plan === "none" ? "waiting" : plan, email: start.email, failure: card.failure ?? e };
  }
}

export async function checkCustomerCard(customer: string, seams: CardCheckSeams, now = Date.now()): Promise<CardCheck | null> {
  const row = await seams.rows.cardRowOfCustomer(customer);
  return row && checkCardRow(row, seams, now);
}

export interface CardSweep {
  due: number;
  checked: number;
  corrected: number;
  plans: number;
  emails: number;
  needsTeam: number;
  failed: number;
  outOfTime: boolean;
}

export interface SweepTime {
  now(): number;
  startBy: number;
  signal?: AbortSignal;
}

function untilEnd<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  let stop: () => void = () => {};
  const ended = new Promise<never>((_, reject) => {
    stop = () => reject(new Error("The sweep's time is over"));
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
  });
  return Promise.race([work, ended]).finally(() => signal.removeEventListener("abort", stop));
}

export async function sweepCards(seams: CardCheckSeams, time: SweepTime, limit = SWEEP_LIMIT): Promise<CardSweep> {
  const rows = await untilEnd(seams.rows.dueCardRows(time.now() - CARD_WATCH_MS, limit), time.signal);
  const result: CardSweep = { due: rows.length, checked: 0, corrected: 0, plans: 0, emails: 0, needsTeam: 0, failed: 0, outOfTime: false };
  for (const row of rows) {
    if (time.now() >= time.startBy || time.signal?.aborted) {
      result.outOfTime = true;
      break;
    }
    try {
      if (!row.deletionQueued) await untilEnd(seams.rows.noteCardChecked(row.cardId), time.signal);
    } catch (e) {
      console.error("[billing] card row note failed", e instanceof Error ? e.message : "failed");
    }
    try {
      const was = row.planStart?.email;
      const check = await untilEnd(checkCardRow(row, seams, time.now()), time.signal);
      result.checked++;
      if (check.wrote > 0) result.corrected++;
      if (check.plan === "started" || check.plan === "other") result.plans++;
      if (check.plan === "needs_team") result.needsTeam++;
      if (check.email !== was && (check.email === "sent" || check.email === "unknown")) result.emails++;
      if (check.failure) result.failed++;
    } catch (e) {
      result.failed++;
      if (time.signal?.aborted) result.outOfTime = true;
      console.error("[billing] card row check failed", e instanceof Error ? e.message : "failed");
    }
  }
  return result;
}

export interface PlanReadRows {
  duePlanReads(limit: number): Promise<PlanRead[]>;
  notePlanReadTried(childId: string): Promise<void>;
  dueStartReads(limit: number): Promise<PlanRead[]>;
  noteStartReadTried(childId: string): Promise<void>;
}

export interface PlanReadSweep {
  due: number;
  read: number;
  changed: number;
  unclear: number;
  failed: number;
  outOfTime: boolean;
}

export const START_READ_LIMIT = 3;

type Lane = { list: (limit: number) => Promise<PlanRead[]>; note: (childId: string) => Promise<void>; limit: number; requireNote?: boolean };

async function readLane({ list, note, limit, requireNote = false }: Lane, states: PlanStates, time: SweepTime): Promise<PlanReadSweep> {
  const due = await untilEnd(list(limit), time.signal);
  const result: PlanReadSweep = { due: due.length, read: 0, changed: 0, unclear: 0, failed: 0, outOfTime: false };
  for (const row of due) {
    if (time.now() >= time.startBy || time.signal?.aborted) {
      result.outOfTime = true;
      break;
    }
    try {
      await untilEnd(note(row.childId), time.signal);
    } catch (e) {
      console.error("[plan state] re-read note failed", e instanceof Error ? e.message : "failed");
      if (requireNote) {
        result.failed++;
        if (time.signal?.aborted) result.outOfTime = true;
        continue;
      }
    }
    try {
      const { save, plan } = await untilEnd(rereadPlan(row, states), time.signal);
      if (save === "no_match") throw new Error("No card setup has this customer");
      if (save === "unclear") {
        result.unclear++;
        continue;
      }
      result.read++;
      if (save === "stored" && plan.kind !== row.kind) result.changed++;
    } catch (e) {
      result.failed++;
      if (time.signal?.aborted) result.outOfTime = true;
      console.error("[plan state] re-read failed", e instanceof Error ? e.message : "failed");
    }
  }
  return result;
}

export async function sweepPlanReads(rows: PlanReadRows, states: PlanStates, time: SweepTime, limit = SWEEP_LIMIT): Promise<PlanReadSweep> {
  const [ordinary, starts] = await Promise.allSettled([
    readLane({ list: (n) => rows.duePlanReads(n), note: (c) => rows.notePlanReadTried(c), limit }, states, time),
    readLane({ list: (n) => rows.dueStartReads(n), note: (c) => rows.noteStartReadTried(c), limit: START_READ_LIMIT, requireNote: true }, states, time),
  ]);
  if (ordinary.status === "rejected") throw ordinary.reason;
  if (starts.status === "rejected") {
    console.error("[plan state] start re-read rows failed", starts.reason instanceof Error ? starts.reason.message : "failed");
    return { ...ordinary.value, failed: ordinary.value.failed + 1, outOfTime: ordinary.value.outOfTime || Boolean(time.signal?.aborted) };
  }
  const a = ordinary.value, b = starts.value;
  return { due: a.due + b.due, read: a.read + b.read, changed: a.changed + b.changed, unclear: a.unclear + b.unclear, failed: a.failed + b.failed, outOfTime: a.outOfTime || b.outOfTime };
}
