import type { PlacementResult } from "@/lib/assessment-v2";
import { markAnswerV2 } from "@/lib/assessment-v2-attempt/marking";
import type { AttemptV2AnswerRow, AttemptV2Result } from "@/lib/assessment-v2-attempt/types";
import { factRowName, fillWording, fixedWording, KNOWN_MISTAKES, knownMistake, type FactOperation, type TopicNames } from "@/lib/report-wording";
import type { LadderInput, QuestionAnswer } from "@/lib/workbook-v2-bank/ladder-reader";
import { ladderPosition, topicCodeParts } from "@/lib/workbook-v2-bank/level-names";
import { reportGradeLabel } from "./path";

export interface ReportQuestion {
  id: string;
  prompt: string;
  wrote: string;
  answer: string;
  right: boolean;
  note: string | null;
}

export interface Finding {
  id: string;
  levelId: string | null;
  grade: string | null;
  title: string;
  right: number;
  asked: number;
  caption: string | null;
  note: string | null;
  questions: ReportQuestion[];
}

const FACT_OPS = {
  "+": "addition", "-": "subtraction", "×": "multiplication", "÷": "division",
} satisfies Record<NonNullable<AttemptV2Result["facts"]>["operations"][number]["op"], FactOperation>;

function answerText(boxes: readonly string[], form: QuestionAnswer["form"]): string {
  switch (form) {
    case "number":
    case "collected_polynomial":
    case "complete_factorization": return boxes[0] ?? "";
    case "fraction": return boxes.join("/");
    case "quotient_remainder": return boxes.join(" r ");
    case "solution_pair":
    case "solution_triple": return `(${boxes.join(", ")})`;
    case "mixed_number": return `${boxes[0]} ${boxes[1]}/${boxes[2]}`;
  }
}

/** Resolve only the questions the attempt actually served, from the bank versions it pinned. */
export function reportQuestions(read: LadderInput, answers: readonly AttemptV2AnswerRow[]): Map<string, ReportQuestion[]> {
  const prompts = new Map(read.ladder.flatMap((level) => level.groups.flatMap((group) =>
    group.topics.flatMap((topic) => topic.questions.map(({ id, prompt }) => [id, prompt] as const)))));
  const byTopic = new Map<string, ReportQuestion[]>();
  for (const stored of answers) {
    const key = read.answers[stored.questionId];
    const prompt = prompts.get(stored.questionId);
    if (!key || !prompt || key.levelId !== stored.levelId || key.topicId !== stored.topicId) {
      throw new Error("A question in this report is missing from its pinned snapshot.");
    }
    const questions = byTopic.get(stored.topicId) ?? [];
    const addedRemainder = key.form === "number" && stored.boxes.length === 2;
    const form = addedRemainder ? "quotient_remainder" : key.form;
    const wrote = answerText(stored.boxes, form);
    const answer = answerText(addedRemainder ? [...key.boxes, "0"] : key.boxes, form);
    const mistake = !stored.right && knownMistake(prompt, wrote, answer);
    const mixed = key.form === "mixed_number" ? markAnswerV2(stored.boxes, key) : null;
    const canSimplify = key.form === "mixed_number" && key.lowestTerms && mixed?.ok && mixed.valueRight && !mixed.formRight;
    questions.push({
      id: String(stored.position), prompt, wrote, answer, right: stored.right,
      note: canSimplify ? "The value is right. The fraction can still be simplified."
        : mistake ? fillWording(KNOWN_MISTAKES[mistake].detail, { wrote }) : null,
    });
    byTopic.set(stored.topicId, questions);
  }
  return byTopic;
}

function aboveStart(topicId: string, start: PlacementResult["start"]): boolean {
  const topic = topicCodeParts(topicId);
  const first = topicCodeParts(start?.topicId);
  if (!topic || !first) return false;
  const level = ladderPosition(topic.levelName) ?? 0;
  const startLevel = ladderPosition(first.levelName) ?? 0;
  return level > startLevel || (level === startLevel && topic.topic > first.topic);
}

export function reportFindings(
  result: AttemptV2Result, names: TopicNames, questions: ReadonlyMap<string, ReportQuestion[]>, onMissingTopic: () => void,
) {
  const strong: Finding[] = [];
  const work: Finding[] = [];
  const later = new Map<string, Finding[]>();
  const full: Finding[] = [];
  const seenMistakes = new Set<string>();
  for (const item of result.facts?.operations ?? []) {
    const answered = result.facts?.answers.filter((answer) => answer.op === item.op && answer.response !== "") ?? [];
    if (answered.length === 0) continue;
    const operation = FACT_OPS[item.op];
    const row: Finding = {
      id: operation, levelId: null, grade: null, title: factRowName(operation).label,
      right: item.correct, asked: answered.length,
      caption: fillWording("found.right", { r: item.correct, a: answered.length }),
      note: item.tablesMissed?.length && operation === "multiplication" ? fillWording("found.noteMultiplying", { by: item.tablesMissed })
        : item.tablesMissed?.length && operation === "division" ? fillWording("found.noteDividing", { by: item.tablesMissed })
        : item.line === "slow" && (operation === "multiplication" || operation === "division") ? fixedWording("found.noteSlower") : null,
      questions: answered.map((fact) => ({
        id: fact.factId, prompt: `${fact.a} ${fact.op} ${fact.b}`, wrote: fact.response, answer: String(fact.answer), right: fact.correct, note: null,
      })),
    };
    full.push(row);
    // The facts line decides the column: secure is a strength; gaps and slow are work; too few answers stay in the full list only.
    if (item.line === "secure") strong.push(row);
    else if (item.line === "gaps" || item.line === "slow") work.push(row);
  }
  for (const topic of result.topicStates) {
    if (!topic.answers.length) continue;
    const title = names.name(topic.topicId);
    if (!title) {
      onMissingTopic();
      continue;
    }
    const parts = topicCodeParts(topic.topicId);
    const right = topic.answers.filter(Boolean).length;
    const asked = topic.answers.length;
    const row: Finding = {
      id: topic.topicId, levelId: topic.levelId, grade: parts ? reportGradeLabel(parts.levelName) : null,
      title: title.label, right, asked, caption: fillWording("found.right", { r: right, a: asked }),
      note: null, questions: questions.get(topic.topicId) ?? [],
    };
    if (aboveStart(topic.topicId, result.start)) {
      const rows = later.get(topic.levelId) ?? [];
      rows.push(row);
      later.set(topic.levelId, rows);
      continue;
    }
    full.push(row);
    if (right === asked) strong.push(row);
    else if (topic.verdict !== true) {
      const sample = row.questions.find((question) => question.note);
      const mistake = sample && knownMistake(sample.prompt, sample.wrote, sample.answer);
      if (mistake) {
        const copy = KNOWN_MISTAKES[mistake];
        row.note = fixedWording(seenMistakes.has(mistake) ? copy.noteAgain : copy.note);
        seenMistakes.add(mistake);
      }
      work.push(row);
    }
  }
  return { strong, work, full, later };
}
