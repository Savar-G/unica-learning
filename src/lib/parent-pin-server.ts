import "server-only";
import { adminClient } from "@/lib/supabase-auth";
import { parentPins, type CheckResult, type ForgotResult, type ParentPins, type ProvePassword } from "@/lib/parent-pin";
import { pinStore } from "@/lib/parent-pin-store";

export function serverPins(): ParentPins | null {
  const admin = adminClient();
  return admin && parentPins(pinStore(admin));
}

export async function checkParentPin(parentId: string, pin: string, pins: ParentPins | null = serverPins()): Promise<CheckResult | { ok: false; error: "unavailable" }> {
  if (!pins) return { ok: false, error: "unavailable" };
  try {
    return await pins.check(parentId, pin);
  } catch (error) {
    console.error("[pin] check failed", error instanceof Error ? error.message : error);
    return { ok: false, error: "unavailable" };
  }
}

export type PinFormResult =
  | { ok: true }
  | { ok: false; error: "invalid" | "current_required" | "unavailable" | "signed_out" | "bad_json" }
  | { ok: false; error: "wrong"; attemptsLeft: number }
  | { ok: false; error: "locked"; retryAt: number };

export async function savePin(parentId: string, body: unknown, pins: ParentPins | null = serverPins()): Promise<{ status: number; result: PinFormResult }> {
  const { pin, current } = (body ?? {}) as { pin?: unknown; current?: unknown };
  if (typeof pin !== "string" || (current !== undefined && typeof current !== "string")) return { status: 400, result: { ok: false, error: "invalid" } };
  if (!pins) return { status: 503, result: { ok: false, error: "unavailable" } };
  try {
    const result = await pins.set(parentId, pin, current);
    if (result.ok) return { status: 200, result };
    return { status: result.error === "locked" ? 429 : result.error === "wrong" ? 403 : 400, result };
  } catch (error) {
    console.error("[pin] save failed", error instanceof Error ? error.message : error);
    return { status: 502, result: { ok: false, error: "unavailable" } };
  }
}

export async function pinIsSet(parentId: string, pins: ParentPins | null = serverPins()): Promise<boolean | null> {
  if (!pins) return null;
  try {
    return await pins.isSet(parentId);
  } catch (error) {
    console.error("[pin] load failed", error instanceof Error ? error.message : error);
    return null;
  }
}

export type ForgotPinResult = ForgotResult | { ok: false; error: "signed_out" | "bad_json" };

export async function resetForgottenPin(parentId: string, body: unknown, prove: ProvePassword, pins: ParentPins | null = serverPins()): Promise<{ status: number; result: ForgotPinResult }> {
  const { password, pin } = (body ?? {}) as { password?: unknown; pin?: unknown };
  if (typeof password !== "string" || typeof pin !== "string") return { status: 400, result: { ok: false, error: "invalid" } };
  if (!pins) return { status: 503, result: { ok: false, error: "unavailable" } };
  try {
    const result = await pins.forgot(parentId, password, pin, prove);
    if (result.ok) return { status: 200, result };
    const status = { invalid: 400, not_set: 400, unavailable: 503, wrong_password: 403, locked: 429 }[result.error];
    return { status, result };
  } catch (error) {
    console.error("[pin] reset failed", error instanceof Error ? error.message : error);
    return { status: 502, result: { ok: false, error: "unavailable" } };
  }
}
