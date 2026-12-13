import { createElement, type ReactNode } from "react";
import { sup } from "@/lib/assessment/bank/grades-6-7/helpers";

const showPowers = (text: string) => text.replace(/\^(\d+)/g, (_, exponent: string) => sup(Number(exponent)));
const number = (value: string) => createElement("mn", null, value);

/** Typeset bank notation without rewriting the prompt or the saved answer. */
export function PlacementMath({ text }: { text: string }) {
  // A printed root may contain a grouped base such as (-2)^2 or a fraction such as 9/16.
  const roots = text.matchAll(/(?:(\d+)\/)?(?:\bsqrt|√)\(((?:[^()]|\([^()]*\))+)\)/g);
  const parts: ReactNode[] = [];
  let start = 0;
  for (const match of roots) {
    const [printed, numerator, radicand] = match;
    const at = match.index;
    parts.push(showPowers(text.slice(start, at)));
    const fraction = /^(\d+)\/(\d+)$/.exec(radicand);
    const body = fraction
      ? createElement("mfrac", null, number(fraction[1]), number(fraction[2]))
      : createElement("mtext", null, showPowers(radicand));
    const root = createElement("msqrt", null, body);
    parts.push(createElement("math", { key: at, style: { fontSize: "inherit", letterSpacing: "normal" } },
      numerator ? createElement("mfrac", null, number(numerator), root) : root));
    start = at + printed.length;
  }
  parts.push(showPowers(text.slice(start)));
  return parts;
}
