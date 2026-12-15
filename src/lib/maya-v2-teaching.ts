// Maya's teaching contract for a Workbook v2 question (UNI-394). One brief per selected question, built before the call
// from four checked sources: the topic's approved method record, the topic's approved worked-example steps, the
// question's code-computed worked steps and answer parts (its answer row, UNI-393), and v2's answer rules
// (workbook-v2/answer-kinds.ts). The brief rides on the call's question package (`method`), so it is saved with the
// session and read again on resume; both model briefs read it (tutor-prompt.ts, maya-model.ts). No model writes or picks
// a source. A topic with no approved method gets an honest brief that names no method (UNI-32), never an invented one.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { AnswerValue, QuestionPackage } from "@/lib/question-package";
import { matchAnswer, type AnswerNote } from "@/lib/workbook-v2/answer-kinds";
import type { AnswerKind, AnswerPart } from "@/lib/workbook-v2/contract";
import type { NewLearningEvent } from "@/lib/learning-events";
import { v2ItemOf, type V2Item, type V2ItemReader } from "@/lib/maya-workbook-v2";
import { v2BoardPlan, type V2BoardPlan } from "@/lib/maya-v2-board";

/**
 * The four sources, as one question's teaching brief. It holds no answer line: the last worked step is dropped. The model
 * briefs already hold the answer, as for every question; the session's gates keep Maya from saying it (D-279, D-341).
 */
export interface MethodBrief {
  version: 1;
  /** The v2 identity of the printed question, for evidence (sheet, row and item ids of its answer row). */
  item: { itemId: string; sheetId: string; rowId: string; attempt: number; snapshotId: string };
  /** The bank topic the sheet belongs to, from the book's frozen snapshot ("3-11"). Null: the snapshot has no such sheet. */
  topic: { code: string; title: string } | null;
  /** The approved method's sentences, in order (no guesses). Null: no approved record for this topic. */
  method: { sentences: string[] } | null;
  /** The topic's approved worked-example steps (what each example shows), in order. */
  examples: string[];
  /** The question's worked steps as code wrote them, without the last (the answer). */
  steps: string[];
  answer: { kind: AnswerKind; parts: string[]; unit: string | null; rule: string };
  /** What the board shows, step by step, from code's marks (UNI-395). Null: no board form. Absent: a brief from before it. */
  board?: V2BoardPlan | null;
}

export interface MethodSources {
  /** The topic of a sheet in the named frozen snapshot. */
  topicOf(snapshotId: string, sheetId: string): Promise<{ code: string; title: string } | null>;
  /** The approved method sentences of a topic, by its code. Null when no record of the topic is approved. */
  methodOf(code: string): Promise<string[] | null>;
  /** The approved worked-example steps of a topic, by its code. */
  examplesOf(code: string): Promise<string[]>;
}

/** v2's rule for each answer kind, as Maya says it to herself. Marking reads the same rules (ANSWER_RULES). */
const RULES: Partial<Record<AnswerKind, string>> = {
  "whole-number": "a whole number; digit groups like 2,520 count",
  digit: "one digit, 0 to 9",
  quantity: "a whole number; the unit is printed, so the number alone counts",
  fraction: "the simplest form: a whole number, a proper fraction in lowest terms, or a mixed number",
  "improper-fraction": "a fraction in lowest terms with the top larger than the bottom",
  decimal: "a decimal number; equal decimals count (0.50 is 0.5)",
  "signed-number": "a whole number that may be below 0",
  "simplified-expression": "the expression fully simplified",
};
const ruleOf = (kind: AnswerKind) => RULES[kind] ?? "the form the question asks for, as printed";

/** Builds the brief. A source that fails gives the honest no-method brief (UNI-32): the call still starts. */
export async function methodBrief(item: V2Item, sources: MethodSources, operation: QuestionPackage["operation"] = null): Promise<MethodBrief> {
  let topic: MethodBrief["topic"] = null, method: string[] | null = null, examples: string[] = [];
  try {
    topic = await sources.topicOf(item.snapshotId, item.sheetId);
    if (topic) [method, examples] = await Promise.all([sources.methodOf(topic.code), sources.examplesOf(topic.code)]);
  } catch (e) {
    console.error("[maya v2 method]", e instanceof Error ? e.message : String(e));
    method = null;
  }
  return {
    version: 1,
    item: { itemId: item.itemId, sheetId: item.sheetId, rowId: item.rowId, attempt: item.attempt, snapshotId: item.snapshotId },
    topic,
    method: method && method.length ? { sentences: method } : null,
    examples: method && method.length ? examples : [],
    steps: item.workedSteps.slice(0, -1).map(s => s.text),
    answer: { kind: item.answerKind, parts: item.parts.map(p => p.name), unit: item.unit, rule: ruleOf(item.answerKind) },
    board: boardOf(item, operation),
  };
}

