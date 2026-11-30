// Workbooks > Curriculum (UNI-284): one reference level's topics, how we teach each one, the opening sheets still to
// photograph, and the founders' sign-off. Pure: the level's files (admin-curriculum-levels.ts) and the stored rows
// (admin-curriculum-store.ts) come in, a view comes out, so the page, the API route and the tests share one set of rules.

// The checks on bank_curriculum_signoffs.founder, .scope and bank_curriculum_missing_sheets.status hold the same lists
// (src/lib/state-lists.test.ts).
export const CURRICULUM_FOUNDERS = ["savar", "cedric"] as const;
export type CurriculumFounder = (typeof CURRICULUM_FOUNDERS)[number];
export const CURRICULUM_SIGNOFF_SCOPES = ["topic", "level", "prior_review_skip"] as const;
export type CurriculumSignoffScope = (typeof CURRICULUM_SIGNOFF_SCOPES)[number];
export const CURRICULUM_SHEET_STATUSES = ["needed", "sent"] as const;
export type CurriculumSheetStatus = (typeof CURRICULUM_SHEET_STATUSES)[number];

export const FOUNDER_NAME: Record<CurriculumFounder, string> = { savar: "Savar", cedric: "Cedric" };

/** The founder an admin_users name belongs to ("Savar", " cedric "), or null for every other admin. */
export function founderFromAdminName(name: string | null | undefined): CurriculumFounder | null {
  const key = (name ?? "").trim().toLowerCase();
  return CURRICULUM_FOUNDERS.find((f) => f === key) ?? null;
}

// ---------- a level's files ----------

export interface LevelTopic {
  number: number;
  code: string;
  title: string;
  unicaPages: readonly [number, number];
}

export type LadderRole = "example" | "practice" | "word";
export type LadderKind = "observed" | "interpolated" | "own";

/** One side of the 20-side ladder of a topic (sheets 1a to 10b). */
export interface LadderSide {
  topic: number;
  sheet: number;
  side: "a" | "b";
  unicaPage: number;
  role: LadderRole;
  kind: LadderKind;
  step: string;
}

/** A step with no worked method on the photographed pages. */
export interface MissingStep {
  topic: number;
  words: string;
  /** Sheet codes, for example "1a". */
  pages: readonly string[];
  priorLevelReview: boolean;
  neededToFill: string;
}

/** A topic whose first sheet has no photo: its sheet code, for example "101a". */
export interface MissingOpener {
  topic: number;
  sheet: string;
}

/** Question forms or page features that do not print with today's shapes, on this topic's pages. */
export interface ShapeGap {
  topic: number;
  label: string;
  reason: string;
  items: number | null;
  pages: readonly string[];
}

export interface CurriculumLevelData {
  /** The Unica level, "3". */
  level: string;
  source: string;
  /** The reference level of the source, "C". */
  sourceLevel: string;
  unicaPages: readonly [number, number];
  topics: readonly LevelTopic[];
  ladder: readonly LadderSide[];
  steps: readonly MissingStep[];
  openers: readonly MissingOpener[];
  shapeGaps: readonly ShapeGap[];
  /** The topics that review an earlier level: both founders may skip their missing steps. */
  reviewTopics: readonly number[];
}

// ---------- stored rows ----------

export interface MethodRow {
  topic_number: number;
  status: string;
  record: unknown;
}

export interface SignoffRow {
  level: string;
  scope: CurriculumSignoffScope;
  topic_number: number;
  founder: CurriculumFounder;
  approved: boolean;
  updated_at: string;
  updated_by_email: string;
}

export interface MissingSheetRow {
  level: string;
  sheet_code: string;
  status: CurriculumSheetStatus;
  updated_at: string;
  updated_by_email: string;
}

export interface CurriculumRows {
  methods: readonly MethodRow[];
  signoffs: readonly SignoffRow[];
  sheets: readonly MissingSheetRow[];
}

// ---------- the view ----------

