import { isPlainObject } from "@/lib/reference-record/validate-parts";
import { LINE_KINDS, PAGES_PER_TOPIC, SHEETS_PER_TOPIC, SIDES, type Ladder, type LadderLine, type LineKind, type LineRole, type Side } from "./types";

// A ladder that the founders reviewed before (the topic pilot). Its lines must stay as they were reviewed.
// Its kinds name the role, and its basis names the kind of each line.
const ROLE_OF: Readonly<Record<string, LineRole>> = { example: "example", arithmetic: "practice", "word-reserved": "word" };

interface ReviewedLine {
  sheet: number;
  side: Side;
  page: number;
  role: LineRole;
  kind: LineKind;
  step: string;
  cites: string[];
  reason: string;
}

function readReviewed(value: unknown): { ok: true; topics: Map<number, ReviewedLine[]> } | { ok: false; problem: string } {
  const topics = new Map<number, ReviewedLine[]>();
  if (!isPlainObject(value) || !Array.isArray(value.topics)) return { ok: false, problem: "the reviewed file must have a list of topics" };
  if (value.topics.length === 0) return { ok: false, problem: "the reviewed file has no topics: a pilot comparison cannot pass on an empty list" };
  for (const topic of value.topics) {
    if (!isPlainObject(topic) || !Number.isSafeInteger(topic.topic) || !Array.isArray(topic.basis_lines)) {
      return { ok: false, problem: "each reviewed topic must have a topic number and basis_lines" };
    }
    const topicNum = topic.topic as number;
    if (topics.has(topicNum)) return { ok: false, problem: `topic ${topicNum} appears more than once in the reviewed file` };
    const seenSides = new Set<string>();
    const parsed: ReviewedLine[] = [];
    for (let i = 0; i < topic.basis_lines.length; i += 1) {
      const raw = topic.basis_lines[i];
      if (!isPlainObject(raw)) return { ok: false, problem: `topic ${topicNum} basis_lines[${i}]: must be an object` };
      const sheet = raw.sheet;
      const side = raw.side;
      if (!Number.isSafeInteger(sheet) || (sheet as number) < 1 || (sheet as number) > SHEETS_PER_TOPIC) {
        return { ok: false, problem: `topic ${topicNum} basis_lines[${i}]: sheet must be 1 to ${SHEETS_PER_TOPIC}` };
      }
      if (!(SIDES as readonly unknown[]).includes(side)) {
        return { ok: false, problem: `topic ${topicNum} basis_lines[${i}]: side must be "a" or "b"` };
      }
      const sideKey = `${sheet}${side}`;
      if (seenSides.has(sideKey)) return { ok: false, problem: `topic ${topicNum}: duplicate reviewed side ${sideKey}` };
      seenSides.add(sideKey);
      if (!Number.isSafeInteger(raw.page)) return { ok: false, problem: `topic ${topicNum} sheet ${sideKey}: page must be a whole number` };
      const role = typeof raw.kind === "string" && Object.hasOwn(ROLE_OF, raw.kind) ? ROLE_OF[raw.kind] : undefined;
      if (!role) return { ok: false, problem: `topic ${topicNum} sheet ${sideKey}: unknown reviewed kind "${String(raw.kind)}"` };
      if (!(LINE_KINDS as readonly unknown[]).includes(raw.basis)) {
        return { ok: false, problem: `topic ${topicNum} sheet ${sideKey}: unknown reviewed basis "${String(raw.basis)}"` };
      }
      if (typeof raw.teaching_step !== "string" || raw.teaching_step.trim() === "") {
        return { ok: false, problem: `topic ${topicNum} sheet ${sideKey}: teaching_step must be non-empty` };
      }
      if (typeof raw.evidence_or_reason !== "string" || raw.evidence_or_reason.trim() === "") {
        return { ok: false, problem: `topic ${topicNum} sheet ${sideKey}: evidence_or_reason must be non-empty` };
      }
      if (!Array.isArray(raw.source_refs) || !raw.source_refs.every((r) => typeof r === "string")) {
        return { ok: false, problem: `topic ${topicNum} sheet ${sideKey}: source_refs must be a list of strings` };
      }
      parsed.push({
        sheet: sheet as number,
        side: side as Side,
        page: raw.page as number,
        role,
        kind: raw.basis as LineKind,
        step: raw.teaching_step,
        cites: raw.source_refs as string[],
        reason: raw.evidence_or_reason,
      });
    }
    if (seenSides.size !== PAGES_PER_TOPIC) {
      return { ok: false, problem: `topic ${topicNum}: reviewed file has ${seenSides.size} unique sides, expected all ${PAGES_PER_TOPIC}` };
    }
    topics.set(topicNum, parsed);
  }
  return { ok: true, topics };
}

// Each difference between the ladder and the reviewed lines of the same topics.
// When `expectedTopics` is given, every expected pilot topic must be present in the reviewed file.
export function compareToReviewed(ladder: Ladder, reviewedValue: unknown, expectedTopics?: readonly number[]): string[] {
  const read = readReviewed(reviewedValue);
  if (!read.ok) return [read.problem];
  const problems: string[] = [];
  if (expectedTopics) {
    for (const wanted of expectedTopics) {
      if (!read.topics.has(wanted)) problems.push(`expected reviewed topic ${wanted} is missing from the reviewed file`);
    }
  }
  for (const [topic, reviewed] of read.topics) {
    const lines = ladder.lines.filter((l) => l.topic === topic);
    if (lines.length !== reviewed.length) problems.push(`topic ${topic}: the ladder has ${lines.length} lines, and the reviewed ladder has ${reviewed.length}`);
    for (const r of reviewed) {
      const line = lines.find((l) => l.sheet === r.sheet && l.side === r.side);
      const place = `topic ${topic} sheet ${r.sheet}${r.side}`;
      if (!line) {
        problems.push(`${place}: the reviewed line is missing`);
        continue;
      }
      const sameCites = line.cites.length === r.cites.length && line.cites.every((c, idx) => c === r.cites[idx]);
      const differs: Array<[string, boolean]> = [
        ["unicaPage", line.unicaPage !== r.page],
        ["role", line.role !== r.role],
        ["kind", line.kind !== r.kind],
        ["step", line.step !== r.step],
        ["cites", !sameCites],
        ["reason", line.reason !== r.reason],
      ];
      for (const [field, changed] of differs) {
        if (changed) problems.push(`${place}: ${field} is not the reviewed ${field}. Keep the line as the founders reviewed it`);
      }
    }
  }
  return problems;
}

// The reviewed lines of one topic as ladder lines, for a person who builds a ladder.
export function linesFromReviewed(reviewedValue: unknown, topic: number, code: string): LadderLine[] {
  const read = readReviewed(reviewedValue);
  if (!read.ok) throw new Error(read.problem);
  const entries = read.topics.get(topic);
  if (!entries) throw new Error(`topic ${topic} is not in the reviewed file`);
  return entries.map((r): LadderLine => ({
    topic,
    code,
    sheet: r.sheet,
    side: r.side,
    unicaPage: r.page,
    role: r.role,
    step: r.step,
    kind: r.kind,
    cites: r.cites,
    sameTopicOnly: true,
    reason: r.reason,
    ...(r.side === "b" && r.kind === "own" ? { hasExample: false as const, dropsScaffold: true as const, reviewPosition: "top_of_page" as const } : {}),
  }));
}
