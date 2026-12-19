import { localDay, PACIFIC_ZONE } from "@/lib/family-time";
import type { LearnerProfile, Question, Route } from "@/lib/assessment";
import { ADMIN_PATH } from "@/lib/admin-view";
import type { TableName, Tables } from "@/lib/database";

export const ADMIN_EXPORT_PATH = `${ADMIN_PATH}/export`;
export const EXPORT_ROUTE = "/api/admin/export";

export type ExportRow = Record<string, unknown>;

export type PagedTable = "assessments" | "children";
export type TestTable = "answers" | "question_shows" | "assessment_facts" | "fact_answers" | "learner_profiles";

export interface ExportReader {
  testFamilies(): Promise<readonly string[]>;
  page(table: PagedTable, columns: readonly string[], after: string | null, limit: number): Promise<ExportRow[]>;
  ofTests(table: TestTable, columns: readonly string[], order: readonly string[], testIds: readonly string[]): Promise<ExportRow[]>;
}

export const EXPORT_FORMATS = ["csv", "json"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];
export type DatasetId = "tests" | "questions" | "answers" | "question_shows" | "facts" | "fact_answers" | "profiles" | "questionnaire";

export interface ExportRequest {
  dataset: DatasetId;
  format: ExportFormat;
  withTests: boolean;
}

type Read =
  | { from: "tests"; select?: readonly string[]; rows?: (test: ExportRow) => ExportRow[] }
  | { from: "test rows"; table: TestTable; order: readonly string[] }
  | { from: "table"; table: PagedTable };

