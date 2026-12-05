import { isPlainObject } from "@/lib/reference-record/validate-parts";
import type { LevelInputs } from "./level";
import type { WorkedExampleApproval } from "./types";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function checkWorkedExamples(
  value: unknown,
  { key, methods }: LevelInputs,
): { ok: true; examples: WorkedExampleApproval[] } | { ok: false; problems: string[] } {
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
  return problems.length > 0 ? { ok: false, problems } : { ok: true, examples };
}

export function approvedFor(
  examples: readonly WorkedExampleApproval[],
  topic: number,
  step: string,
): WorkedExampleApproval | undefined {
  return examples.find((example) => example.topic === topic && example.step === step);
}
