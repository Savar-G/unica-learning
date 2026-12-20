import { readLevel9Root } from "../level-9-roots";
import { isRecord } from "../shapes/shape";

type Format = "whole" | "root" | "pair" | "lower" | "higher" | "square-check";
type PairNames = readonly [string, string];
interface NumericTask { type: Format; formulas: string[]; labels?: PairNames }
interface AreaTerm { left: [number, string]; right: [number, string]; sign: 1 | -1 }
interface AreaTask { type: "area"; variable: string; terms: AreaTerm[] }
export interface ComposedStory { composed: NumericTask | AreaTask }

const formats = ["whole", "root", "pair", "lower", "higher", "square-check"] as const;
export const SLOT_REFERENCE = /\$([a-z][a-z0-9-]*)/g;

function formula(raw: unknown, slots: readonly string[]): raw is string {
  if (typeof raw !== "string" || raw.length < 1 || raw.length > 160) return false;
  const references = [...raw.matchAll(SLOT_REFERENCE)];
  return references.every(([, name]) => slots.includes(name)) &&
    /^[\d+*/^(){}\s-]+$/.test(raw.replace(SLOT_REFERENCE, "1").replaceAll("sqrt", ""));
}
function side(raw: unknown, slots: readonly string[]): raw is AreaTerm["left"] {
  return Array.isArray(raw) && raw.length === 2 && Number.isInteger(raw[0]) && Math.abs(raw[0]) <= 4 && formula(raw[1], slots);
}

export function readComposedStory(raw: unknown, slots: readonly string[]): ComposedStory | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 1 || !isRecord(raw.composed)) return null;
  const task = raw.composed;
  if (task.type === "area") {
    const { variable, terms } = task;
    if (Object.keys(task).length !== 3 || typeof variable !== "string" || !/^[a-z]$/.test(variable) ||
      !Array.isArray(terms) || terms.length < 1 || terms.length > 3) return null;
    const parsed: AreaTerm[] = [];
    for (const term of terms) {
      if (!isRecord(term) || Object.keys(term).length !== 3 ||
        (term.sign !== 1 && term.sign !== -1) || !side(term.left, slots) || !side(term.right, slots)) return null;
      parsed.push({ sign: term.sign, left: term.left, right: term.right });
    }
    return { composed: { type: "area", variable, terms: parsed } };
  }
  if (!(formats as readonly unknown[]).includes(task.type) || !Array.isArray(task.formulas)) return null;
  const type = task.type as Format;
  const count = type === "root" || type === "whole" ? 1 : 2;
  if (task.formulas.length !== count || !task.formulas.every(value => formula(value, slots))) return null;
  const compares = type === "lower" || type === "higher" || type === "square-check";
  if (Object.keys(task).length !== (compares ? 3 : 2)) return null;
  if (compares) {
    const { labels } = task;
    if (!Array.isArray(labels) || labels.length !== 2 || labels[0] === labels[1] ||
      labels.some(label => typeof label !== "string" || !/^[A-Za-z]+(?: [A-Za-z])?$/.test(label) || label.length > 12)) return null;
    return { composed: { type, formulas: task.formulas, labels: [labels[0], labels[1]] } };
  }
  return { composed: { type, formulas: task.formulas } };
}

const numberForm = /^-?(?:0|[1-9]\d*)(?:\/[1-9]\d*)?$/;

function valueOf(formula: string, values: Readonly<Record<string, number>>) {
  if ([...formula.matchAll(SLOT_REFERENCE)].some(([, name]) => !Object.hasOwn(values, name))) return null;
  let expression = formula.replace(SLOT_REFERENCE, (_token, name: string) => String(values[name])).replace(/\s/g, "");
  for (let i = 0; i < 6 && expression.includes("{"); i++) {
    expression = expression.replace(/sqrt\{([^{}]+)\}/g, (raw, content: string) => {
      const result = readLevel9Root(content);
      return result && /^\d+(?:\/[1-9]\d*)?$/.test(result.value) ? `sqrt(${result.value})` : raw;
    });
  }
  const result = readLevel9Root(expression);
  return result ? { value: result.value, expression } : null;
}

