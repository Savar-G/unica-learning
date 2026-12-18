import { operationResult, type Operation, type QuestionPackage } from "@/lib/question-package";
import type { Claim } from "./claim";
import { readTopicQuestion, type TopicReading } from "./topic-claims";

type ClaimReading = Extract<TopicReading, { topic: "scale" | "money" | "minute-hand" | "marbles" | "area" }>;
const CLAIM_TOPICS: readonly string[] = ["scale", "money", "minute-hand", "marbles", "area"];

function moneyOperation(reading: ClaimReading): Operation | null {
  if (reading.topic !== "money") return null;
  const m = /^(\d+) × 20 \+ (\d+) × 0\.25$/.exec(reading.work.kind === "evaluate" ? reading.work.operands[0] : "");
  if (!m) return null;
  return { kind: "decimal-add", operands: [Number(m[1]) * 20, (Number(m[2]) * 25) / 100] };
}

export function claimOperation(reading: ClaimReading): Operation | null {
  if (reading.topic === "money") return moneyOperation(reading);
  if (reading.topic === "area") return reading.work[0];
  return reading.work;
}

export const resultOf = (op: Operation): number | null => {
  const v = operationResult(op);
  return v.type === "number" ? v.value : null;
};

export function claimReading(pkg: QuestionPackage): ClaimReading | null {
  const reading = readTopicQuestion({ ...pkg, operation: null, answer: null, steps: [], wrongAnswers: [], easierExample: null });
  return reading && CLAIM_TOPICS.includes(reading.topic) ? (reading as ClaimReading) : null;
}

export function partsClaim(pkg: QuestionPackage): boolean {
  const reading = claimReading(pkg);
  return !!reading && (reading.topic === "scale" || reading.topic === "money" || reading.topic === "minute-hand") && topicClaim(pkg) !== null;
}

function sideOf(reading: ClaimReading): { shown: number; relation: Claim["relation"] } | null {
  if (reading.topic === "marbles") return { shown: reading.left, relation: "less" };
  if (reading.topic === "area") {
    const other = resultOf(reading.work[1]);
    return other === null ? null : { shown: other, relation: "greater" };
  }
  return { shown: reading.claimed, relation: "equal" };
}

export function topicClaim(pkg: QuestionPackage): Claim | null {
  const reading = claimReading(pkg);
  if (!reading) return null;
  const operation = claimOperation(reading);
  if (!operation || !pkg.operation || JSON.stringify(operation) !== JSON.stringify(pkg.operation)) return null;
  const value = resultOf(operation);
  const side = sideOf(reading);
  if (value === null || !side) return null;
  const holds = side.relation === "equal" ? Math.round(value * 100) === Math.round(side.shown * 100)
    : side.relation === "greater" ? value > side.shown : value < side.shown;
  if ((holds ? "true" : "false") !== reading.answer) return null;
  return { choices: ["true", "false"], relation: side.relation, operation, value, shown: side.shown, holds, word: holds ? "true" : "false", other: holds ? "false" : "true" };
}
