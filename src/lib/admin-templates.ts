import { MISCONCEPTIONS, type Grade, type Level, type MisconceptionId, type Province, type Strand, type Template } from "@/lib/assessment";
import { ADMIN_PATH, GRADES, PROVINCES } from "@/lib/admin-view";

export const ADMIN_TEMPLATES_PATH = `${ADMIN_PATH}/templates`;
export const adminTemplatePath = (id: string) => `${ADMIN_TEMPLATES_PATH}/${encodeURIComponent(id)}`;
export const skillMapStandardPath = (code: string) => `${ADMIN_PATH}/skill-map#${standardAnchor(code)}`;
export const standardAnchor = (code: string) => `standard-${code}`;

export interface AnswerFact {
  templateId: string;
  correct: boolean | null;
  timeMs: number | null;
  response: string | null;
  misconception: string | null;
  grade: number;
  province: Province;
  testFamily: boolean;
}

export interface TemplateFilters {
  withTests: boolean;
  grade: Grade | null;
  province: Province | null;
}

export const TEMPLATE_REVIEW_MIN_ANSWERS = 30;

export function templateReview(answered: number, filters: TemplateFilters) {
  if (filters.withTests) return "exclude-tests";
  if (filters.grade === null) return "select-grade";
  return answered >= TEMPLATE_REVIEW_MIN_ANSWERS ? "ready" : "waiting";
}

export interface WrongCount {
  response: string;
  misconception: string | null;
  count: number;
}

export interface TemplateStat {
  template_id: string;
  shown: number;
  answered: number;
  correct: number;
  median_ms: number | null;
  wrong: WrongCount[];
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function templateStats(answers: readonly AnswerFact[], f: TemplateFilters): TemplateStat[] {
  const byTemplate = new Map<string, AnswerFact[]>();
  for (const a of answers) {
    if (!f.withTests && a.testFamily) continue;
    if (f.grade !== null && a.grade !== f.grade) continue;
    if (f.province !== null && a.province !== f.province) continue;
    const rows = byTemplate.get(a.templateId);
    if (rows) rows.push(a);
    else byTemplate.set(a.templateId, [a]);
  }
  return [...byTemplate].map(([id, rows]) => {
    const wrong = new Map<string, WrongCount>();
    for (const r of rows) {
      if (r.correct !== false) continue;
      const key = JSON.stringify([r.response, r.misconception]);
      const w = wrong.get(key) ?? { response: r.response ?? "", misconception: r.misconception, count: 0 };
      w.count++;
      wrong.set(key, w);
    }
    return {
      template_id: id,
      shown: rows.length,
      answered: rows.filter((r) => r.correct !== null).length,
      correct: rows.filter((r) => r.correct).length,
      median_ms: median(rows.flatMap((r) => r.correct !== null && r.timeMs !== null ? [r.timeMs] : [])),
      wrong: [...wrong.values()],
    };
  });
}

export const WRONG_SHOWN = 5;

const STRAND_ORDER: readonly Strand[] = ["N", "O", "F", "A", "MG", "DP"];

export interface WrongLine extends WrongCount {
  meaning: string | null;
}

export interface TemplateLine {
  id: string;
  strand: Strand | null;
  standard: string | null;
  level: Level | null;
  shown: number;
  answered: number;
  percentCorrect: number | null;
  medianMs: number | null;
  wrong: WrongLine[];
  moreWrong: { answers: number; times: number };
  href: string;
  standardHref: string | null;
}

export interface TemplateTable {
  grades: { level: Level; lines: TemplateLine[] }[];
  retired: TemplateLine[];
  answers: number;
}

const byText = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

function line(id: string, t: Template | undefined, s: TemplateStat | undefined): TemplateLine {
  const wrong = [...(s?.wrong ?? [])].sort((a, b) => b.count - a.count || byText(a.response, b.response));
  const rest = wrong.slice(WRONG_SHOWN);
  return {
    id,
    strand: t?.strand ?? null,
    standard: t?.standard ?? null,
    level: t?.grades.BC ?? null,
    shown: s?.shown ?? 0,
    answered: s?.answered ?? 0,
    percentCorrect: s && s.answered > 0 ? Math.round((100 * s.correct) / s.answered) : null,
    medianMs: s?.median_ms ?? null,
    wrong: wrong.slice(0, WRONG_SHOWN).map((w) => ({
      ...w,
      meaning: w.misconception ? (MISCONCEPTIONS[w.misconception as MisconceptionId]?.description ?? null) : null,
    })),
    moreWrong: { answers: rest.length, times: rest.reduce((n, w) => n + w.count, 0) },
    href: adminTemplatePath(id),
    standardHref: t ? skillMapStandardPath(t.standard) : null,
  };
}

export function templateTable(stats: readonly TemplateStat[], bank: readonly Template[]): TemplateTable {
  const counted = new Map(stats.map((s) => [s.template_id, s]));
  const templates = [...new Map(bank.map((t) => [t.id, t])).values()];
  const order = (a: Template, b: Template) =>
    STRAND_ORDER.indexOf(a.strand) - STRAND_ORDER.indexOf(b.strand) || byText(a.standard, b.standard) || byText(a.id, b.id);
  const levels = [...new Set(templates.map((t) => t.grades.BC))].sort((a, b) => a - b);
  const known = new Set(templates.map((t) => t.id));
  return {
    grades: levels.map((level) => ({
      level,
      lines: templates.filter((t) => t.grades.BC === level).sort(order).map((t) => line(t.id, t, counted.get(t.id))),
    })),
    retired: stats.filter((s) => !known.has(s.template_id)).sort((a, b) => byText(a.template_id, b.template_id)).map((s) => line(s.template_id, undefined, s)),
    answers: stats.reduce((n, s) => n + s.answered, 0),
  };
}

type Query = Record<string, string | string[] | undefined>;

export function parseTemplateFilters(query: Query): TemplateFilters {
  const one = (k: string) => (typeof query[k] === "string" ? query[k] : null);
  return {
    withTests: one("tests") === "1",
    grade: GRADES.find((g) => String(g) === one("grade")) ?? null,
    province: PROVINCES.find((p) => p === one("province")) ?? null,
  };
}
