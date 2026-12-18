export const DELETE_WORD = "DELETE";

export const DELETE_CODE_LENGTH = 6;
const CODE_FORM = new RegExp(`^[0-9]{${DELETE_CODE_LENGTH}}$`);
export const validDeleteCode = (code: unknown): code is string => typeof code === "string" && CODE_FORM.test(code);

export type ProveCode = (code: string) => Promise<"ok" | "wrong" | "ended">;

export const FAMILY_DELETED_PATH = "/family-deleted";

export const PLANS_STOPPED_COOKIE = "unica_plans_stopped";

export const FAMILY_DELETED_STATUS = 410;

export function familyPath(pathname: string): "page" | "api" | null {
  const under = (base: string) => pathname === base || pathname.startsWith(`${base}/`);
  if (under("/api/account") || under("/api/desk")) return "api";
  if (under("/account") || under("/tutor")) return "page";
  return null;
}

export const DELETE_POLICY = { maxAttempts: 5, lockMs: 15 * 60_000 } as const;
export interface DeletePolicy { maxAttempts: number; lockMs: number }

export type AttemptClaim =
  | { kind: "locked"; until: number }
  | { kind: "open"; attemptsLeft: number; lockedUntil: number | null };

export interface FamilyDeleteStore {
  claimAttempt(parent: string, now: number, policy: DeletePolicy): Promise<AttemptClaim>;
  clearAttempts(parent: string): Promise<void>;
  check(parent: string): Promise<"ready" | "busy" | "plan_start" | "protected" | "missing">;
  hold(parent: string, token: string): Promise<"held" | "busy" | "plan_start" | "protected" | "missing">;
  release(parent: string, token: string): Promise<void>;
  request(parent: string, token: string): Promise<"requested" | "busy" | "plan_start" | "protected" | "missing">;
}

export interface FamilyPlans {
  customers(parent: string): Promise<string[]>;
  running(customer: string): Promise<string[]>;
  stop(plan: string): Promise<void>;
}

export type FamilyDeleteResult =
  | { ok: true; plansStopped: number }
  | { ok: false; error: "invalid" | "unavailable" | "busy" | "protected" | "not_found" | "code_ended" }
  | { ok: false; error: "wrong_code"; attemptsLeft: number }
  | { ok: false; error: "locked"; retryAt: number }
  | { ok: false; error: "not_finished"; plansStopped: number }
  | { ok: false; error: "plan_start"; plansStopped: number };

export interface FamilyDeleteSeams {
  store: FamilyDeleteStore;
  plans: FamilyPlans;
  now?: () => number;
  policy?: DeletePolicy;
  newToken?: () => string;
}

export async function requestFamilyDelete(parent: string, input: unknown, prove: ProveCode, { store, plans, now = Date.now, policy = DELETE_POLICY, newToken = () => crypto.randomUUID() }: FamilyDeleteSeams): Promise<FamilyDeleteResult> {
  const { code, confirm } = (input ?? {}) as { code?: unknown; confirm?: unknown };
  if (confirm !== DELETE_WORD || !validDeleteCode(code)) return { ok: false, error: "invalid" };

  const claim = await store.claimAttempt(parent, now(), policy);
  if (claim.kind === "locked") return { ok: false, error: "locked", retryAt: claim.until };
  const proof = await prove(code);
  if (proof !== "ok") {
    if (claim.attemptsLeft <= 0 && claim.lockedUntil !== null) return { ok: false, error: "locked", retryAt: claim.lockedUntil };
    return proof === "ended" ? { ok: false, error: "code_ended" } : { ok: false, error: "wrong_code", attemptsLeft: claim.attemptsLeft };
  }
  await store.clearAttempts(parent);

  const ready = await store.check(parent);
  if (ready === "missing") return { ok: false, error: "not_found" };
  if (ready === "plan_start") return { ok: false, error: "plan_start", plansStopped: 0 };
  if (ready !== "ready") return { ok: false, error: ready };

  const everyPlan = async () => (await Promise.all((await plans.customers(parent)).map((c) => plans.running(c)))).flat();
  let running: string[];
  try {
    running = await everyPlan();
  } catch {
    return { ok: false, error: "unavailable" };
  }

  let known = 0;
  try {
    for (const plan of running) {
      await plans.stop(plan);
      known++;
    }
  } catch { }

  const token = newToken();
  const letGo = async () => { await store.release(parent, token).catch(() => {}); };
  let hold: Awaited<ReturnType<FamilyDeleteStore["hold"]>>;
  try {
    hold = await store.hold(parent, token);
  } catch {
    await letGo();
    return { ok: false, error: "not_finished", plansStopped: known };
  }
  if (hold === "plan_start") return { ok: false, error: "plan_start", plansStopped: known };
  if (hold !== "held") return running.length === 0 && hold === "busy" ? { ok: false, error: "busy" } : { ok: false, error: "not_finished", plansStopped: known };

  let left: string[];
  try {
    left = await everyPlan();
  } catch {
    await letGo();
    return { ok: false, error: "not_finished", plansStopped: known };
  }
  const plansStopped = running.filter((plan) => !left.includes(plan)).length;
  if (left.length > 0) {
    await letGo();
    return { ok: false, error: "not_finished", plansStopped };
  }

  let requested: Awaited<ReturnType<FamilyDeleteStore["request"]>> | null = null;
  try {
    requested = await store.request(parent, token);
    if (requested === "requested") return { ok: true, plansStopped };
  } catch { }
  await letGo();
  return { ok: false, error: requested === "plan_start" ? "plan_start" : "not_finished", plansStopped };
}
