import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FamilyZone } from "@/lib/family-time";
import type { Database } from "@/lib/database";
import { isPlainObject } from "@/lib/input-validation";
import { ASSISTANCE, mayaPackageCheck } from "@/lib/maya/session";
import { MAYA_NOTICE_VERSION } from "@/lib/maya-notice";
import { insightFor, memoryFor, memoryTarget, summarize, type Evidence, type MemorySource } from "@/lib/maya-memory";
import { isPreference, MEMORY_VERSION, type MemoryPanel } from "@/lib/maya-memory-settings";
import { intents, moves, requests, MAX_OBSERVATIONS, type Observation } from "@/lib/maya-observation";
import { teachingPackage } from "@/lib/maya-teaching";
import { packageHash } from "@/lib/maya-trace";
import { storedContent } from "@/lib/workbook-content";
import { storedTeaching } from "./workbook-print-contract";
import { measureLearning, reviewCandidates, type SkillOutcomes } from "./maya-outcomes";
import type { CallSeams } from "@/lib/maya-call";

type DB = SupabaseClient<Database>;
type Snapshot = { enabled: false; notice: boolean; revision: number } | ({ enabled: true } & MemorySource);

function has<T extends string>(values: readonly T[], x: unknown): x is T {
  return typeof x === "string" && values.some(v => v === x);
}

function observation(t: unknown, steps: string[]): Observation[] {
  if (!isPlainObject(t) || typeof t.turn !== "number" || !Number.isSafeInteger(t.turn) || t.turn < 1 ||
    !has(steps, t.step) || !(t.intent === null || has(intents, t.intent)) ||
    !(t.move === null || has(moves, t.move)) || !(t.request === null || has(requests, t.request)) ||
    !has(ASSISTANCE, t.help) || typeof t.borrow !== "boolean" ||
    !has(["progress", "more", "unknown", "revealed"] as const, t.result) || !has(["right", "wrong", "unknown"] as const, t.check)) return [];
  return [{ turn: t.turn, step: t.step, intent: t.intent, request: t.request, borrow: t.borrow, check: t.check, help: t.help, result: t.result, move: t.move }];
}

function evidence(r: unknown): Evidence[] {
  if (!isPlainObject(r) || typeof r.id !== "string" || typeof r.workbook !== "string" ||
      typeof r.page !== "number" || typeof r.question !== "number" || typeof r.schema_version !== "number" ||
      typeof r.at !== "string" || !Number.isFinite(Date.parse(r.at)) ||
      !has(["scan", "voice", "chat"] as const, r.channel) ||
      !has(["independent", "assisted", "revealed", "wrong", "unknown"] as const, r.result)) return [];
  try {
    const ref = { source: "workbook" as const, workbookId: r.workbook, page: r.page, question: r.question };
    const stored = storedContent({ package: r.package, schemaVersion: r.schema_version }, ref);
    if (stored.status !== "found") return [];
    const check = mayaPackageCheck(teachingPackage(stored.package));
    if (!check.ok || (r.channel !== "scan" && r.package_hash !== packageHash(check.package))) return [];
    const teaching = storedTeaching(r.teaching);
    const step = teaching?.itemStep;
    const sheet = isPlainObject(r.teaching) && typeof r.teaching.sheet === "string" && typeof r.teaching.snapshot === "string" &&
      check.package.id.startsWith("v2:") ? { sheet: r.teaching.sheet, snapshot: r.teaching.snapshot } : undefined;
    const review = teaching?.eligibility.mastery && step && step.unit === check.package.skill.standard &&
      check.package.skill.skills.includes(step.skill) && typeof teaching.curriculum.key === "string" &&
      typeof teaching.curriculum.version === "string" ? { unit: step.unit, skill: step.skill, step: step.step,
        curriculum: { key: teaching.curriculum.key, version: teaching.curriculum.version } } : sheet;
    const steps = ["result", ...check.package.steps.map(s => s.id)];
    const turns = Array.isArray(r.turns) ? r.turns.slice(-MAX_OBSERVATIONS).flatMap(t => observation(t, steps)) : [];
    return [{ id: r.id, item: [r.workbook, r.page, r.question].join("/"), at: Date.parse(r.at),
      ...(review && { review }), ...(typeof r.sequence === "number" && Number.isSafeInteger(r.sequence) && { sequence: r.sequence }),
      pkg: check.package, ...(has(steps, r.stuck_step) ? { hintStep: r.stuck_step } : {}), channel: r.channel, result: r.result, turns }];
  } catch {
    return [];
  }
}