export interface Signed {
  at: string;
  by: string;
}
export type FounderMarks = Record<CurriculumFounder, Signed | null>;
/** Each founder's stored updated_at (null: no row yet), approved or withdrawn: sent back to catch a stale page. */
export type FounderStamps = Record<CurriculumFounder, string | null>;

export interface MethodSentence {
  kind: string;
  text: string;
  /** Sheet codes, for example "1a". */
  cites: string[];
  /** A guess the method record could not check against a photographed page. */
  guess: boolean;
}

export interface TopicStep extends MissingStep {
  /** Prior-level review that both founders agreed to skip. */
  skipped: boolean;
}

export interface TopicView {
  number: number;
  code: string;
  title: string;
  unicaPages: readonly [number, number];
  opener: { sheet: string; status: CurriculumSheetStatus } | null;
  /** Missing worked steps still to fill (skipped prior-level review left out). */
  gaps: number;
  gapText: string;
  priorReview: boolean;
  signed: FounderMarks;
  stamps: FounderStamps;
  method: { status: "drafted" | "approved" | "missing"; sentences: MethodSentence[] };
  ladder: readonly LadderSide[];
  steps: TopicStep[];
  shapeGaps: readonly ShapeGap[];
}

export interface OpenerView {
  sheet: string;
  topic: number;
  code: string;
  title: string;
  status: CurriculumSheetStatus;
  updated: Signed | null;
}

export interface CurriculumCounts {
  /** Opening sheets not yet sent. */
  openers: number;
  /** Missing worked steps, less the prior-level review both founders skip. */
  methods: number;
  savar: number;
  cedric: number;
  /** Topics both founders signed. */
  ready: number;
  topics: number;
}

export interface CurriculumView {
  level: string;
  unicaPages: readonly [number, number];
  counts: CurriculumCounts;
  levelSignoff: FounderMarks;
  levelStamps: FounderStamps;
  priorSkip: FounderMarks;
  priorStamps: FounderStamps;
  /** The latest of each founder's topic rows: what "Approve all" sends back. */
  topicStamps: FounderStamps;
  /** True when both founders confirmed the skip. */
  priorSkipped: boolean;
  priorReview: { topics: string; photosMissing: boolean; items: Pick<MissingStep, "topic" | "words" | "pages">[] } | null;
  openers: OpenerView[];
  topics: TopicView[];
}

const pl = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "Complete", "1 gap", "3 gaps". */
export const gapText = (n: number) => (n === 0 ? "Complete" : pl(n, "gap", "gaps"));

/** "kumon:C:101a" or "101a" to "101a". */
export const sheetCode = (ref: string) => ref.slice(ref.lastIndexOf(":") + 1);

const str = (v: unknown): v is string => typeof v === "string";

/** The summary sentences of a stored method record; anything not shaped like a sentence is left out. */
export function methodSentences(record: unknown): MethodSentence[] {
  const summary = record && typeof record === "object" ? (record as { summary?: unknown }).summary : null;
  if (!Array.isArray(summary)) return [];
  return summary.flatMap((s): MethodSentence[] => {
    if (!s || typeof s !== "object") return [];
    const { kind, text, cites } = s as Record<string, unknown>;
    if (!str(text) || !text.trim()) return [];
    return [{ kind: str(kind) ? kind : "note", text, cites: Array.isArray(cites) ? cites.filter(str).map(sheetCode) : [], guess: (s as { guess?: unknown }).guess === true }];
  });
}

function marks(rows: readonly SignoffRow[], scope: CurriculumSignoffScope, topic: number): FounderMarks {
  const out: FounderMarks = { savar: null, cedric: null };
  for (const r of rows) if (r.scope === scope && r.topic_number === topic && r.approved) out[r.founder] = { at: r.updated_at, by: r.updated_by_email };
  return out;
}

function stamps(rows: readonly SignoffRow[], scope: CurriculumSignoffScope, topic: number | null): FounderStamps {
  const of = (f: CurriculumFounder) => latestStamp(rows.filter((r) => r.founder === f && r.scope === scope && (topic === null || r.topic_number === topic)).map((r) => r.updated_at));
  return { savar: of("savar"), cedric: of("cedric") };
}

