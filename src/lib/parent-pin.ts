import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

export const PIN_POLICY = { maxAttempts: 5, lockMs: 15 * 60_000 } as const;
export interface PinPolicy { maxAttempts: number; lockMs: number }

const PIN = /^[0-9]{4}$/;
export const validPin = (pin: unknown): pin is string => typeof pin === "string" && PIN.test(pin);

export type PinClaim =
  | { kind: "none" }
  | { kind: "locked"; until: number }
  | { kind: "open"; hash: string; attemptsLeft: number; lockedUntil: number | null };

export interface PinStore {
  has(parentId: string): Promise<boolean>;
  create(parentId: string, hash: string): Promise<boolean>;
  replace(parentId: string, oldHash: string, newHash: string): Promise<boolean>;
  claim(parentId: string, now: number, policy: PinPolicy): Promise<PinClaim>;
  clear(parentId: string, hash: string): Promise<void>;
  claimReset(parentId: string, now: number, policy: PinPolicy): Promise<ResetClaim>;
  reset(parentId: string, hash: string): Promise<void>;
}

export type ResetClaim =
  | { kind: "none" }
  | { kind: "locked"; until: number }
  | { kind: "open"; attemptsLeft: number; lockedUntil: number | null };

export type ProvePassword = (password: string) => Promise<"ok" | "wrong" | "unavailable">;

export type ForgotResult =
  | { ok: true }
  | { ok: false; error: "invalid" | "not_set" | "unavailable" }
  | { ok: false; error: "wrong_password"; attemptsLeft: number }
  | { ok: false; error: "locked"; retryAt: number };

export type CheckResult =
  | { ok: true }
  | { ok: false; error: "invalid" | "not_set" }
  | { ok: false; error: "wrong"; attemptsLeft: number }
  | { ok: false; error: "locked"; retryAt: number };

export type SetResult =
  | { ok: true }
  | { ok: false; error: "invalid" | "current_required" }
  | { ok: false; error: "wrong"; attemptsLeft: number }
  | { ok: false; error: "locked"; retryAt: number };

export interface ParentPins {
  isSet(parentId: string): Promise<boolean>;
  set(parentId: string, pin: string, current?: string): Promise<SetResult>;
  check(parentId: string, pin: string): Promise<CheckResult>;
  forgot(parentId: string, password: string, pin: string, prove: ProvePassword): Promise<ForgotResult>;
}

const KEY_LENGTH = 32;
const SCRYPT = { N: 16384, r: 8, p: 1 } as const;
const derive = (pin: string, salt: Buffer, length: number, params: { N: number; r: number; p: number }) =>
  new Promise<Buffer>((resolve, reject) => scrypt(pin, salt, length, params, (error, key) => (error ? reject(error) : resolve(key))));

export async function hashPin(pin: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(pin, salt, KEY_LENGTH, SCRYPT);
  return ["scrypt", SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString("base64"), key.toString("base64")].join("$");
}

export async function matches(pin: string, stored: string): Promise<boolean> {
  const [scheme, n, r, p, salt, key] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !key) return false;
  const expected = Buffer.from(key, "base64");
  const actual = await derive(pin, Buffer.from(salt, "base64"), expected.length, { N: Number(n), r: Number(r), p: Number(p) });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function parentPins(store: PinStore, { now = Date.now, policy = PIN_POLICY }: { now?: () => number; policy?: PinPolicy } = {}): ParentPins {
  async function verify(parentId: string, pin: string, clearOnSuccess: boolean): Promise<CheckResult & { hash?: string }> {
    if (!validPin(pin)) return { ok: false, error: "invalid" };
    const claim = await store.claim(parentId, now(), policy);
    if (claim.kind === "none") return { ok: false, error: "not_set" };
    if (claim.kind === "locked") return { ok: false, error: "locked", retryAt: claim.until };
    if (await matches(pin, claim.hash)) {
      if (clearOnSuccess) await store.clear(parentId, claim.hash);
      return { ok: true, hash: claim.hash };
    }
    if (claim.attemptsLeft <= 0 && claim.lockedUntil !== null) return { ok: false, error: "locked", retryAt: claim.lockedUntil };
    return { ok: false, error: "wrong", attemptsLeft: claim.attemptsLeft };
  }

  return {
    isSet: (parentId) => store.has(parentId),
    async check(parentId, pin) {
      const result = await verify(parentId, pin, true);
      return result.ok ? { ok: true } : result;
    },
    async set(parentId, pin, current) {
      if (!validPin(pin)) return { ok: false, error: "invalid" };
      const hash = await hashPin(pin);
      if (!(await store.has(parentId)) && (await store.create(parentId, hash))) return { ok: true };
      if (current === undefined) return { ok: false, error: "current_required" };
      const proof = await verify(parentId, current, false);
      if (!proof.ok) {
        if (proof.error === "wrong" || proof.error === "locked") return proof;
        return { ok: false, error: "current_required" };
      }
      if (await store.replace(parentId, proof.hash!, hash)) return { ok: true };
      return { ok: false, error: "current_required" };
    },
    async forgot(parentId, password, pin, prove) {
      if (!validPin(pin) || typeof password !== "string" || password === "" || password.length > 1000) return { ok: false, error: "invalid" };
      const claim = await store.claimReset(parentId, now(), policy);
      if (claim.kind === "none") return { ok: false, error: "not_set" };
      if (claim.kind === "locked") return { ok: false, error: "locked", retryAt: claim.until };
      const proof = await prove(password);
      if (proof === "unavailable") return { ok: false, error: "unavailable" };
      if (proof === "wrong") {
        if (claim.attemptsLeft <= 0 && claim.lockedUntil !== null) return { ok: false, error: "locked", retryAt: claim.lockedUntil };
        return { ok: false, error: "wrong_password", attemptsLeft: claim.attemptsLeft };
      }
      await store.reset(parentId, await hashPin(pin));
      return { ok: true };
    },
  };
}
