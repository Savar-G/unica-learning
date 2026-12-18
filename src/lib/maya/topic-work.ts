import { equivalent, type Operation } from "@/lib/question-package";
import { partProblems } from "./evaluate";
import { plainNumber, wholeTurn } from "./numbers";

const PART_WORDS: Partial<Record<Operation["kind"], { words: string; swap: boolean }>> = {
  add: { words: "plus|and|\\+", swap: true },
  subtract: { words: "minus|take away|−|-", swap: false },
  multiply: { words: "times|x|×|multiplied by", swap: true },
  divide: { words: "divided by|÷", swap: false },
};

function partSaid(text: string, operation: Operation): boolean {
  const body = wholeTurn(text);
  if (body === null) return false;
  return partProblems(operation).some((part) => {
    const op = PART_WORDS[part.operation.kind];
    if (!op || part.answer.type !== "number") return false;
    const m = new RegExp(`^(.+?)\\s+(?:${op.words})\\s+(.+?)\\s+(?:is|equals|makes|make|=)\\s+(.+)$`).exec(body);
    if (!m) return false;
    const [a, b, v] = [m[1], m[2], m[3]].map(plainNumber);
    const [x, y] = part.operation.operands as number[];
    const same = (p: number | null, q: number) => p !== null && equivalent({ type: "number", value: p }, { type: "number", value: q });
    return same(v, part.answer.value) && ((same(a, x) && same(b, y)) || (op.swap && same(a, y) && same(b, x)));
  });
}

export function topicOwnWork(text: string, operation: Operation, own: (piece: string) => boolean): boolean {
  const piece = (t: string) => partSaid(t, operation) || own(t);
  if (operation.kind === "evaluate" && partSaid(text, operation)) return true;
  const pieces = text.split(/,?\s+and\s+/i).map((t) => t.trim());
  return pieces.length > 1 && pieces.every((t) => t !== "" && piece(t));
}