interface Dataset {
  id: DatasetId;
  label: string;
  row: string;
  columns: readonly string[];
  read: Read;
  csvParts?: { column: string; parts: readonly string[] };
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const ROUTES: readonly Route[] = ["up", "stay", "down"];

function drawnQuestions(test: ExportRow): ExportRow[] {
  const stored = isObject(test.test) ? test.test : {};
  const list = (v: unknown) => (Array.isArray(v) ? (v as Question[]) : []);
  const stage1 = list(stored.stage1);
  const stage2 = isObject(stored.stage2) ? stored.stage2 : {};
  const taken = ROUTES.find((r) => r === test.route);
  const stage3 = isObject(stored.stage3) ? stored.stage3 : {};
  const onRoute = stage1.length + list(taken && stage2[taken]).length;
  const row = (q: Question, stage: number | null, route: Route | null, index: number, position: number | null): ExportRow => ({
    assessment_id: test.id, stage, route, index, position,
    question_id: q.id, template_id: q.templateId, level: q.level, strand: q.strand, format: q.format, question: q,
  });
  if (isObject(stored.adaptive)) {
    const blocks = Array.isArray(stored.adaptive.blocks) ? stored.adaptive.blocks : [];
    const selected = new Map<string, { stage: number; index: number; position: number }>();
    let first = 0;
    blocks.forEach((block, stage) => {
      const questions = list(isObject(block) ? block.questions : null);
      questions.forEach((q, index) => selected.set(q.id, { stage: stage + 1, index, position: first + index }));
      first += questions.length;
    });
    return list(stored.adaptive.pool).map((q, index) => {
      const place = selected.get(q.id);
      return row(q, place?.stage ?? null, null, place?.index ?? index, place?.position ?? null);
    });
  }
  return [
    ...stage1.map((q, i) => row(q, 1, null, i, i)),
    ...ROUTES.flatMap((r) => list(stage2[r]).map((q, i) => row(q, 2, r, i, taken === r ? stage1.length + i : null))),
    ...(["up", "down"] as const).flatMap((r) => list(stage3[r]).map((q, i) => row(q, 3, r, i, test.stage3_route === r ? onRoute + i : null))),
  ];
}

const PROFILE_PARTS = [
  "schemaVersion", "test", "level", "strands", "standards", "strengths", "struggles", "facts", "behaviour",
  "preferences", "parent", "unknowns", "ai",
] as const satisfies readonly (keyof LearnerProfile)[];

const stored = <T extends TableName>(columns: readonly (keyof Tables<T> & string)[]) => columns;

const DATASETS: readonly Dataset[] = [
  {
    id: "tests",
    label: "Tests",
    row: "a test: the child, the school grade and curriculum, the status and times, the route, the placement, the help answer, the device and the break.",
    columns: stored<"assessments">([
      "id", "created_at", "parent_id", "child_id", "grade", "province", "status", "seed", "started_at", "last_answer_at",
      "completed_at", "resume_until", "route", "stage3_route", "help", "placement",
      "device", "break_started_at", "break_ended_at", "break_skipped", "break_ms",
    ]),
    read: { from: "tests" },
  },
  {
    id: "questions",
    label: "Questions as drawn",
    row: "a question drawn for a test, with its template, values, choices in their order, figure and answer. Position matches the answers; empty for a route the test did not take.",
    columns: ["assessment_id", "stage", "route", "index", "position", "question_id", "template_id", "level", "strand", "format", "question"],
    read: { from: "tests", select: stored<"assessments">(["route", "stage3_route", "test"]), rows: drawnQuestions },
  },
  {
    id: "answers",
    label: "Answers",
    row: "an answer: right or wrong, the misconception, the times, the answer changes, read-aloud, time away, the typed working, and the paths of the drawing and the strokes.",
    columns: stored<"answers">([
      "id", "created_at", "assessment_id", "position", "question_id", "template_id", "values", "response", "correct",
      "misconception", "time_ms",
      "shown_at", "answered_at", "answer_changes", "read_aloud_count", "read_aloud_at_ms", "away_count", "away_ms",
      "work_required", "work_path", "work_text", "strokes_path",
    ]),
    read: { from: "test rows", table: "answers", order: stored<"answers">(["position"]) },
  },
  {
    id: "question_shows",
    label: "Serve times",
    row: "a place in a test the server served, with when it first served it.",
    columns: stored<"question_shows">(["assessment_id", "position", "question_id", "shown_at", "created_at"]),
    read: { from: "test rows", table: "question_shows", order: stored<"question_shows">(["position"]) },
  },
  {
    id: "facts",
    label: "Quick facts",
    row: "a test's quick facts section: when it started and the facts drawn.",
    columns: stored<"assessment_facts">(["assessment_id", "created_at", "started_at", "test"]),
    read: { from: "test rows", table: "assessment_facts", order: [] },
  },
  {
    id: "fact_answers",
    label: "Quick fact answers",
    row: "a fact answered: the answer, right or wrong, and the time on it by the server and by the browser.",
    columns: stored<"fact_answers">(["id", "created_at", "assessment_id", "position", "fact_id", "response", "correct", "at_ms", "server_ms", "browser_ms"]),
    read: { from: "test rows", table: "fact_answers", order: stored<"fact_answers">(["position"]) },
  },
  {
    id: "profiles",
    label: "Learner profiles",
    row: "a finished test's learner profile, as versioned JSON. The CSV has one column per part of the profile.",
    columns: stored<"learner_profiles">(["id", "created_at", "built_at", "assessment_id", "parent_id", "child_id", "schema_version", "profile"]),
    read: { from: "test rows", table: "learner_profiles", order: [] },
    csvParts: { column: "profile", parts: PROFILE_PARTS },
  },
  {
    id: "questionnaire",
    label: "Questionnaire answers",
    row: "a child (id is the child's id): the school grade and curriculum, and the parent's answers on the learning card. Empty is no answer.",
    columns: stored<"children">([
      "id", "created_at", "parent_id", "grade", "province", "learning_styles", "interests", "learning_note", "math_feeling",
      "learning_goal", "weekly_time", "learning_updated_at",
    ]),
    read: { from: "table", table: "children" },
  },
];

export const EXPORT_DATASETS: readonly Pick<Dataset, "id" | "label" | "row">[] = DATASETS.map(({ id, label, row }) => ({ id, label, row }));

const dataset = (id: DatasetId) => DATASETS.find((d) => d.id === id)!;

export function parseExportRequest(query: URLSearchParams): ExportRequest | null {
  const d = DATASETS.find((x) => x.id === query.get("dataset"));
  const format = EXPORT_FORMATS.find((f) => f === query.get("format"));
  return d && format ? { dataset: d.id, format, withTests: query.get("tests") === "1" } : null;
}

export function exportHref({ dataset: id, format, withTests }: ExportRequest, demo = false): string {
  const q = new URLSearchParams({ dataset: id, format });
  if (withTests) q.set("tests", "1");
  if (demo) q.set("demo", "1");
  return `${EXPORT_ROUTE}?${q}`;
}

export function exportFileName({ dataset: id, format, withTests }: ExportRequest, now: Date): string {
  const day = localDay(now, PACIFIC_ZONE);
  return `unica-${id.replaceAll("_", "-")}-${day}${withTests ? "-with-test-families" : ""}.${format}`;
}

export const EXPORT_TYPES: Record<ExportFormat, string> = { csv: "text/csv; charset=utf-8", json: "application/json; charset=utf-8" };

const TEST_PAGE = 100;
const ROW_PAGE = 1000;

async function* byId(reader: ExportReader, table: PagedTable, columns: readonly string[], limit: number): AsyncGenerator<ExportRow[]> {
  for (let after: string | null = null; ;) {
    const page = await reader.page(table, columns, after, limit);
    if (page.length === 0) return;
    after = String(page[page.length - 1].id);
    yield page;
  }
}

async function* pages(reader: ExportReader, d: Dataset, withTests: boolean): AsyncGenerator<ExportRow[]> {
  const left = withTests ? new Set<string>() : new Set(await reader.testFamilies());
  const kept = (rows: ExportRow[]) => rows.filter((r) => !left.has(String(r.parent_id)));
  const { read } = d;
  if (read.from === "table") {
    for await (const page of byId(reader, read.table, [...new Set(["id", ...d.columns])], ROW_PAGE)) yield kept(page);
    return;
  }
  const columns = ["id", "parent_id", ...(read.from === "test rows" ? [] : (read.select ?? d.columns.filter((c) => c !== "id" && c !== "parent_id")))];
  for await (const page of byId(reader, "assessments", columns, TEST_PAGE)) {
    const tests = kept(page);
    if (read.from === "tests") yield read.rows ? tests.flatMap(read.rows) : tests;
    else if (tests.length > 0) {
      yield await reader.ofTests(read.table, d.columns, read.order, tests.map((t) => String(t.id)));
    }
  }
}

// External (Microsoft Excel): opens BOM-less UTF-8 CSVs using the legacy system code page, garbling accented names unless prefixed with a UTF-8 BOM.
export const BOM = "\uFEFF";

const NUMBER = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i;

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let text = typeof value === "string" ? value : typeof value === "object" ? JSON.stringify(value) : String(value);
  if (/^[=+\-@\t\r]/.test(text) && !NUMBER.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

// External (RFC 4180): CSV requires CRLF line endings and doubled-quote escaping.
export const csvLine = (cells: readonly unknown[]) => `${cells.map(csvCell).join(",")}\r\n`;

function csvColumns({ columns, csvParts }: Dataset): { head: string[]; cells: (row: ExportRow) => unknown[] } {
  if (!csvParts) return { head: [...columns], cells: (r) => columns.map((c) => r[c]) };
  const { column, parts } = csvParts;
  const known = new Set<string>(parts);
  return {
    head: columns.flatMap((c) => (c === column ? [...parts, "other"].map((p) => `${column}.${p}`) : [c])),
    cells: (r) => columns.flatMap((c) => {
      if (c !== column) return [r[c]];
      const value = r[c];
      if (!isObject(value)) return [...parts.map(() => null), value];
      const other = Object.entries(value).filter(([k]) => !known.has(k));
      return [...parts.map((p) => value[p]), other.length > 0 ? Object.fromEntries(other) : null];
    }),
  };
}

interface Writer {
  start: string;
  row: (row: ExportRow) => string;
  between: string;
  end: string;
}

function writer(format: ExportFormat, d: Dataset): Writer {
  if (format === "csv") {
    const { head, cells } = csvColumns(d);
    return { start: BOM + csvLine(head), row: (r) => csvLine(cells(r)), between: "", end: "" };
  }
  return { start: "[", row: (r) => `\n${JSON.stringify(Object.fromEntries(d.columns.map((c) => [c, r[c] ?? null])))}`, between: ",", end: "\n]\n" };
}

export async function* exportChunks(reader: ExportReader, request: ExportRequest): AsyncGenerator<string> {
  const d = dataset(request.dataset);
  const w = writer(request.format, d);
  let piece = w.start;
  let first = true;
  for await (const rows of pages(reader, d, request.withTests)) {
    for (const r of rows) {
      piece += (first ? "" : w.between) + w.row(r);
      first = false;
    }
    yield piece;
    piece = "";
  }
  yield piece + w.end;
}

export async function exportStream(reader: ExportReader, request: ExportRequest, failed: (error: unknown) => void = () => {}): Promise<ReadableStream<Uint8Array>> {
  const pieces = exportChunks(reader, request);
  let next: IteratorResult<string> | null = await pieces.next();
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const piece = next ?? (await pieces.next());
        next = null;
        if (piece.done) controller.close();
        else controller.enqueue(encoder.encode(piece.value));
      } catch (e) {
        failed(e);
        controller.error(e);
      }
    },
    async cancel() {
      await pieces.return(undefined);
    },
  });
}
