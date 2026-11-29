import { isPlainObject } from "@/lib/reference-record/validate-parts";
import type { Ladder, LadderLine, LineKind, LineRole } from "./types";

// A ladder that the founders reviewed before (the topic pilot). Its lines must stay as they were reviewed.
// Its kinds name the role, and its basis names the kind of each line.
const ROLE_OF: Readonly<Record<string, LineRole>> = { example: "example", arithmetic: "practice", "word-reserved": "word" };

interface ReviewedLine {
  sheet: number;
  side: string;
  page: number;
  role: LineRole | undefined;
  kind: LineKind;
  step: string;
  cites: string[];
  reason: string;
}

function readReviewed(value: unknown): { ok: true; topics: Map<number, ReviewedLine[]> } | { ok: false; problem: string } {
  const topics = new Map<number, ReviewedLine[]>();
  if (!isPlainObject(value) || !Array.isArray(value.topics)) return { ok: false, problem: "the reviewed file must have a list of topics" };
  for (const topic of value.topics) {
    if (!isPlainObject(topic) || !Number.isSafeInteger(topic.topic) || !Array.isArray(topic.basis_lines)) {
      return { ok: false, problem: "each reviewed topic must have a topic number and basis_lines" };
    }
    topics.set(
      topic.topic as number,
      topic.basis_lines.map((raw: unknown) => {
        const l = isPlainObject(raw) ? raw : {};
        return {
          sheet: l.sheet as number,
          side: l.side as string,
          page: l.page as number,
          role: typeof l.kind === "string" && Object.hasOwn(ROLE_OF, l.kind) ? ROLE_OF[l.kind] : undefined,
          kind: l.basis as LineKind,
          step: l.teaching_step as string,
          cites: Array.isArray(l.source_refs) ? (l.source_refs as string[]) : [],
          reason: l.evidence_or_reason as string,
        };
      }),
    );
  }
  return { ok: true, topics };
}

// Each difference between the ladder and the reviewed lines of the same topics.
export function compareToReviewed(ladder: Ladder, reviewedValue: unknown): string[] {
  const read = readReviewed(reviewedValue);
  if (!read.ok) return [read.problem];
  const problems: string[] = [];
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
      const differs: Array<[string, unknown, unknown]> = [
        ["unicaPage", line.unicaPage, r.page],
        ["role", line.role, r.role],
        ["kind", line.kind, r.kind],
        ["step", line.step, r.step],
        ["cites", line.cites.join(), r.cites.join()],
        ["reason", line.reason, r.reason],
      ];
      for (const [field, have, want] of differs) {
        if (have !== want) problems.push(`${place}: ${field} is not the reviewed ${field}. Keep the line as the founders reviewed it`);
      }
    }
  }
  return problems;
}

// The reviewed lines of one topic as ladder lines, for a person who builds a ladder.
export function linesFromReviewed(reviewedValue: unknown, topic: number, code: string): LadderLine[] {
  const read = readReviewed(reviewedValue);
  if (!read.ok) throw new Error(read.problem);
  return (read.topics.get(topic) ?? []).map((r): LadderLine => ({
    topic,
    code,
    sheet: r.sheet,
    side: r.side as LadderLine["side"],
    unicaPage: r.page,
    role: r.role ?? "practice",
    step: r.step,
    kind: r.kind,
    cites: r.cites,
    sameTopicOnly: true,
    reason: r.reason,
    ...(r.side === "b" && r.kind === "own" ? { hasExample: false as const, dropsScaffold: true as const, reviewPosition: "top_of_page" as const } : {}),
  }));
}
