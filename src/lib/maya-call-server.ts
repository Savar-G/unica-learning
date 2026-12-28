import "server-only";
import { scopeSummary } from "@/lib/maya-scope-review";
import type { AdminSession } from "@/lib/admin-store";
import { givenQuestions, type Question, type Route, type Stage3Route, type StoredTest } from "@/lib/assessment";
import { assessmentQuestionReader } from "@/lib/assessment-questions";
import { mayaCalls, recordView, FAKE_MODEL_ID, type CallStatus, type CallView, type FlagLevel, type MayaCalls } from "@/lib/maya-call";
import { alertState } from "@/lib/maya-call-alert-store";
import { callModel, callSeams } from "@/lib/maya-call-seams";
import { fromCallRow, readInkLog } from "@/lib/maya-call-store";
import type { Outcome } from "@/lib/maya";
import type { FreshCall, LiveCallTrace } from "@/lib/maya-live-report";
import { livekitProject } from "@/lib/maya-voice";
import { lookupStoredQuestion, SUPPORTED_ASSESSMENT_TEMPLATES, templateSkillName } from "@/lib/question-package-assessment";
import { valueText } from "@/lib/question-package";
import type { Database } from "@/lib/database";
import { adminClient } from "@/lib/supabase-auth";
import { ruleMayaModel } from "@/lib/maya-model-fake";
import { notIn } from "@/lib/admin-test-families";
import type { CallStatRow } from "@/lib/admin-pages";

export { callModel, callReviewer } from "@/lib/maya-call-seams";

export function nextCallModel(): { id: string; fake: boolean } {
  const model = callModel(null)!;
  return { id: model.id, fake: model.id === FAKE_MODEL_ID };
}

export const voiceReady = () => livekitProject(process.env) !== null;

export function serverMayaCalls(origin?: string, scripted = false): MayaCalls | null {
  const db = adminClient();
  if (!db) return null;
  const seams = callSeams(db, { origin });
  return mayaCalls(scripted ? { ...seams, model: id => id === null || id === FAKE_MODEL_ID ? ruleMayaModel() : null, reviewer: () => null } : seams);
}