function renderArea(task: AreaTask, values: Readonly<Record<string, number>>) {
  const total = [0, 0, 0];
  const terms = [];
  for (const { sign, left, right } of task.terms) {
    const a = valueOf(left[1], values), b = valueOf(right[1], values);
    if (!a || !b || !/^-?\d+$/.test(a.value) || !/^-?\d+$/.test(b.value)) return null;
    const u = Number(a.value), v = Number(b.value), m = left[0], n = right[0];
    total[0] += sign * m * n;
    total[1] += sign * (m * v + n * u);
    total[2] += sign * u * v;
    terms.push(`${sign === 1 ? "+" : "-"}(${m}${task.variable}+${u})(${n}${task.variable}+${v})`);
  }
  const powers = [task.variable + "^2", task.variable, ""];
  const value = total.map((coefficient, i) => {
    if (coefficient === 0) return "";
    const term = powers[i], magnitude = Math.abs(coefficient);
    return (coefficient < 0 ? "-" : "+") + (magnitude === 1 && term ? "" : magnitude) + term;
  }).join("").replace(/^\+/, "") || "0";
  return { value, lines: [`Expand and collect ${terms.join("").replace(/^\+/, "")}.`] };
}

export function deriveComposedStory({ composed }: ComposedStory, values: Readonly<Record<string, number>>) {
  if (composed.type === "area") return renderArea(composed, values);
  const solved = composed.formulas.map(text => valueOf(text, values));
  if (!solved.every(entry => entry !== null)) return null;
  const lines = solved.map(({ expression, value }) => `Evaluate ${expression} to get ${value}.`);
  const [one, other] = solved.map(entry => entry.value);
  if (composed.type === "root") return { value: one, lines };
  if (composed.type === "whole") return /^\d+$/.test(one) ? { value: one, lines } : null;
  if (composed.type === "pair") return [one, other].every(x => numberForm.test(x)) ? { value: `(${one}, ${other})`, lines } : null;
  const a = Number(one), b = Number(other);
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a === b || !composed.labels) return null;
  if (composed.type === "square-check") {
    return { value: `${composed.labels[a > b ? 0 : 1]} ${Math.max(a, b)}>${Math.min(a, b)}`, lines };
  }
  const index = (a > b) === (composed.type === "higher") ? 0 : 1;
  return { value: `${composed.labels[index]} ${Math.abs(a - b)}`, lines };
}

export function composedQuantityFormat(type: ComposedStory["composed"]["type"]) {
  if (type === "root") return "finished-root";
  if (type === "pair") return "ordered-coordinates";
  if (type === "area") return "collected-polynomial";
  return type === "whole" ? undefined : "compared-quantity";
}

export function readComparedQuantity(text: string): string | null {
  const comparison = /^(first|second)(?: ribbon)?[;, ]+\s*(\d+)\s*>\s*(\d+)$/i.exec(text.trim());
  if (comparison) return comparison[1][0].toUpperCase() + comparison[1].slice(1).toLowerCase() + " " + comparison[2] + ">" + comparison[3];
  const words = /^([A-Za-z]+(?: [A-Za-z])?)(?:\s+by|,)?\s+(0|[1-9]\d*)$/i.exec(text.trim());
  if (words) {
    const label = words[1].split(" ").map(word => word[0].toUpperCase() + word.slice(1).toLowerCase()).join(" ");
    return label + " " + words[2];
  }
  const after = /^(0|[1-9]\d*)\s+(higher|lower|first|second)$/i.exec(text.trim());
  return after ? after[2][0].toUpperCase() + after[2].slice(1).toLowerCase() + " " + after[1] : null;
}
