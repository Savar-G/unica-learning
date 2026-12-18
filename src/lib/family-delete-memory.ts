import type { DeleteCodeStore } from "@/lib/family-delete-code";
import type { AttemptClaim, FamilyDeleteStore, FamilyPlans } from "@/lib/family-delete";

export const HOLD_LEASE_MS = 5 * 60_000;

export interface MemoryFamily {
  plans: Record<string, string[]>;
  holds: number;
  openPlanStart: () => boolean;
  admin: boolean;
  gone: boolean;
  fenced: boolean;
  plansStopped: boolean;
  deleteHold: { token: string; until: number } | null;
  time: number;
  fail: { customers?: boolean; read?: boolean; readAfterStop?: boolean; stop?: string[]; stopLost?: string[]; request?: boolean; check?: boolean; hold?: boolean; release?: boolean };
  holdBeforeRequest: boolean;
  log: string[];
  attempts: { failed: number; lockedUntil: number | null };
  code: { hash: string; expiresAt: number } | null;
  codeSends: number[];
}

export function memoryFamily(over: Partial<MemoryFamily> = {}): MemoryFamily {
  return { plans: {}, holds: 0, openPlanStart: () => false, admin: false, gone: false, fenced: false, plansStopped: false, deleteHold: null, time: 0, fail: {}, holdBeforeRequest: false, log: [], attempts: { failed: 0, lockedUntil: null }, code: null, codeSends: [], ...over };
}

export function memoryDeleteStore(f: MemoryFamily): FamilyDeleteStore {
  const verdict = () => (f.admin ? "protected" as const : f.gone ? "missing" as const : f.holds > 0 ? "busy" as const : null);
  const live = () => (f.deleteHold && f.deleteHold.until > f.time ? f.deleteHold : null);
  return {
    async claimAttempt(_parent, now, policy): Promise<AttemptClaim> {
      const a = f.attempts;
      if (a.lockedUntil !== null && a.lockedUntil > now) return { kind: "locked", until: a.lockedUntil };
      if (a.lockedUntil !== null) { a.failed = 0; a.lockedUntil = null; }
      a.failed += 1;
      if (a.failed >= policy.maxAttempts) a.lockedUntil = now + policy.lockMs;
      f.log.push("claim");
      return { kind: "open", attemptsLeft: Math.max(0, policy.maxAttempts - a.failed), lockedUntil: a.lockedUntil };
    },
    async clearAttempts() {
      f.attempts = { failed: 0, lockedUntil: null };
    },
    async check() {
      if (f.fail.check) throw new Error("Database down");
      return verdict() ?? (live() ? "busy" : f.openPlanStart() ? "plan_start" : "ready");
    },
    async hold(_parent, token) {
      if (f.fail.hold) throw new Error("Database down");
      const refused = verdict();
      if (refused) return refused;
      const other = live();
      if (other && other.token !== token) return "busy";
      if (f.openPlanStart()) return "plan_start";
      f.deleteHold = { token, until: f.time + HOLD_LEASE_MS };
      f.log.push("hold");
      return "held";
    },
    async release(_parent, token) {
      if (f.fail.release) throw new Error("Database down");
      if (f.deleteHold?.token === token) { f.deleteHold = null; f.log.push("release"); }
    },
    async request(_parent, token) {
      if (f.holdBeforeRequest) { f.holds += 1; f.holdBeforeRequest = false; }
      if (f.fail.request) throw new Error("Database down");
      const refused = verdict();
      if (refused) return refused;
      if (live()?.token !== token) return "busy";
      if (f.openPlanStart()) return "plan_start";
      f.fenced = true;
      f.plansStopped = true;
      f.deleteHold = null;
      f.log.push("queued");
      return "requested";
    },
  };
}

export function memoryDeleteCodes(f: MemoryFamily): DeleteCodeStore {
  return {
    async begin(_parent, hash, policy) {
      const now = f.time;
      if (f.attempts.lockedUntil !== null && f.attempts.lockedUntil > now) return { kind: "locked", until: f.attempts.lockedUntil };
      const day = f.codeSends.filter((at) => at > now - policy.dayMs);
      const hour = day.filter((at) => at > now - policy.windowMs);
      const full = [...(hour.length >= policy.perWindow ? [hour[0] + policy.windowMs] : []), ...(day.length >= policy.perDay ? [day[0] + policy.dayMs] : [])];
      if (full.length > 0) return { kind: "too_many", until: Math.max(...full) };
      f.codeSends = [...day, now];
      f.code = { hash, expiresAt: now + policy.ttlMs };
      return { kind: "ok" };
    },
    async read() {
      return f.code && f.code.expiresAt > f.time ? f.code.hash : null;
    },
    async spend(_parent, hash) {
      if (f.code?.hash !== hash || f.code.expiresAt <= f.time) return false;
      f.code = null;
      return true;
    },
  };
}

export function memoryPlans(f: MemoryFamily): FamilyPlans {
  let stopping = false;
  return {
    async customers() {
      if (f.fail.customers) throw new Error("Booking customer unresolved");
      return Object.keys(f.plans);
    },
    async running(customer) {
      if (f.fail.read && !stopping) throw new Error("Stripe down");
      if (f.fail.readAfterStop && stopping) throw new Error("Stripe down");
      return [...(f.plans[customer] ?? [])];
    },
    async stop(plan) {
      stopping = true;
      if (f.fail.stop?.includes(plan)) throw new Error("Stripe down");
      for (const customer of Object.keys(f.plans)) f.plans[customer] = f.plans[customer].filter((id) => id !== plan);
      f.log.push(`stop ${plan}`);
      if (f.fail.stopLost?.includes(plan)) throw new Error("The answer was lost");
    },
  };
}

export function memoryPlanStart(f: MemoryFamily) {
  return (customer: string, plan: string): "started" | "family_unavailable" => {
    if (f.fenced || (f.deleteHold && f.deleteHold.until > f.time)) return "family_unavailable";
    (f.plans[customer] ??= []).push(plan);
    f.log.push(`start ${plan}`);
    return "started";
  };
}