export async function voiceCallFacts(id: string) {
  const db = adminClient();
  if (!db || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  const { data, error } = await db.from("maya_calls").select("id, parent_id, child_id, kind, mode, status").eq("id", id.toLowerCase()).maybeSingle();
  if (error) throw new Error(`voice call load: ${error.message}`);
  return data && { id: data.id, parentId: data.parent_id, childId: data.child_id, kind: data.kind, mode: data.mode, status: data.status };
}

export async function testQuestion(assessmentId: string, questionId: string) {
  const db = adminClient();
  if (!db) return null;
  const { data, error } = await db.from("assessments").select("id, parent_id, child_id, children(first_name, grade)").eq("id", assessmentId).maybeSingle();
  if (error) throw new Error(`test question load: ${error.message}`);
  if (!data) return null;
  const found = await assessmentQuestionReader(db).question({ source: "assessment", assessmentId: data.id, questionId });
  if (found.status !== "found") return null;
  return { parentId: data.parent_id, childId: data.child_id, childName: data.children?.first_name ?? null, grade: data.children?.grade, package: found.package };
}

export async function childFirstName(childId: string): Promise<string | null> {
  const db = adminClient();
  if (!db) return null;
  const { data } = await db.from("children").select("first_name").eq("id", childId).maybeSingle();
  return data?.first_name ?? null;
}

export interface DemoQuestion {
  assessmentId: string;
  questionId: string;
  number: number;
  text: string;
  answer: string;
  templateId: string;
  skill: string | null;
}

export interface DemoChild {
  childId: string;
  parentId: string;
  firstName: string;
  tests: { assessmentId: string; startedAt: string; status: string; questions: DemoQuestion[] }[];
}

const must = <T,>(r: { data: unknown; error: { message: string } | null }, what: string): T => {
  if (r.error) throw new Error(`[admin] ${what}: ${r.error.message}`);
  return r.data as T;
};

export async function demoChildren(a: AdminSession): Promise<DemoChild[]> {
  const marked = must<{ parent_id: string }[]>(await a.db.from("test_accounts").select("parent_id"), "test accounts").map((m) => m.parent_id);
  if (marked.length === 0) return [];
  const [children, tests] = await Promise.all([
    a.db.rpc("admin_children").select("id, parent_id, first_name").in("parent_id", marked).then((r) => must<{ id: string; parent_id: string; first_name: string }[]>(r, "children")),
    a.db.rpc("admin_assessments").select("id, child_id, parent_id, started_at, status, route, stage3_route, test").in("parent_id", marked).order("started_at", { ascending: false })
      .then((r) => must<{ id: string; child_id: string; started_at: string; status: string; route: Route | null; stage3_route: Stage3Route | null; test: StoredTest }[]>(r, "tests")),
  ]);
  const supported = new Set(SUPPORTED_ASSESSMENT_TEMPLATES);
  return children
    .map((c) => ({
      childId: c.id,
      parentId: c.parent_id,
      firstName: c.first_name,
      tests: tests
        .filter((t) => t.child_id === c.id)
        .map((t) => {
          const given: Question[] = givenQuestions(t.test, t.route, t.stage3_route);
          const questions = given.flatMap((q, i): DemoQuestion[] => {
            if (!supported.has(q.templateId)) return [];
            const found = lookupStoredQuestion({ source: "assessment", assessmentId: t.id, questionId: q.id }, { test: t.test, route: t.route, stage3Route: t.stage3_route });
            return found.status === "found"
              ? [{ assessmentId: t.id, questionId: q.id, number: i + 1, text: found.package.text, answer: found.package.answer ? valueText(found.package.answer.value) : "", templateId: q.templateId, skill: templateSkillName(q.templateId) }]
              : [];
          });
          return { assessmentId: t.id, startedAt: t.started_at, status: t.status, questions };
        })
        .filter((t) => t.questions.length > 0),
    }))
    .filter((c) => c.tests.length > 0);
}

export interface CallListRow {
  id: string;
  parentId?: string;
  kind?: CallView["kind"];
  createdAt: string;
  childId: string;
  childName: string | null;
  questionText: string | null;
  status: CallStatus;
  model: { id: string; fake: boolean };
  outcome: Outcome["reason"] | null;
  assistance: Outcome["assistance"] | null;
  seconds: number | null;
  learningEvent: boolean;
  mode: "text" | "voice";
  connectedSeconds: number | null;
  mishearing: { confirmations: number; corrections: number } | null;
  flag: FlagLevel | null;
  safetySeverity: Outcome["safetySeverity"];
  safetyFlag: boolean;
}

export interface CallListPage {
  calls: CallListRow[];
  older: string | null;
  newer: string | null;
}

type CallCursor = { group: number; at: string; id: string; direction: "older" | "newer" };
const callCursor = (value?: string): CallCursor | null => {
  if (!value || value.length > 500) return null;
  try {
    const c = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    return Number.isInteger(c.group) && c.group >= 0 && c.group < 4 &&
      typeof c.at === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(c.at) && Number.isFinite(Date.parse(c.at)) &&
      new Date(c.at.slice(0, 10)).toISOString().slice(0, 10) === c.at.slice(0, 10) &&
      typeof c.id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(c.id) &&
      (c.direction === "older" || c.direction === "newer") ? c : null;
  } catch { return null; }
};

export async function listCalls(a: AdminSession, limit = 50, token?: string, hide: readonly string[] = [], child?: string): Promise<CallListPage> {
  if (child && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(child)) throw new Error("Invalid child filter");
  const out = notIn(hide);
  const cursor = callCursor(token);
  const backwards = cursor?.direction === "newer";
  const filters = [
    "flag.eq.safety_immediate,and(flag.is.null,safety_severity.eq.immediate)",
    "flag.eq.safety_concern,and(flag.is.null,safety_severity.eq.concern),and(flag.is.null,safety_severity.is.null,safety_flag.eq.true)",
    "flag.eq.unsafe_request",
    "and(flag.is.null,safety_severity.is.null,safety_flag.eq.false)",
  ];
  const groups = await Promise.all(filters.map(async (filter, group) => {
    if (cursor && (backwards ? group > cursor.group : group < cursor.group)) return [];
    if (cursor && group === cursor.group) {
      const comparison = backwards ? "gt" : "lt";
      filter = `and(or(${filter}),or(created_at.${comparison}.${cursor.at},and(created_at.eq.${cursor.at},id.${comparison}.${cursor.id})))`;
    }
    const read = a.db.from("maya_calls").select("id, kind, created_at, parent_id, child_id, question_text, status, model, outcome_reason, assistance, call_seconds, learning_event_id, mode, connected_seconds, mishearing_confirmations, mishearing_corrections, flag, safety_severity, safety_flag")
      .or(filter);
    if (child) read.eq("child_id", child);
    const rows = must<Database["public"]["Tables"]["maya_calls"]["Row"][]>(
      await (out ? read.not("parent_id", "in", out) : read).order("created_at", { ascending: backwards }).order("id", { ascending: backwards }).limit(limit + 1),
      "maya calls",
    );
    return rows.map((row) => ({ row, group }));
  }));
  const preferred = new Map<string, (typeof groups)[number][number]>();
  for (const item of groups.flat()) if (!preferred.has(item.row.id)) preferred.set(item.row.id, item);
  const found = (backwards ? groups.toReversed() : groups).flat().filter((item) => preferred.get(item.row.id) === item);
  const more = found.length > limit;
  const picked = found.slice(0, limit);
  if (backwards) picked.reverse();
  const link = (item: (typeof picked)[number], direction: CallCursor["direction"]) => Buffer.from(JSON.stringify({ group: item.group, at: item.row.created_at, id: item.row.id, direction })).toString("base64url");
  const older = picked.length ? (backwards || more ? link(picked.at(-1)!, "older") : null) : backwards ? "start" : null;
  const newer = picked.length ? (backwards ? more : cursor !== null) ? link(picked[0], "newer") : null : cursor && !backwards ? "start" : null;
  const rows = picked.map((item) => item.row);
  const ids = [...new Set(rows.map((r) => r.child_id))];
  const names = ids.length ? must<{ id: string; first_name: string }[]>(await a.db.rpc("admin_children").select("id, first_name").in("id", ids), "children") : [];
  const calls = rows.map((r) => ({
    id: r.id,
    parentId: r.parent_id,
    kind: r.kind,
    createdAt: r.created_at,
    childId: r.child_id,
    childName: names.find((n) => n.id === r.child_id)?.first_name ?? null,
    questionText: r.question_text,
    status: r.status,
    model: { id: r.model, fake: r.model === FAKE_MODEL_ID },
    outcome: r.outcome_reason,
    assistance: r.assistance,
    seconds: r.call_seconds,
    learningEvent: r.learning_event_id !== null,
    mode: r.mode,
    connectedSeconds: r.connected_seconds,
    mishearing: r.mishearing_confirmations === null ? null : { confirmations: r.mishearing_confirmations, corrections: r.mishearing_corrections ?? 0 },
    flag: r.flag,
    safetySeverity: r.safety_severity,
    safetyFlag: r.safety_flag,
  }));
  return { calls, older, newer };
}

export const CALL_STATS_MAX = 5000;

export async function callStats(a: AdminSession, from: Date, leaveOut: readonly string[]): Promise<{ rows: CallStatRow[]; capped: boolean }> {
  const out = notIn(leaveOut);
  const read = a.db.from("maya_calls").select("created_at, parent_id, call_seconds, flag, safety_severity, safety_flag").gte("created_at", from.toISOString());
  const rows = must<CallStatRow[]>(await (out ? read.not("parent_id", "in", out) : read).order("created_at", { ascending: false }).limit(CALL_STATS_MAX + 1), "maya call stats");
  return { rows: rows.slice(0, CALL_STATS_MAX), capped: rows.length > CALL_STATS_MAX };
}

export const LIVE_STATS_MAX = 300;

export type LiveStatRow = FreshCall & { id: string };

export async function liveStats(a: AdminSession, from: Date, leaveOut: readonly string[]): Promise<{ rows: LiveStatRow[]; capped: boolean }> {
  const out = notIn(leaveOut);
  const read = a.db.from("maya_calls").select("id, child_id, started_at, ended_at, child_turns, maya_turns, live:trace->live, outcome:trace->outcome, question_hash:trace->question->>hash").eq("mode", "voice").eq("status", "ended").not("trace->live", "is", null).gte("created_at", from.toISOString());
  const rows = must<{ id: string; child_id: string; started_at: string | null; ended_at: string | null; child_turns: number | null; maya_turns: number | null; live: LiveCallTrace["live"]; outcome: LiveCallTrace["outcome"]; question_hash: string | null }[]>(
    await (out ? read.not("parent_id", "in", out) : read).order("created_at", { ascending: false }).limit(LIVE_STATS_MAX + 1), "maya live stats");
  return {
    capped: rows.length > LIVE_STATS_MAX,
    rows: rows.slice(0, LIVE_STATS_MAX).map((r) => ({ id: r.id, childId: r.child_id, questionHash: r.question_hash, live: r.live, outcome: r.outcome, startedAt: r.started_at, endedAt: r.ended_at, lines: { childTurns: r.child_turns ?? 0, mayaTurns: r.maya_turns ?? 0 } })),
  };
}

export async function readCall(a: AdminSession, id: string): Promise<{ view: CallView; childName: string | null } | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  const row = must<Database["public"]["Tables"]["maya_calls"]["Row"] | null>(await a.db.from("maya_calls").select("*").eq("id", id.toLowerCase()).maybeSingle(), "maya call");
  if (!row) return null;
  const alerts = row.flag
    ? must<Database["public"]["Tables"]["maya_call_alerts"]["Row"][]>(await a.db.from("maya_call_alerts").select("*").eq("call_id", row.id).order("created_at"), "maya call alerts").map(alertState)
    : [];
  const ink = row.mode === "text" && row.kind === "chat" ? await readInkLog(a.db, row.id) : [];
  const view = recordView(fromCallRow(row), alerts, ink);
  if (!view) return null;
  const child = must<{ first_name: string } | null>(await a.db.rpc("admin_children").select("first_name").eq("id", row.child_id).maybeSingle(), "child");
  return { view, childName: child?.first_name ?? null };
}

async function refusalPage(a: AdminSession, childId: string, traced: boolean, after: string | null) {
  const withTrace = a.db.from("maya_calls").select("id, refusals:trace->scopeRefusals").eq("child_id", childId).not("trace", "is", null);
  const noTrace = a.db.from("maya_calls").select("id, refusals:live->text->session->scopeRefusals").eq("child_id", childId).is("trace", null);
  const { data, error } = traced
    ? await (after ? withTrace.gt("id", after) : withTrace).order("id").limit(200)
    : await (after ? noTrace.gt("id", after) : noTrace).order("id").limit(200);
  if (error) throw new Error(`[admin] scope counts: ${error.message}`);
  return data;
}

export async function childScopeSummary(a: AdminSession, childId: string) {
  const byId = new Map<string, NonNullable<Awaited<ReturnType<typeof refusalPage>>>[number]>();
  for (const traced of [false, true]) {
    for (let cursor: string | null = null; ;) {
      const rows = await refusalPage(a, childId, traced, cursor);
      if (!rows.length) break;
      for (const row of rows) byId.set(row.id, row);
      cursor = rows[rows.length - 1].id;
    }
  }
  return scopeSummary([...byId.values()].sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0)));
}