/** The board plan, or null: damaged marks never stop a call from starting. */
function boardOf(item: V2Item, operation: QuestionPackage["operation"]) {
  try {
    return v2BoardPlan(item, operation);
  } catch (e) {
    console.error("[maya v2 board]", e instanceof Error ? e.message : String(e));
    return null;
  }
}

/** The package Maya teaches: the stored copy with its brief. Credit stays Maya's own (isRightAnswer), unchanged. */
export function withMethodBrief<P extends QuestionPackage>(pkg: P, brief: MethodBrief): P & { method: MethodBrief } {
  return { ...pkg, method: brief };
}

/** The package a call starts with: a v2 question's copy carries its brief; any other package comes back unchanged. */
export async function v2TeachingPackage<P extends QuestionPackage>(pkg: P, item: V2Item | undefined, sources: MethodSources): Promise<P> {
  return item ? withMethodBrief(pkg, await methodBrief(item, sources, pkg.operation)) : pkg;
}

/** The brief a package carries, read defensively: a saved session may predate it. */
export function methodBriefOf(pkg: unknown): MethodBrief | null {
  const m = pkg && typeof pkg === "object" ? (pkg as { method?: unknown }).method : undefined;
  if (!m || typeof m !== "object") return null;
  const b = m as MethodBrief;
  return b.version === 1 && Array.isArray(b.steps) && Array.isArray(b.examples) && b.item && typeof b.item.itemId === "string" ? b : null;
}

/** The notes both model briefs add for a v2 question: the method to teach with, or the honest fallback. */
export function methodNotes(pkg: unknown): string[] {
  const b = methodBriefOf(pkg);
  if (!b) return [];
  const notes: string[] = [];
  const steps = b.steps.length ? ` Code's worked steps for this question, in order: ${b.steps.map((s, i) => `(${i + 1}) ${s}`).join(" ")}` : "";
  if (b.method) {
    notes.push(`Teach this question only with Unica's approved method for topic ${b.topic!.code} (${b.topic!.title}). Follow it step by step, use its words for each step, and never switch to another method or algorithm: ${b.method.sentences.join(" ")}${steps}`);
    if (b.examples.length) notes.push(`If the child cannot start, work the easier example first with this same method. The topic's approved examples are of these kinds (code's labels, for you only; never say them): ${b.examples.join("; ")}.`);
  } else {
    // UNI-32: no approved method yet. Teach only what code checked; never present a method as Unica's.
    notes.push(`This topic has no approved Unica method yet. Do not name or invent a method. Walk the child only through code's worked steps, one small step at a time, and say warmly that you will go step by step.${steps}`);
  }
  if (b.answer.kind === "quantity") notes.push(QUANTITY_NOTE);
  notes.push(`Code checks the child's answer with the workbook's rule: ${b.answer.rule}.${b.answer.unit ? ` The unit (${b.answer.unit}) is printed.` : ""}`);
  return notes;
}

/**
 * A question whose answer is an amount with a unit (UNI-395): word problems, and also areas and other measures. Maya goes
 * from what it asks, through the numbers it gives, to a checked calculation and the answer with its unit.
 */
const QUANTITY_NOTE = "This question asks for an amount with a unit. Go one step at a time and let the child do each one: first, what the question asks for; then the numbers it gives and what each one counts or measures; then which operation joins them and why; then the calculation, worked with the steps above; last, the answer said with its unit as a whole sentence. If the child picks an operation, ask them why before working it, and reread the question with them when the reason does not fit.";

const FEEDBACK: Record<AnswerNote, string> = {
  reduce: "The child's fraction has the right value but is not in lowest terms: tell them it is equal, and ask them to simplify it with the method's step. Do not say it is right yet.",
  mixed: "The child's fraction has the right value but the top is larger than the bottom: ask them to write it as a mixed number. Do not say it is right yet.",
  whole: "The child wrote a whole number as a fraction: the value is right, so ask them to write it as the whole number. Do not say it is right yet.",
  simplify: "The child's expression has the right value but is not fully simplified: ask them to simplify it. Do not say it is right yet.",
};

/** A targeted note when the child's turn holds the right value in a form v2 does not accept ("6/8" for 3/4). */
export function methodTurnNotes(pkg: unknown, turnText: string | null): string[] {
  const b = methodBriefOf(pkg);
  const answer = pkg && typeof pkg === "object" ? (pkg as { answer?: { value?: AnswerValue } }).answer?.value : undefined;
  const value = answer ? v2Value(answer) : null;
  if (!b || !turnText || b.answer.parts.length !== 1 || value === null) return [];
  const part: AnswerPart = { name: b.answer.parts[0], kind: b.answer.kind, value, ...(b.answer.unit ? { unit: b.answer.unit } : {}) };
  const said = turnText.match(/-?\d[\d,./ ]*\d|-?\d/g)?.at(-1)?.trim();
  const read = said ? matchAnswer(said, part) : null;
  // v2 marks an equal form right with a note on paper; Maya's own credit does not take it, so she asks for the printed form.
  return read?.note ? [FEEDBACK[read.note]] : [];
}