export function snapshot(raw: unknown): Snapshot | null {
  if (!isPlainObject(raw) || typeof raw.revision !== "number" || !Number.isSafeInteger(raw.revision) || raw.revision < 0) return null;
  if (raw.enabled === false && typeof raw.notice === "boolean") return { enabled: false, notice: raw.notice, revision: raw.revision };
  if (raw.enabled !== true || !isPreference(raw.preference) || raw.revision === 0) return null;
  return {
    enabled: true, revision: raw.revision, preference: raw.preference,
    styles: Array.isArray(raw.styles) ? raw.styles.filter((v): v is string => v === "pictures" || v === "worked") : [],
    assessment: Array.isArray(raw.assessment) ? raw.assessment.flatMap(a =>
      isPlainObject(a) && typeof a.code === "string" && typeof a.total === "number" && typeof a.correct === "number" &&
      a.correct >= 0 && a.correct <= a.total ? [{ code: a.code, correct: a.correct, total: a.total }] : []) : [],
    evidence: Array.isArray(raw.evidence) ? raw.evidence.slice(0, 80).flatMap(evidence) : [],
  };
}

async function read(db: DB, parent: string, child: string, signal: AbortSignal, focus?: ReturnType<typeof memoryTarget>) {
  const { data, error } = await db.rpc("read_maya_memory", {
    p_parent: parent, p_child: child, p_notice: MAYA_NOTICE_VERSION, p_version: MEMORY_VERSION, p_focus: focus ?? null,
  }).abortSignal(signal);
  return error || signal.aborted ? null : snapshot(data);
}

export function teachingReader(db: DB, voice: boolean): NonNullable<CallSeams["teaching"]> {
  return async (parent, child, pkg, channel, signal) => {
    if (channel === "voice" && !voice) return;
    const source = await read(db, parent, child, signal, memoryTarget(pkg, channel));
    if (!source) throw new Error("Memory read unavailable");
    return source.enabled && !signal.aborted ? memoryFor(source, pkg, channel, Date.now()) : undefined;
  };
}

export async function parentMemory(db: DB | null, parent: string, child: string, zone: FamilyZone): Promise<MemoryPanel | null> {
  if (!db) return null;
  try {
    const source = await read(db, parent, child, AbortSignal.timeout(3000));
    if (!source) return null;
    if (!source.enabled) return { ...source, preference: "auto", insights: [] };
    const insights = summarize(source, Date.now()).filter(s => s.active || s.strongPlace || s.independent.length || s.recurring).slice(0, 5).map(s => insightFor(s, zone));
    return { enabled: true, notice: true, revision: source.revision, preference: source.preference, insights };
  } catch {
    return null;
  }
}

export type TeachingReport = { status: "off" | "unavailable" } |
  { status: "ready"; groups: SkillOutcomes[]; skipped: number; asOf: number };

export async function dueMayaReviews(db: DB, parent: string, child: string) {
  const report = await teachingReport(db, parent, child);
  return report.status === "ready" ? reviewCandidates(report.groups, report.asOf) : [];
}

export async function teachingReport(db: DB | null, parent: string, child: string): Promise<TeachingReport> {
  const unavailable = { status: "unavailable" } as const;
  if (!db) return unavailable;
  const signal = AbortSignal.timeout(10_000);
  const rows: Evidence[] = [];
  let revision: number | undefined;
  let cursor: { before: string; id: string; asOf: string } | undefined;
  let skipped = 0;
  try {
    while (!signal.aborted) {
      const { data, error } = await db.rpc("read_maya_memory", {
        p_parent: parent, p_child: child, p_notice: MAYA_NOTICE_VERSION, p_version: MEMORY_VERSION,
        p_focus: { mode: "outcomes", ...cursor },
      }).abortSignal(signal);
      if (error || !isPlainObject(data) || signal.aborted) return unavailable;
      if (data.enabled === false) return { status: "off" };
      if (data.enabled !== true || typeof data.revision !== "number" || !Number.isSafeInteger(data.revision) ||
        data.revision < 1 || (revision !== undefined && revision !== data.revision) ||
        typeof data.asOf !== "string" || !Number.isFinite(Date.parse(data.asOf)) ||
        (cursor && data.asOf !== cursor.asOf)) return unavailable;
      revision = data.revision;
      const page = data.evidence === null ? [] : data.evidence;
      if (!Array.isArray(page) || page.length > 256) return unavailable;
      const accepted = page.flatMap(evidence);
      skipped += page.length - accepted.length;
      rows.push(...accepted);
      if (page.length < 256) {
        const asOf = Date.parse(data.asOf);
        return { status: "ready", groups: measureLearning(rows, asOf), skipped, asOf };
      }
      const last: unknown = page.at(-1);
      if (!isPlainObject(last) || typeof last.at !== "string" || typeof last.id !== "string" ||
        !Number.isFinite(Date.parse(last.at)) || (cursor && last.id === cursor.id)) return unavailable;
      cursor = { asOf: data.asOf, before: last.at, id: last.id };
    }
  } catch {
    return unavailable;
  }
  return unavailable;
}
