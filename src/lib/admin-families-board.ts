import { gradeLabel } from "@/lib/assessment/grades";
import { EMAIL_LABEL, STAGE_SHORT, at, ago, emailFailed, since, type Dashboard, type EmailEvent, type Family, type Stage } from "@/lib/admin-dashboard";
import type { ProgressSnapshot } from "@/lib/admin-progress";
import { formatInZone, localDay, PACIFIC_ZONE } from "@/lib/family-time";
import { CURRICULA } from "@/lib/signup";

export type BoardColumnKey = "signed" | "testing" | "report" | "card" | "customer";
export type BoardLaneKey = "waitlist" | "cancelled";
export type BoardKey = BoardColumnKey | BoardLaneKey;
export type BoardTone = "muted" | "info" | "sun" | "ok" | "bad";

export interface BoardGroup { key: BoardKey; label: string; stages: readonly Stage[]; tone: BoardTone; empty: string }

export const BOARD_COLUMNS: readonly (BoardGroup & { key: BoardColumnKey })[] = [
  { key: "signed", label: "Signed up", stages: ["account"], tone: "muted", empty: "No one is waiting to start the test" },
  { key: "testing", label: "Taking the test", stages: ["started"], tone: "info", empty: "No one is taking the test" },
  { key: "report", label: "Finished the test", stages: ["finished", "card_started"], tone: "info", empty: "No finished tests waiting for a card" },
  { key: "card", label: "Card saved", stages: ["card_saved"], tone: "sun", empty: "No saved cards waiting" },
  { key: "customer", label: "Customer", stages: ["trial", "paying"], tone: "ok", empty: "No customers yet" },
];
export const BOARD_LANES: readonly (BoardGroup & { key: BoardLaneKey })[] = [
  { key: "waitlist", label: "Waitlist", stages: ["waitlist"], tone: "muted", empty: "No one on the waitlist" },
  { key: "cancelled", label: "Cancelled", stages: ["cancelled"], tone: "bad", empty: "No cancelled plans" },
];
const GROUPS: readonly BoardGroup[] = [...BOARD_COLUMNS, ...BOARD_LANES];

export function groupOf(stage: Stage): BoardKey {
  return GROUPS.find((g) => g.stages.includes(stage))!.key;
}

export const BOARD_COLUMN_MAX = 20;
export const NEW_DAYS = 7;
export const LIVE_MS = 3 * 60_000;
const DAY_MS = 86_400_000;

export function isNewFamily(f: Family, now: number): boolean {
  const from = now - NEW_DAYS * DAY_MS;
  return !f.test && f.cards.some((c) => !c.foundInStripe && c.savedAt !== null && Date.parse(c.savedAt) >= from && Date.parse(c.savedAt) <= now);
}

export function liveAt(f: Family, progress: ProgressSnapshot): string | null {
  if (!isLive(f, progress)) return null;
  const seen = f.tests.map((t) => progress.tests[t.id]).filter((p) => !!p && p.open).map((p) => p!.lastActivityAt).sort().at(-1)!;
  return formatInZone(seen, PACIFIC_ZONE, { hour: "numeric", minute: "2-digit" });
}

export function isLive(f: Family, progress: ProgressSnapshot): boolean {
  const now = Date.parse(progress.now);
  return f.tests.some((t) => {
    const p = progress.tests[t.id];
    return !!p && p.open && now - Date.parse(p.lastActivityAt) <= LIVE_MS;
  });
}

export function needsByFamily(d: Pick<Dashboard, "needs">): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const n of d.needs) for (const f of n.families) out.set(f.id, [...(out.get(f.id) ?? []), n.title]);
  return out;
}

export function initials(name: string): string {
  const s = name.trim().split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  return s || "?";
}

const KIDS_SHOWN = 3;

export function kidsLine(f: Family): string {
  if (f.children.length === 0) return "No child yet";
  if (f.children.length === 1) return `${f.children[0].name}, ${gradeLabel(f.children[0].grade)}`;
  const shown = f.children.slice(0, KIDS_SHOWN).map((c) => `${c.name}, ${c.grade === 0 ? "K" : `Gr ${c.grade}`}`).join(" · ");
  const rest = f.children.length - KIDS_SHOWN;
  return rest > 0 ? `${shown} and ${rest} more` : shown;
}

export function timeInStage(f: Family, now: string): string {
  if (localDay(f.stageAt, PACIFIC_ZONE) === localDay(now, PACIFIC_ZONE)) return `since ${formatInZone(f.stageAt, PACIFIC_ZONE, { hour: "numeric", minute: "2-digit" })}`;
  return since(f.stageAt, now);
}

function emailWords(e: EmailEvent, now: string): string {
  if (emailFailed(e)) return `${EMAIL_LABEL[e.kind]} did not reach the parent`;
  if (e.status === "pending") return `${EMAIL_LABEL[e.kind]} waiting to send`;
  return `${EMAIL_LABEL[e.kind]} sent ${ago(e.at, now)}`;
}

export function statusLine(f: Family, progress: ProgressSnapshot, now: string): string {
  return statusWords(f, progress, now).replace(/\.\./g, ".");
}

