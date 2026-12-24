import "server-only";
import type { AdminSession } from "@/lib/admin-store";
import { FREE_MONTH_SOURCES } from "@/lib/family-plan-words";

export interface FreeMonthState {
  given: boolean;
  source: (typeof FREE_MONTH_SOURCES)[number] | null;
  givenAt: string | null;
  givenBy: string | null;
  promised: boolean;
  takenBackAt: string | null;
  takenBackBy: string | null;
  planStarted: boolean;
}

export type SetFreeMonthAnswer = "saved" | "plan_started" | "promised" | "not_found";
const ANSWERS: readonly SetFreeMonthAnswer[] = ["saved", "plan_started", "promised", "not_found"];

const text = (value: unknown) => (typeof value === "string" ? value : null);

export async function freeMonthState(a: AdminSession, parentId: string): Promise<FreeMonthState | null> {
  const { data, error } = await a.db.rpc("admin_family_free_month", { p_parent: parentId });
  if (error || !data || typeof data !== "object" || Array.isArray(data) || typeof data.given !== "boolean") {
    console.error("[admin] free month unread", error?.message ?? "no answer");
    return null;
  }
  return {
    given: data.given, source: FREE_MONTH_SOURCES.find((s) => s === data.source) ?? null,
    givenAt: text(data.given_at), givenBy: text(data.given_by), promised: data.promised === true,
    takenBackAt: text(data.taken_back_at), takenBackBy: text(data.taken_back_by), planStarted: data.plan_started === true,
  };
}

export async function setFreeMonth(a: AdminSession, parentId: string, on: boolean): Promise<SetFreeMonthAnswer> {
  const { data, error } = await a.db.rpc("admin_set_family_free_month", { p_parent: parentId, p_on: on });
  if (error) throw new Error(`Free month: ${error.message}`);
  const answer = ANSWERS.find((x) => x === data);
  if (!answer) throw new Error("Free month: unexpected answer");
  return answer;
}
