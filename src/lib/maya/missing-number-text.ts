import type { MissingNumberStep } from "@/lib/question-package";

type Frame = Extract<MissingNumberStep, { kind: "missing-frame" }>;
type Zeros = Extract<MissingNumberStep, { kind: "drop-zeros" }>;
type Trial = Extract<MissingNumberStep, { kind: "try-factor" }>;

export const printedEquation = (f: Pick<Frame, "sign" | "known" | "unknownFirst" | "total">): string =>
  f.unknownFirst ? `? ${f.sign} ${f.known} = ${f.total}` : `${f.known} ${f.sign} ? = ${f.total}`;

export const inverseText = (f: Pick<Frame, "inverse" | "from" | "by">): string => `${f.from} ${f.inverse} ${f.by}`;

export const zerosText = (n: number): string => `${n} ${n === 1 ? "zero" : "zeros"}`;

export const reducedText = (z: Pick<Zeros, "toFrom" | "toBy">): string => `${z.toFrom} ÷ ${z.toBy}`;

export const tryProduct = (t: Trial, value: number): number | null => t.tries.find((x) => x.value === value)?.product ?? null;

export function tryText(t: Trial, value: number): string | null {
  const product = tryProduct(t, value);
  if (product === null) return null;
  const how = product > t.total ? `That is more than ${t.total}.` : product < t.total ? `That is less than ${t.total}.` : "That is it.";
  return `${t.factor} × ${value} = ${product}. ${how}`;
}

export function bracketText(t: Trial): string {
  return tryText(t, t.value > 1 ? t.value - 1 : t.value + 1) ?? "";
}

export function missingStepText(step: MissingNumberStep): string {
  switch (step.kind) {
    case "missing-frame":
      return `To find the missing number, work out ${inverseText(step)}.`;
    case "drop-zeros":
      return `Take the zeros of ${step.by} off both numbers. ${step.from} ÷ ${step.by} is the same as ${reducedText(step)}.`;
    case "try-factor":
      return `Try ${step.value}. ${step.factor} × ${step.value} = ${step.total}. So the missing number is ${step.value}.`;
  }
}