function statusWords(f: Family, progress: ProgressSnapshot, now: string): string {
  const email = f.lastEmail ? emailWords(f.lastEmail, now) : null;
  const off = f.unsubscribed ? "Turned reminders off" : null;
  switch (f.stage) {
    case "account": {
      if (off) return `Test not started. ${off}.`;
      if (email) return `Test not started. ${email}.`;
      const next = f.nextReminders[0];
      return next ? `Test not started. ${EMAIL_LABEL[next.kind]} ${Date.parse(next.at) <= Date.parse(now) ? "due now" : `due ${at(next.at)}`}.` : "Test not started.";
    }
    case "started": {
      if (f.expired) return "The test expired before the end.";
      const open = f.tests.find((t) => progress.tests[t.id]?.open) ?? f.tests.find((t) => t.id in progress.tests);
      const p = open ? progress.tests[open.id] : null;
      if (p) return f.children.length > 1 && open ? `${open.childName}: ${p.text}.` : `${p.text}.`;
      const t = f.tests[0];
      return t ? `${t.answered} answer${t.answered === 1 ? "" : "s"} so far.` : "Test started.";
    }
    case "finished":
      return off ? `${email ? `${email}. ` : ""}${off}.` : email ? `${email}.` : "Test finished.";
    case "card_started":
      return "Opened the payment page, no card saved.";
    case "card_saved": {
      const saved = f.cards.filter((c) => c.savedAt).length;
      return `${saved > 1 ? `${saved} cards` : "Card"} saved. No plan started yet.`;
    }
    case "trial":
      return f.subscription ? `Free month since ${at(f.subscription.since)}.` : "In the free month.";
    case "paying":
      return f.subscription ? `Paying CAD ${f.subscription.monthly.toFixed(2)} a month.` : "Paying.";
    case "cancelled":
      return f.subscription?.endedAt ? `Plan ended ${at(f.subscription.endedAt)}.` : "Plan ended.";
    case "waitlist": {
      const places = [...new Set(f.children.map((c) => c.province))].filter((p) => p !== "other").map((p) => CURRICULA[p]);
      return places.length ? `Waiting for ${places.join(" and ")}.` : "Waiting for their curriculum.";
    }
  }
}

export interface BoardCard {
  id: string;
  name: string;
  initials: string;
  hue: number;
  kids: string;
  promoCode?: Family["promoCode"];
  since: string;
  status: string;
  stageLabel: string | null;
  isNew: boolean;
  live: string | null;
  test: boolean;
  needs: string[];
}

export interface BoardGroupView extends BoardGroup {
  count: number;
  tests: number;
  total: number;
  cards: BoardCard[];
}

export interface Board { columns: BoardGroupView[]; lanes: BoardGroupView[] }

const hueOf = (id: string) => [...id].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) >>> 0, 7) % 5;

function boardCard(f: Family, ctx: { needs: string[]; progress: ProgressSnapshot; now: string }): BoardCard {
  const group = GROUPS.find((g) => g.key === groupOf(f.stage))!;
  return {
    id: f.id, name: f.name, initials: initials(f.name), hue: hueOf(f.id), kids: kidsLine(f),
    promoCode: f.promoCode,
    since: timeInStage(f, ctx.now), status: statusLine(f, ctx.progress, ctx.now),
    stageLabel: group.stages[0] !== f.stage ? STAGE_SHORT[f.stage] : null,
    isNew: isNewFamily(f, Date.parse(ctx.now)), live: liveAt(f, ctx.progress), test: f.test,
    needs: ctx.needs,
  };
}

export function familyMatches(f: Family, q: string): boolean {
  const words = q.trim().toLowerCase();
  return !words || `${f.name} ${f.email} ${f.children.map((c) => c.name).join(" ")}`.toLowerCase().includes(words);
}

export function prepareBoard(families: readonly Family[], d: Pick<Dashboard, "needs" | "now">, max = BOARD_COLUMN_MAX) {
  const needs = max === 0 ? null : needsByFamily(d);
  const select = (g: BoardGroup) => {
    const mine = families.filter((f) => g.stages.includes(f.stage));
    const visible = needs === null ? [] : mine.map((f) => ({ f, needs: f.test ? [] : (needs.get(f.id) ?? []) }))
      .sort((a, b) => Number(b.needs.length > 0) - Number(a.needs.length > 0) || b.f.stageAt.localeCompare(a.f.stageAt))
      .slice(0, max);
    const tests = mine.filter((f) => f.test).length;
    return { ...g, count: mine.length - tests, tests, total: mine.length, visible };
  };
  const columns = BOARD_COLUMNS.map(select);
  const lanes = BOARD_LANES.map(select);
  const visible = [...columns, ...lanes].flatMap((g) => g.visible);
  const testIds = new Set(visible.flatMap(({ f }) => f.tests.map((t) => t.id)));
  function build(progress: ProgressSnapshot): Board {
    const view = ({ visible, ...group }: ReturnType<typeof select>): BoardGroupView => ({
      ...group, cards: visible.map(({ f, needs }) => boardCard(f, { needs, progress, now: d.now })),
    });
    return { columns: columns.map(view), lanes: lanes.map(view) };
  }
  return { testIds, build };
}

export function pickStageFilter(raw: unknown): { key: string; label: string; stages: readonly Stage[] } | null {
  if (typeof raw !== "string") return null;
  const g = GROUPS.find((x) => x.key === raw);
  if (g) return { key: g.key, label: g.label, stages: g.stages };
  const s = (Object.keys(STAGE_SHORT) as Stage[]).find((x) => x === raw);
  return s ? { key: s, label: STAGE_SHORT[s], stages: [s] } : null;
}

const KEEP = ["q", "view", "stage", "tests"] as const;

export function familiesHref(path: string, query: Record<string, string | string[] | undefined>, set: Partial<Record<(typeof KEEP)[number] | "page", string | null>>): string {
  const q = new URLSearchParams();
  for (const k of KEEP) {
    const v = query[k];
    if (typeof v === "string" && v) q.set(k, v);
  }
  for (const [k, v] of Object.entries(set)) {
    if (v) q.set(k, v);
    else q.delete(k);
  }
  const s = q.toString();
  return s ? `${path}?${s}` : path;
}
