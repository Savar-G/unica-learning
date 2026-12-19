import { rngFor } from "./rng";
import type { Level, Province, Question, TaggedProvince, Template } from "./types";

export const scoredAgainst = (province: Province): TaggedProvince => (province === "other" ? "BC" : province);

export const levelFor = (template: Template, province: Province): Level =>
  template.grades[scoredAgainst(province)] ?? template.grades.BC;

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

export const sameQuestion = (q: Question) => `${q.prompt}|${[...(q.choices ?? [])].sort().join("|")}|${q.figure ? JSON.stringify(q.figure) : ""}`;

export const fromRemovedRound = (questionId: string): boolean => questionId.startsWith("x-");
