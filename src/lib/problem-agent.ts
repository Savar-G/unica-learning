import "server-only";
import { PACIFIC_ZONE } from "@/lib/canada-postal-zones";
import { PROBLEMS_PATH, slackText } from "@/lib/problems";
import { adminClient } from "@/lib/supabase-auth";

export const AGENT_KEY_SHA256 = "e3426ef02b57ad91811e19ae325b94192fe85a12883a2f395c9393369154c27f";
export const LOOKS_PER_DAY = 3;
const DAY_MS = 86_400_000;
const pacificDay = (at: number) => new Date(at).toLocaleDateString("en-CA", { timeZone: PACIFIC_ZONE });

export interface Findings { affects: string | null; cause: string; fix: string | null; fixUrl: string | null }
interface Row { id: string; status: string; first_seen_at: string; reopened_at: string | null; looked_at: string | null }

export function toLookAt(rows: readonly Row[], now: number): string[] {
  const done = rows.filter((r) => r.looked_at && pacificDay(Date.parse(r.looked_at)) === pacificDay(now)).length;
  const waitingSince = (r: Row) => Date.parse(r.reopened_at ?? r.first_seen_at);
  return rows.filter((r) => r.status === "new" && !r.looked_at).sort((a, b) => waitingSince(a) - waitingSince(b))
    .slice(0, Math.max(0, LOOKS_PER_DAY - done)).map((r) => r.id);
}

function database(signal: AbortSignal) {
  const db = adminClient(signal, { retry: false });
  if (!db) throw new Error("database unavailable");
  return db;
}

export async function agentList(signal: AbortSignal, now = Date.now()) {
  const { data, error } = await database(signal).from("problems")
    .select("id, fingerprint, source, area, title, what, status, seen, first_seen_at, last_seen_at, fixed_at, reopened_at, affects, cause, fix, fix_url, looked_at")
    .or(`status.neq.fixed,fixed_at.gte.${new Date(now - 30 * DAY_MS).toISOString()}`)
    .order("status", { ascending: false }).order("looked_at", { ascending: true, nullsFirst: true }).order("first_seen_at").limit(300);
  if (error) throw new Error(error.message);
  return { readAt: new Date(now).toISOString(), look: toLookAt(data, now), problems: data };
}

export async function saveFindings(id: string, found: Findings, readAt: string, signal: AbortSignal): Promise<boolean> {
  const { data, error } = await database(signal).from("problems").update({
    affects: found.affects, cause: found.cause, fix: found.fix, looked_at: new Date().toISOString(), ...(found.fixUrl ? { fix_url: found.fixUrl } : {}),
  }).eq("id", id).neq("status", "fixed").or(`reopened_at.is.null,reopened_at.lte.${readAt}`).select("id");
  if (error) throw new Error(error.message);
  return data.length === 1;
}

export function weeklyText(note: string): string {
  const lines = note.split("\n").map(slackText).filter(Boolean).slice(0, 5).map((line) => `• ${line.replace(/^[•*-]\s*/, "")}`);
  return [`:mag: Weekly look at what keeps breaking. <https://unicalearning.com${PROBLEMS_PATH}|Open the list>`, ...lines].join("\n");
}