const both = (m: FounderMarks) => CURRICULUM_FOUNDERS.every((f) => m[f] !== null);

/** The page's view of one level: the level's files with the stored approvals, method records and sent sheets. */
export function buildCurriculumView(data: CurriculumLevelData, rows: CurriculumRows): CurriculumView {
  const signoffs = rows.signoffs.filter((r) => r.level === data.level);
  const sheets = new Map(rows.sheets.filter((r) => r.level === data.level).map((r) => [r.sheet_code, r]));
  const methods = new Map(rows.methods.map((m) => [m.topic_number, m]));
  const priorSkip = marks(signoffs, "prior_review_skip", 0);
  const priorSkipped = both(priorSkip);
  const review = new Set(data.reviewTopics);
  const openerOf = new Map(data.openers.map((o) => [o.topic, o]));

  const topics = data.topics.map((t): TopicView => {
    const steps = data.steps.filter((s) => s.topic === t.number)
      .map((s) => ({ ...s, skipped: priorSkipped && s.priorLevelReview && review.has(t.number) }));
    const gaps = steps.filter((s) => !s.skipped).length;
    const opener = openerOf.get(t.number);
    const stored = methods.get(t.number);
    return {
      number: t.number,
      code: t.code,
      title: t.title,
      unicaPages: t.unicaPages,
      opener: opener ? { sheet: opener.sheet, status: sheets.get(opener.sheet)?.status ?? "needed" } : null,
      gaps,
      gapText: gapText(gaps),
      priorReview: review.has(t.number),
      signed: marks(signoffs, "topic", t.number),
      stamps: stamps(signoffs, "topic", t.number),
      method: stored
        ? { status: stored.status === "approved" ? "approved" : "drafted", sentences: methodSentences(stored.record) }
        : { status: "missing", sentences: [] },
      ladder: data.ladder.filter((l) => l.topic === t.number),
      steps,
      shapeGaps: data.shapeGaps.filter((g) => g.topic === t.number),
    };
  });

  const openers = data.openers.map((o): OpenerView => {
    const topic = data.topics.find((t) => t.number === o.topic);
    const row = sheets.get(o.sheet);
    return {
      sheet: o.sheet, topic: o.topic, code: topic?.code ?? "", title: topic?.title ?? "", status: row?.status ?? "needed",
      updated: row ? { at: row.updated_at, by: row.updated_by_email } : null,
    };
  });

  const reviewTopics = data.topics.filter((t) => review.has(t.number));
  const reviewItems = data.steps
    .filter((s) => s.priorLevelReview && review.has(s.topic))
    .map(({ topic, words, pages }) => ({ topic, words, pages }));
  return {
    level: data.level,
    unicaPages: data.unicaPages,
    counts: {
      openers: openers.filter((o) => o.status === "needed").length,
      methods: topics.reduce((n, t) => n + t.gaps, 0),
      savar: topics.filter((t) => t.signed.savar).length,
      cedric: topics.filter((t) => t.signed.cedric).length,
      ready: topics.filter((t) => both(t.signed)).length,
      topics: topics.length,
    },
    levelSignoff: marks(signoffs, "level", 0),
    levelStamps: stamps(signoffs, "level", 0),
    priorStamps: stamps(signoffs, "prior_review_skip", 0),
    topicStamps: stamps(signoffs, "topic", null),
    priorSkip,
    priorSkipped,
    priorReview: reviewItems.length ? {
      topics: topicRuns(data.level, reviewTopics.map((t) => t.number)),
      photosMissing: openers.some((o) => review.has(o.topic) && o.status === "needed"),
      items: reviewItems,
    } : null,
    openers,
    topics,
  };
}

/** The opening sheets still needed: the sidebar badge's count. `sheets`: the level's own rows. */
export function remainingOpeners(data: Pick<CurriculumLevelData, "openers">, sheets: readonly Pick<MissingSheetRow, "sheet_code" | "status">[]): number {
  const sent = new Set(sheets.filter((s) => s.status === "sent").map((s) => s.sheet_code));
  return data.openers.filter((o) => !sent.has(o.sheet)).length;
}

