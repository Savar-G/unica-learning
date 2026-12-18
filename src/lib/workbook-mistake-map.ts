import type { MISCONCEPTIONS } from "@/lib/assessment/misconceptions";
import type { SamMistake } from "@/lib/workbook-book";
import type { Operation } from "@/lib/question-package";

const MISTAKE_MAP = {
  O3: "forgot-carry",
  "carry-dropped": "forgot-carry",
  O1: "smaller-from-larger",
  O2: "smaller-from-larger",
  "smaller-from-larger": "smaller-from-larger",
  "regroup-forget": "regroup-not-taken",
  "count-start": "wrong-start",
  operation: "wrong-operation",
  "operation-swap": "wrong-operation",
  "digit-reversal": "swapped-digits",
  "difference-as-sum": "wrong-operation",
  "fee-sign": "wrong-operation",
} as const satisfies Partial<Record<keyof typeof MISCONCEPTIONS, SamMistake>>;

export function samMistakeFor(misconception: string, operation?: Operation | null): SamMistake | null {
  if (misconception === "difference-as-sum" || misconception === "fee-sign") {
    if (operation?.kind !== "subtract" || operation.operands.length !== 2) return null;
    const [a, b] = operation.operands;
    if (typeof a !== "number" || typeof b !== "number" || !Number.isSafeInteger(a) || !Number.isSafeInteger(b) || !Number.isSafeInteger(a + b) || a < b || b <= 0) return null;
  }
  return Object.hasOwn(MISTAKE_MAP, misconception)
    ? MISTAKE_MAP[misconception as keyof typeof MISTAKE_MAP]
    : null;
}
