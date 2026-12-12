import { rngFor } from "./rng";
import type { Level, Province, Question, TaggedProvince, Template } from "./types";

/** "Another province" is scored against BC (D-083). */
export const scoredAgainst = (province: Province): TaggedProvince => (province === "other" ? "BC" : province);

/** The template's level for a child in this province: that province's grade tag, else BC's. */
export const levelFor = (template: Template, province: Province): Level =>
  template.grades[scoredAgainst(province)] ?? template.grades.BC;

/**
 * Fills a template with numbers from the seed. The same template, seed and province always give the same question.
 * Used by the session, and by the offline template checker (#74).
 */
export function fillTemplate(template: Template, seed: number, province: Province = "BC", id = template.id): Question {
  const rng = rngFor(seed, `fill:${id}`);
  const filled = template.fill(rng);
  return {
    id,
    templateId: template.id,
    level: levelFor(template, province),
    strand: template.strand,
    format: template.format,
    whiteboard: template.whiteboard,
    prompt: filled.prompt,
    readAloud: filled.readAloud,
    choices: template.format === "choice" ? rng.shuffle([filled.answer, ...filled.wrong.map((w) => w.value)]) : undefined,
    ...(filled.say ? { say: filled.say } : {}),
    ...(filled.figure ? { figure: filled.figure } : {}),
    values: filled.values,
    answer: filled.answer,
    wrong: filled.wrong,
  };
}

/** Two questions with this key look the same to the child. */
// A drawn figure (#79) is part of the question: two bar graphs with the same words are different questions.
export const sameQuestion = (q: Question) => `${q.prompt}|${[...(q.choices ?? [])].sort().join("|")}|${q.figure ? JSON.stringify(q.figure) : ""}`;

/**
 * D-145: the optional extra round (#190, D-116) is removed, and migration drop_extra_round_data deleted its answers,
 * serves and stored parts. Its question ids were x-0, x-1 and so on (the main test's are s1-, up-, stay- and down-).
 * One stored learner profile still names such questions (probed 2026-11-11), so the reads of stored learner profiles
 * leave them out with this rule.
 */
export const fromRemovedRound = (questionId: string): boolean => questionId.startsWith("x-");