// ---------- the stage tracker ----------

export const CURRICULUM_STAGES = ["all", "openers", "methods", "savar", "cedric", "ready"] as const;
export type CurriculumStage = (typeof CURRICULUM_STAGES)[number];

export const STAGE_LABEL: Record<CurriculumStage, string> = {
  all: "All topics", openers: "Opening photos due", methods: "Worked examples to check", savar: "Savar approved", cedric: "Cedric approved", ready: "Both approved",
};

/** The topics a stage shows. Each stage's topics are the ones its count counts (openers and methods: those still to do). */
export function filterTopics<T extends Pick<TopicView, "opener" | "gaps" | "signed">>(topics: readonly T[], stage: CurriculumStage): T[] {
  switch (stage) {
    case "all": return [...topics];
    case "openers": return topics.filter((t) => t.opener?.status === "needed");
    case "methods": return topics.filter((t) => t.gaps > 0);
    case "savar": return topics.filter((t) => t.signed.savar);
    case "cedric": return topics.filter((t) => t.signed.cedric);
    case "ready": return topics.filter((t) => both(t.signed));
  }
}

// ---------- the page's address and the browser's share ----------

export const CURRICULUM_PATH = "/admin/curriculum";

/** A topic card's facts, without the ladder, steps, gaps and sentences: only the open topic's detail has those. */
export type TopicSummary = Omit<TopicView, "ladder" | "steps" | "shapeGaps" | "method"> & { methodStatus: TopicView["method"]["status"] };
export type CurriculumBoardView = Omit<CurriculumView, "topics"> & { topics: TopicSummary[] };

export function topicSummary(t: TopicView): TopicSummary {
  return {
    number: t.number, code: t.code, title: t.title, unicaPages: t.unicaPages, opener: t.opener, gaps: t.gaps, gapText: t.gapText,
    priorReview: t.priorReview, signed: t.signed, stamps: t.stamps, methodStatus: t.method.status,
  };
}

/** "Pages 101 to 120". */
export const topicPages = (t: Pick<TopicSummary, "unicaPages">) => `Pages ${t.unicaPages[0]} to ${t.unicaPages[1]}`;

/** A topic card's chip: a missing opener first, then the gaps. */
export function topicChip(t: Pick<TopicSummary, "opener" | "gaps" | "gapText">): { tone: "bad" | "warn" | "ok"; text: string } {
  if (t.opener?.status === "needed") return { tone: "bad", text: `Needs ${t.opener.sheet}` };
  return t.gaps ? { tone: "warn", text: t.gapText } : { tone: "ok", text: t.gapText };
}

/** What the browser gets: every topic as a card. The page renders the open topic's detail on the server. */
export const boardView = ({ topics, ...rest }: CurriculumView): CurriculumBoardView => ({ ...rest, topics: topics.map(topicSummary) });

type Query = Record<string, string | string[] | undefined>;

/** ?stage= and ?topic= of the page; anything else is the default (all stages, no topic open). */
export function parseCurriculumQuery(query: Query, topics: readonly number[]): { stage: CurriculumStage; topic: number | null } {
  const stage = CURRICULUM_STAGES.find((s) => s === query.stage) ?? "all";
  const raw = typeof query.topic === "string" && /^[0-9]{1,2}$/.test(query.topic) ? Number(query.topic) : null;
  return { stage, topic: raw !== null && topics.includes(raw) ? raw : null };
}

/** The page's address for a stage and an open topic, so a topic can be shared. */
export function curriculumHref({ stage = "all", topic = null }: { stage?: CurriculumStage; topic?: number | null }): string {
  const q = new URLSearchParams();
  if (stage !== "all") q.set("stage", stage);
  if (topic !== null) q.set("topic", String(topic));
  const s = q.toString();
  return s ? `${CURRICULUM_PATH}?${s}` : CURRICULUM_PATH;
}

