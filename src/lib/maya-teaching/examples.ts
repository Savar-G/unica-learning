import { heldReason, speechWords, TEACHABLE_KINDS } from "@/lib/maya";
import { packageLines, type LineOffer } from "@/lib/maya/lines";
import type { AnswerValue, OperationLimits, Operation, OperationPackage, QuestionPackage } from "@/lib/question-package";
import { withTeachingOperation } from "@/lib/workbook-maya-operation";
import { TEACHING_SOURCE } from "./limits";

const STRICTEST_TURN = 25;

const smaller = (n: number) => (n >= 10 ? Math.floor(n / 10) : n);

function nudged(n: number): number {
  const s = String(n);
  const at = s.search(/[1-9]0*$/);
  if (at < 0) return n;
  const d = Number(s[at]);
  return Number(`${s.slice(0, at)}${d > 1 ? d - 1 : d + 1}${s.slice(at + 1)}`);
}

export function shapedExamples(operation: Operation): Operation[] {
  const seen = new Set<string>();
  const fresh = (op: Operation) => { const key = JSON.stringify(op.operands); return !seen.has(key) && seen.add(key); };
  if (operation.kind === "evaluate") {
    if (operation.values !== undefined) return [];
    const out: Operation[] = [];
    const scale = (e: string, f: (n: number) => number) => e.replace(/\d+/g, (d) => String(f(Number(d))));
    seen.add(JSON.stringify(operation.operands));
    for (let e = operation.operands[0], next = scale(e, smaller); next !== e; e = next, next = scale(e, smaller)) {
      for (const candidate of [next, next.replace(/\d+/, (d) => String(nudged(Number(d)))), scale(next, nudged)]) {
        const op: Operation = { kind: "evaluate", operands: [candidate] };
        if (fresh(op)) out.push(op);
      }
    }
    return out;
  }
  if (operation.kind !== "add" && operation.kind !== "subtract" && operation.kind !== "multiply") return [];
  const [a, b] = operation.operands;
  seen.add(JSON.stringify([a, b]));
  const pairs: [number, number][] = [];
  for (let [x, y] = [smaller(a), smaller(b)]; ; [x, y] = [smaller(x), smaller(y)]) {
    pairs.push([x, y], [nudged(x), y], [x, nudged(y)], [nudged(x), nudged(y)]);
    if (x < 10 && y < 10) break;
  }
  if (a < 10 && b < 10) pairs.push([a - 1, b], [a, b - 1]);
  return pairs.filter(([x, y]) => x >= 1 && y >= 1).map(([x, y]) => ({ kind: operation.kind, operands: [x, y] }) as Operation).filter(fresh);
}

export function givesAway(question: AnswerValue, example: AnswerValue): boolean {
  if (question.type !== "number" || example.type !== "number") return false;
  return String(Math.abs(question.value)).startsWith(String(Math.abs(example.value)));
}

const fewestWords = (offers: LineOffer[]) => Math.min(...offers.flatMap((o) => o.texts).map(speechWords));

function exampleSpeakable(p: OperationPackage): boolean {
  const lines = packageLines(p);
  return fewestWords(lines.exampleIntro()) <= STRICTEST_TURN && p.easierExample.steps.every((s) => fewestWords(lines.exampleStep(s.id)) <= STRICTEST_TURN);
}

export function withShapedExample(printed: QuestionPackage, operation: Operation, answer: AnswerValue, limits: OperationLimits): QuestionPackage | null {
  for (const example of shapedExamples(operation)) {
    const made = withTeachingOperation(printed, operation, answer, { source: TEACHING_SOURCE, limits, examples: [example] });
    if (!made?.operation || !made.easierExample || givesAway(answer, made.easierExample.answer)) continue;
    if (!TEACHABLE_KINDS.includes(operation.kind)) return made;
    if (heldReason(made) === null && exampleSpeakable(made as OperationPackage)) return made;
  }
  return null;
}
