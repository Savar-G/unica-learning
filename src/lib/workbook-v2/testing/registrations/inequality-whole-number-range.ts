import type { Answer } from "../../contract";
import { FULL_WIDTH_WIDE_ANSWER } from "../../contract";
import { TEMPLATES } from "../../layout/templates";
import { expressionIn, line, said } from "../fraction-facts";
import { choiceLimit, rangeLimit, type ShapeRegistration } from "../shape-registration";

const modes = ["open", "include-first", "include-last", "empty"] as const;
type Mode = typeof modes[number];
const range = (min: number, max = min) => ({ min, max });
const limits = { mode: "any", start: range(-1, 5) };
function fact(mode: Mode, start: number) {
  const text = mode === "empty" ? `x<${start} and x>=${start}` :
    `x>${mode === "include-first" ? "=" : ""}${start} and x<${mode === "include-last" ? "=" : ""}${start + 4}`;
  const offsets = mode === "open" ? [1, 2, 3] : mode === "include-first" ? [0, 1, 2, 3] :
    mode === "include-last" ? [1, 2, 3, 4] : [];
  const value = offsets.map(offset => start + offset).filter(n => n >= 0).join(", ") || "none";
  const answer: Answer = { parts: [{ kind: "whole-number-set", name: "answer", value }] };
  return {
    text, features: { mode, start }, widths: { answer: value.length }, answer,
    steps: [said("Check each whole number against both bounds."), said(value)],
  };
}

const entries = modes.flatMap(mode => Array.from({ length: 7 }, (_, i) => ({ mode, start: i - 1 })).filter(q => q.mode !== "include-first" || q.start >= 0).map(q => fact(q.mode, q.start)));
const example = fact("open", -1);
export const wholeNumberRangeFacts: ShapeRegistration = {
  id: "inequality.whole-number-range",
  working: "whole-number-range",
  templates: new Map([[FULL_WIDTH_WIDE_ANSWER, TEMPLATES.get(FULL_WIDTH_WIDE_ANSWER)!]]),
  limits: { mode: choiceLimit(modes, "any"), start: rangeLimit(-1, 5) },
  space: entries.map(entry => line(entry.text)),
  read: rows => entries.find(entry => entry.text === expressionIn(rows)) ?? null,
  cases: [{ name: "whole-number lists and no solution", limits }],
  smallSpaces: [{ name: "strict bounds", limits: { mode: "open", start: range(-1, 0) }, questions: [line(example.text), line(fact("open", 0).text)] }],
  witnesses: [
    { limit: "mode", limits: { ...limits, mode: "open" }, inside: line(example.text), outside: line(fact("empty", -1).text) },
    { limit: "start", limits: { ...limits, start: range(-1, 3) }, inside: line(example.text), outside: line(fact("open", 4).text) },
  ],
  harder: [{ name: "recognize no common whole number", easier: line(example.text), harder: line(fact("empty", 2).text) }],
  examples: [{ name: "include zero", rows: line(example.text), answer: example.answer, steps: example.steps }],
  refusedRows: [{ name: "wrong width", rows: line("x>-1 and x<4") }],
  refusedLimits: [{ name: "lower bound outside the pool", raw: { ...limits, start: range(-2, 1) }, problem: "start must be from -1 to 5" }],
};