/** A timer whose new schedule cancels the one before, so a late timer never clears a newer message. */
export function replacingTimer(set: (fn: () => void, ms: number) => unknown = setTimeout, clear: (handle: never) => void = clearTimeout) {
  let handle: unknown = null;
  const cancel = () => {
    if (handle !== null) clear(handle as never);
    handle = null;
  };
  return {
    schedule(fn: () => void, ms: number) {
      cancel();
      handle = set(() => { handle = null; fn(); }, ms);
    },
    cancel,
    get pending() { return handle !== null; },
  };
}

/** Topic numbers of a level as runs: [11, 13, 14, 15] in level 3 is "3-11 and 3-13 to 3-15". */
export function topicRuns(level: string, numbers: readonly number[]): string {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  const runs: [number, number][] = [];
  for (const n of sorted) {
    const last = runs[runs.length - 1];
    if (last && n === last[1] + 1) last[1] = n;
    else runs.push([n, n]);
  }
  const words = runs.map(([a, b]) => (a === b ? `${level}-${a}` : `${level}-${a} to ${level}-${b}`));
  return words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** The plain list the team sends to whoever has the binder. */
export function photoList(openers: readonly OpenerView[]): string {
  return openers.filter((o) => o.status === "needed")
    .map((o) => `Topic ${o.code} (${o.title}): sheet ${o.sheet}, front and back`).join("\n");
}

/** A method sentence in parts: plain text, `math` between backticks, and [12a] page tokens. */
export type SentencePart = { kind: "text" | "math" | "page"; text: string };
export function sentenceParts(text: string): SentencePart[] {
  const out: SentencePart[] = [];
  const re = /`([^`]+)`|\[([0-9]{1,4}[ab])\]/g;
  let at = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > at) out.push({ kind: "text", text: text.slice(at, m.index) });
    out.push(m[1] !== undefined ? { kind: "math", text: m[1] } : { kind: "page", text: m[2] });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ kind: "text", text: text.slice(at) });
  return out;
}

// ---------- the API's actions ----------

/** The longest note a founder can add to an approval (the check on bank_curriculum_signoffs.note). */
export const NOTE_MAX = 500;

/**
 * `expectedUpdatedAt`: the updated_at the page last saw, exactly as the database gave it (null: no row yet). On a single
 * sign-off, of that founder's row; on "Approve all", the latest of that founder's topic rows. The save compares it in
 * the same transaction as the write (save_curriculum_signoffs), so a page open in another tab never writes over a later
 * approval or withdrawal. Every sign-off sends it.
 */
type Expected = { expectedUpdatedAt: string | null };
export type CurriculumAction =
  | ({ action: "toggle-topic"; level: string; topic: number; approved: boolean; founder?: CurriculumFounder; note?: string } & Expected)
  | ({ action: "approve-all-topics"; level: string; founder?: CurriculumFounder } & Expected)
  | ({ action: "toggle-level" | "toggle-prior-skip"; level: string; approved: boolean; founder?: CurriculumFounder; note?: string } & Expected)
  | { action: "toggle-missing-sheet"; level: string; sheetCode: string; sent: boolean };
export type FounderAction = Exclude<CurriculumAction, { action: "toggle-missing-sheet" }>;

export const FOUNDER_ACTIONS = ["toggle-topic", "approve-all-topics", "toggle-level", "toggle-prior-skip"] as const;
export const isFounderAction = (a: CurriculumAction): a is FounderAction => (FOUNDER_ACTIONS as readonly string[]).includes(a.action);

/** Every key each action may send; any other key is refused. */
const KEYS: Record<CurriculumAction["action"], readonly string[]> = {
  "toggle-topic": ["action", "level", "topic", "approved", "founder", "note", "expectedUpdatedAt"],
  "approve-all-topics": ["action", "level", "founder", "expectedUpdatedAt"],
  "toggle-level": ["action", "level", "approved", "founder", "note", "expectedUpdatedAt"],
  "toggle-prior-skip": ["action", "level", "approved", "founder", "note", "expectedUpdatedAt"],
  "toggle-missing-sheet": ["action", "level", "sheetCode", "sent"],
};
/** Keys an action must send. */
const REQUIRED: Record<CurriculumAction["action"], readonly string[]> = {
  "toggle-topic": ["topic", "approved", "expectedUpdatedAt"],
  "approve-all-topics": ["expectedUpdatedAt"],
  "toggle-level": ["approved", "expectedUpdatedAt"],
  "toggle-prior-skip": ["approved", "expectedUpdatedAt"],
  "toggle-missing-sheet": ["sheetCode", "sent"],
};

type Parsed = { ok: true; action: CurriculumAction } | { ok: false; error: string };
const INVALID: Parsed = { ok: false, error: "The request is not valid." };

const isPlain = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v) && [Object.prototype, null].includes(Object.getPrototypeOf(v));
const isStamp = (v: unknown): v is string | null => v === null || (str(v) && v.length <= 64 && !Number.isNaN(stampMicros(v)));

/**
 * A request body as an action on a level that is ready, or the reason it is refused. Each action takes only its own
 * keys. `levelOf`: the level's files, or null for a level that is not ready. The founder in a body only names who the
 * browser thinks is signed in; the route checks it against the admin's own name.
 */
export function parseCurriculumAction(body: unknown, levelOf: (level: string) => CurriculumLevelData | null): Parsed {
  if (!isPlain(body) || !str(body.action) || !Object.hasOwn(KEYS, body.action)) return INVALID;
  const kind = body.action as CurriculumAction["action"];
  if (Object.keys(body).some((k) => !KEYS[kind].includes(k)) || REQUIRED[kind].some((k) => !Object.hasOwn(body, k))) return INVALID;
  const data = str(body.level) ? levelOf(body.level) : null;
  if (!data) return { ok: false, error: "This level is not ready for review." };
  const level = data.level;
  let founder: CurriculumFounder | undefined;
  if (Object.hasOwn(body, "founder")) {
    founder = CURRICULUM_FOUNDERS.find((f) => f === body.founder);
    if (!founder) return { ok: false, error: "The founder is not valid." };
  }
  if (Object.hasOwn(body, "note") && (!str(body.note) || body.note.length > NOTE_MAX)) return { ok: false, error: `A note is text of at most ${NOTE_MAX} characters.` };
  if (Object.hasOwn(body, "expectedUpdatedAt") && !isStamp(body.expectedUpdatedAt)) return INVALID;
  const extra = {
    ...(founder ? { founder } : {}),
    ...(str(body.note) ? { note: body.note } : {}),
    expectedUpdatedAt: (body.expectedUpdatedAt ?? null) as string | null,
  };
  switch (kind) {
    case "toggle-topic": {
      const topic = body.topic;
      if (typeof topic !== "number" || !data.topics.some((t) => t.number === topic)) return { ok: false, error: "This topic is not in the level." };
      if (typeof body.approved !== "boolean") return INVALID;
      return { ok: true, action: { action: kind, level, topic, approved: body.approved, ...extra } };
    }
    case "approve-all-topics":
      return { ok: true, action: { action: kind, level, ...extra } };
    case "toggle-level":
    case "toggle-prior-skip":
      if (typeof body.approved !== "boolean") return INVALID;
      return { ok: true, action: { action: kind, level, approved: body.approved, ...extra } };
    case "toggle-missing-sheet": {
      const sheet = body.sheetCode;
      if (!str(sheet) || !data.openers.some((o) => o.sheet === sheet)) return { ok: false, error: "This sheet is not a missing opening sheet of the level." };
      if (typeof body.sent !== "boolean") return INVALID;
      return { ok: true, action: { action: kind, level, sheetCode: sheet, sent: body.sent } };
    }
  }
}

/**
 * One sign-off save, as save_curriculum_signoffs takes it: the rows of one scope for one founder, all set to `approved`.
 * More than one topic is "Approve all": it compares the latest of the founder's topic rows and keeps each row's note.
 */
export interface SignoffSave {
  scope: CurriculumSignoffScope;
  founder: CurriculumFounder;
  topics: number[];
  approved: boolean;
  note: string;
  expectedUpdatedAt: string | null;
}

export type SaveResult = { status: "saved"; updatedAt: string } | { status: "stale" };

/** The save a founder action makes. A single sign-off keeps its note (empty when none was sent). */
export function signoffSave(action: FounderAction, founder: CurriculumFounder, data: CurriculumLevelData): SignoffSave {
  const expectedUpdatedAt = action.expectedUpdatedAt;
  switch (action.action) {
    case "toggle-topic": return { scope: "topic", founder, topics: [action.topic], approved: action.approved, note: action.note ?? "", expectedUpdatedAt };
    case "approve-all-topics": return { scope: "topic", founder, topics: data.topics.map((t) => t.number), approved: true, note: "", expectedUpdatedAt };
    case "toggle-level": return { scope: "level", founder, topics: [0], approved: action.approved, note: action.note ?? "", expectedUpdatedAt };
    case "toggle-prior-skip": return { scope: "prior_review_skip", founder, topics: [0], approved: action.approved, note: action.note ?? "", expectedUpdatedAt };
  }
}

export const isBulkSave = (save: Pick<SignoffSave, "scope" | "topics">) => save.scope === "topic" && save.topics.length > 1;

export const STALE_REASON = "Approvals changed in another tab. Refresh the page and try again.";

/** One stored sign-off's key and time. */
export type SignoffStamp = Pick<SignoffRow, "scope" | "topic_number" | "updated_at">;

const PG_STAMP = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|([+-])(\d{2})(?::?(\d{2}))?)$/i;

/**
 * A stored moment in microseconds since 1970, from the database's own text ("2026-11-29 20:00:00.123456+00", or ISO
 * with Z): Date keeps only milliseconds, and the save compares microseconds. Refuses values PostgreSQL would reject or
 * round (offsets >= 16 hours, > 6 fractional digits, missing time zone, or invalid calendar dates).
 */
export function stampMicros(stamp: string): number {
  const m = PG_STAMP.exec(stamp);
  if (!m) return Number.NaN;
  const year = Number(m[1]), month = Number(m[2]), day = Number(m[3]);
  const hour = Number(m[4]), minute = Number(m[5]), second = Number(m[6]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return Number.NaN;
  const wall = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (wall.getUTCFullYear() !== year || wall.getUTCMonth() !== month - 1 || wall.getUTCDate() !== day) return Number.NaN;
  let offsetMinutes = 0;
  if (m[8].toUpperCase() !== "Z") {
    const tzH = Number(m[10]), tzM = m[11] ? Number(m[11]) : 0;
    if (tzH > 15 || tzM > 59) return Number.NaN;
    offsetMinutes = (m[9] === "+" ? 1 : -1) * (tzH * 60 + tzM);
  }
  const secondsMs = wall.getTime() - offsetMinutes * 60_000;
  return secondsMs * 1000 + Number((m[7] ?? "").padEnd(6, "0"));
}

/** The latest of some moments (to the microsecond), kept exactly as stored, or null for none. */
export function latestStamp(times: readonly string[]): string | null {
  let best: string | null = null;
  for (const t of times) if (best === null || stampMicros(t) > stampMicros(best)) best = t;
  return best;
}

/** True when two stored moments are the same microsecond, or both are none. */
export const sameStamp = (a: string | null, b: string | null) => (a === null || b === null ? a === b : stampMicros(a) === stampMicros(b));

/**
 * The stored time a save compares, as save_curriculum_signoffs does: the latest of the founder's topic rows for
 * "Approve all", else the one row's time (null: no row).
 */
export function storedStampFor(save: Pick<SignoffSave, "scope" | "topics">, stamps: readonly SignoffStamp[]): string | null {
  if (isBulkSave(save)) return latestStamp(stamps.filter((s) => s.scope === "topic").map((s) => s.updated_at));
  return stamps.find((s) => s.scope === save.scope && s.topic_number === save.topics[0])?.updated_at ?? null;
}
