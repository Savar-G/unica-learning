import { isPlainObject } from "@/lib/reference-record/validate-parts";
import type { LevelInputs } from "./level";
import type { PriorReviewSkip, WorkedExampleApproval, WorkedExampleDecisions } from "./types";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function isConfirmationDate(value: unknown): value is string {
  if (typeof value !== "string" || !DATE.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(`${value}T`);
}

export function checkWorkedExamples(
  value: unknown,
  { key, methods }: LevelInputs,
  reviewTopics: readonly number[],
): { ok: true; decisions: WorkedExampleDecisions } | { ok: false; problems: string[] } {
  if (!isPlainObject(value) || value.kind !== "level_worked_examples" || !Array.isArray(value.examples)) {
    return { ok: false, problems: ['expected kind "level_worked_examples" and a list of approved examples'] };
  }
  if (value.unicaLevel !== key.unicaLevel) return { ok: false, problems: [`expected Unica level ${key.unicaLevel}`] };

  const examples: WorkedExampleApproval[] = [];
  const problems: string[] = [];
  const entries: unknown[] = value.examples;
  for (const [index, entry] of entries.entries()) {
    const at = `examples[${index}]`;
    if (!isPlainObject(entry)) {
      problems.push(`${at}: expected an approved example object`);
      continue;
    }
    const { id, topic, step, approvedOn } = entry;
    const method = methods.find((record) => record.topic === topic);
    if (typeof topic !== "number" || !method || typeof step !== "string" ||
      !method.evidence.steps.some((candidate) => candidate.id === step && candidate.features !== "not_stated")) {
      problems.push(`${at}: expected a known topic and step from the method records`);
    } else if (typeof id !== "string" || !id.startsWith(`${key.unicaLevel}-${topic}.`) || !/^\d+-\d+\.\d+$/.test(id)) {
      problems.push(`${at}: expected an example ID for that topic`);
    } else if (typeof approvedOn !== "string" || !DATE.test(approvedOn)) {
      problems.push(`${at}: expected an approval date (YYYY-MM-DD)`);
    } else if (examples.some((example) => example.id === id || (example.topic === topic && example.step === step))) {
      problems.push(`${at}: duplicate example ID or topic and step`);
    } else {
      examples.push({ id, topic, step, approvedOn });
    }
  }
  const skip: unknown = value.priorReviewSkip;
  let priorReviewSkip: PriorReviewSkip | undefined;
  if (skip !== undefined) {
    if (!isPlainObject(skip) || !isConfirmationDate(skip.confirmedOn) ||
      !Array.isArray(skip.steps) || skip.steps.length === 0) {
      problems.push("priorReviewSkip: expected a confirmation date (YYYY-MM-DD) and a non-empty list of steps");
    } else {
      priorReviewSkip = { confirmedOn: skip.confirmedOn, steps: [] };
      const steps: unknown[] = skip.steps;
      for (const [index, entry] of steps.entries()) {
        const at = `priorReviewSkip.steps[${index}]`;
        if (!isPlainObject(entry) || typeof entry.topic !== "number" || typeof entry.step !== "string") {
          problems.push(`${at}: expected a topic and step`);
          continue;
        }
        const { topic, step } = entry;
        const method = methods.find((record) => record.topic === topic);
        if (!reviewTopics.includes(topic) || !method?.evidence.gaps.some((candidate) => candidate.step === step && candidate.kind === "no_method")) {
          problems.push(`${at}: expected a worked-example gap in a prior-level review topic`);
        } else if (approvedFor(examples, topic, step)) {
          problems.push(`${at}: this step already has an approved worked example`);
        } else if (priorReviewSkip.steps.some((candidate) => candidate.topic === topic && candidate.step === step)) {
          problems.push(`${at}: duplicate topic and step`);
        } else {
          priorReviewSkip.steps.push({ topic, step });
        }
      }
    }
  }
  return problems.length > 0
    ? { ok: false, problems }
    : { ok: true, decisions: { examples, ...(priorReviewSkip ? { priorReviewSkip } : {}) } };
}

export function approvedFor(
  examples: readonly WorkedExampleApproval[],
  topic: number,
  step: string,
): WorkedExampleApproval | undefined {
  return examples.find((example) => example.topic === topic && example.step === step);
}