/** An answer value as v2 prints it ("3/4", "1 1/2"), or null for forms v2 has no one-part rule for. */
function v2Value(v: AnswerValue): string | null {
  if (v.type === "number" || v.type === "quantity") return String(v.value);
  if (v.type === "fraction") return `${v.numerator}/${v.denominator}`;
  if (v.type === "mixed") return `${v.whole} ${v.numerator}/${v.denominator}`;
  return null;
}

/** The verdict v2 gives one part, for tests and for the levels that teach every kind (UNI-395 to UNI-398). */
export function v2PartVerdict(part: AnswerPart, text: string): "right" | "wrong" | "unknown" {
  const read = matchAnswer(text, part);
  return read ? read.result : "unknown";
}

/**
 * The v2 identity of a learning event: its sheet, row and item ids. The event keeps the workbook reference (no migration);
 * a printed book's revision never changes (lock_printed_workbook), so the reference names exactly one answer row.
 * Null: not a v2 workbook question, or the book is not printed.
 */
export async function v2ItemOfEvent(event: Pick<NewLearningEvent, "parentId" | "childId" | "question">, reader: V2ItemReader): Promise<{ sheetId: string; rowId: string; itemId: string } | null> {
  const q = event.question;
  if (q.source !== "workbook") return null;
  const book = await reader.book(q.workbookId);
  if (!book || book.generator !== "v2" || !book.printedRevision || book.parentId !== event.parentId || book.childId !== event.childId) return null;
  const key = { parent: event.parentId, child: event.childId, workbook: q.workbookId, revision: book.printedRevision, page: q.page, question: q.question };
  const row = await reader.item(key);
  const item = row && v2ItemOf(row, key);
  return item ? { sheetId: item.sheetId, rowId: item.rowId, itemId: item.itemId } : null;
}

// ---------- Sources ----------

/** A level topic map (docs/workbook-v2-levels): bank topic code to the reference topic its method record names. */
export interface TopicMapFile { source: string; level: string; topics: { topic: number; code: string }[] }
export interface ExamplesFile { examples: { id: string; topic: number; step: string }[] }

/** Supabase sources. A method counts only when its row and its record are both "approved" (two approvers, record.ts). */
export function supabaseMethodSources(db: SupabaseClient<Database>, maps: readonly { map: TopicMapFile; examples: ExamplesFile }[]): MethodSources {
  const find = (code: string) => {
    for (const m of maps) { const t = m.map.topics.find(x => x.code === code); if (t) return { ...m, topic: t }; }
    return null;
  };
  return {
    async topicOf(snapshotId, sheetId) {
      const { data: snaps, error } = await db.from("bank_snapshots").select("id").eq("name", snapshotId).limit(2);
      if (error) throw new Error(`method brief snapshot: ${error.message}`);
      if (snaps.length !== 1) return null;
      const { data, error: itemError } = await db.from("bank_snapshot_items").select("content").eq("snapshot_id", snaps[0].id).eq("kind", "topic")
        .contains("content", { sheets: [sheetId] }).limit(2);
      if (itemError) throw new Error(`method brief topic: ${itemError.message}`);
      const c = data.length === 1 ? data[0].content as { code?: unknown; title?: unknown } : null;
      return c && typeof c.code === "string" && typeof c.title === "string" ? { code: c.code, title: c.title } : null;
    },
    async methodOf(code) {
      const f = find(code);
      if (!f) return null;
      const { data, error } = await db.from("bank_reference_topic_methods").select("record, status")
        .eq("source", f.map.source).eq("level", f.map.level).eq("topic_number", f.topic.topic).maybeSingle();
      if (error) throw new Error(`method brief method: ${error.message}`);
      return data ? approvedSentences(data.status, data.record) : null;
    },
    async examplesOf(code) {
      const f = find(code);
      return f ? f.examples.examples.filter(e => e.topic === f.topic.topic).map(e => e.step) : [];
    },
  };
}

/** The sentences of an approved record, in order, without guesses. Null when it is not approved or has none. */
export function approvedSentences(status: unknown, record: unknown): string[] | null {
  const r = record as { status?: unknown; summary?: unknown } | null;
  if (status !== "approved" || r?.status !== "approved" || !Array.isArray(r.summary)) return null;
  const out = r.summary.flatMap((s): string[] => s && typeof s === "object" && typeof s.text === "string" && s.text.trim() && s.guess !== true ? [s.text.trim()] : []);
  return out.length ? out : null;
}

/** Memory sources for tests. */
export function memoryMethodSources(o: { topics?: Record<string, { code: string; title: string }>; methods?: Record<string, string[]>; examples?: Record<string, string[]> }): MethodSources {
  return {
    topicOf: async (snapshotId, sheetId) => o.topics?.[`${snapshotId}/${sheetId}`] ?? null,
    methodOf: async code => o.methods?.[code] ?? null,
    examplesOf: async code => o.examples?.[code] ?? [],
  };
}
