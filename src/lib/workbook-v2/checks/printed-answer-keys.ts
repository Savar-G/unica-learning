import { collectExpression } from "../shapes/collect-expression";
import { improperOf, valueOf } from "../shapes/fraction-read";

export function printedNumericAnswer(value: string) {
  const math = value.trim().replace(/[−–]/g, "-").replace(/ *[/⁄∕] */g, "/")
    .replace(/^\+\s*(?=[\d.])/, "").replace(/^\.(?=\d)/, "0.").replace(/^-\s*\.(?=\d)/, "-0.");
  return valueOf(math);
}

export function printedValue(value: string): string {
  const exact = printedNumericAnswer(value);
  if (exact) return improperOf(exact);
  const math = value.trim().replace(/[−–]/g, "-").replace(/[⁄∕]/g, "/");
  return collectExpression(math) ?? math.replace(/\s+/g, "");
}

export function printedAnswerKey(answers: readonly string[]): string | undefined {
  if (answers.length > 0) return JSON.stringify(answers.map(printedValue));
}

export function faceAnswerProblems(rows: readonly { id: string; answers: readonly string[] }[]) {
  const seen = new Map<string, string[]>();
  const integers = new Set<bigint>();
  const problems: { rule: string; detail: string }[] = [];
  for (const { id, answers } of rows) {
    const key = printedAnswerKey(answers);
    if (key === undefined) continue;
    const exact = answers.length === 1 ? printedNumericAnswer(answers[0]) : null;
    if (exact?.bottom === BigInt(1)) integers.add(exact.top);
    const previous = seen.get(key) ?? [];
    if (previous.length > 0) problems.push({
      rule: "duplicate-answer", detail: `${previous.join(", ")} and ${id}: duplicate-answer (${answers.join(", ")})`,
    });
    seen.set(key, [...previous, id]);
  }
  for (const start of integers) {
    if (integers.has(start - BigInt(1))) continue;
    let end = start;
    while (integers.has(end + BigInt(1))) end += BigInt(1);
    if (end - start >= BigInt(3)) problems.push({ rule: "answer-run", detail: `answer-run (${start} through ${end})` });
  }
  return problems;
}
