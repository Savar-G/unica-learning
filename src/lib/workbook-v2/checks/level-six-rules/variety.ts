import type { BookItem } from "../../contract";
import { arithmeticRun, magnitude, normalizeMath, numbers, readableFace, valueKey } from "./numbers";
import type { Report } from "./types";

const unit = /(?<!\p{L})(?:kilograms?|grams?|kg|kilomet(?:er|re)s?|km|met(?:er|re)s?|centimet(?:er|re)s?|cm|m|millilit(?:er|re)s?|ml|lit(?:er|re)s?|L|cups?|boxes?|bags?|pieces?|rolls?|bottles?|trays?|meters?)(?!\p{L})/iu;

export function storyParts(item: BookItem) {
  const text = normalizeMath(readableFace(item.face));
  const asksAt = text.endsWith("?")
    ? Math.max(text.lastIndexOf(". "), text.lastIndexOf("! ")) + 1
    : Math.max(text.lastIndexOf(". ") + 1,
      text.search(/(?:^|[.!] )(?=(?:How |What |Find |Calculate |Write |Give |Which |Add |Subtract |Divide |Multiply |Convert |Use ))/i));
  const setup = asksAt >= 0 && asksAt < text.length - 1 ? text.slice(0, asksAt).trim() : "";
  const ask = asksAt >= 0 ? text.slice(asksAt).replace(/^[.!] /, "").trim() : "";
  return { text, setup, ask };
}

export function storyTemplate(text: string): string {
  return normalizeMath(text).replace(/(?:^|[.!] )(?:How|What|Which)\b[^?]*\?/gi, "")
    .toLowerCase().replace(/\b(?:ribbon|rope|canvas|water|lemonade|paint|tiles|beads|buttons)\b/g, "{material}").replace(/(?:litre|liter)s?/g, "litre")
    .replace(/(?<![\d/])(?:\d+ +\d+\/\d+|\d+\/\d+|\d*\.\d+|\d+)(?![\d/])/g, "#")
    .replace(/\s+/g, " ");
}

export function storyCast(text: string): string {
  const actor = /\b([A-Z][a-z]+)\s+(?:has|shares|uses|takes|makes|pours|mixes|cuts|buys|measures|fills|packs|delivers|starts|sets|puts|works|weighs|needs|gets|adds|does|records|reads)\b/.exec(text)?.[1];
  const group = /^The ([a-z ]+?) (?:has|brings|receives|starts|takes|pours|uses|sets|keeps|mixes|needs)\b/i.exec(text)?.[1];
  return actor ?? group ?? unit.exec(text)?.[0].toLowerCase() ?? "unidentified";
}

const structure = (text: string) => normalizeMath(text).replace(/\d+(?:\.\d+)?/g, "#").replace(/\s+/g, "");
const digits = (text: string) => normalizeMath(text).match(/\d+(?:\.\d+)?/g) ?? [];
function initialGroup(text: string): string | undefined {
  if (!text.startsWith("(")) return undefined;
  let depth = 0;
  for (const [i, char] of [...text].entries()) {
    if (char === "(") depth++;
    if (char === ")" && --depth === 0) return text.slice(1, i);
  }
  return undefined;
}

const operatorPattern = (prompt: string) => prompt.match(/[+×÷=-]/g)?.join("") ?? "";
const genuinelyClose = (difference: number) => difference > 1e-8 && difference <= 2;

function worksheetStep(values: number[]): boolean {
  if (values.some(value => !Number.isFinite(value))) return false;
  const [first, second, third] = values;
  const a = second - first, b = third - second;
  return Math.abs(a) > 1e-8 && Math.sign(a) === Math.sign(b) &&
    Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) / 4;
}

function checkBroaderVariety(prompts: string[], items: readonly BookItem[], report: Report) {
  const operands = prompts.map(numbers);
  const values = operands.map(row => row.map(magnitude));
  const patterns = prompts.map(operatorPattern);
  const denominators = new Map<string, number[]>();
  const wholeParts = new Map<string, { questions: number[]; places: Set<number> }>();
  for (const [index, row] of operands.entries()) {
    const n = items[index].number;
    const writtenDenominators = new Set(row.flatMap(written => {
      const fraction = /\/(\d+)$/.exec(written);
      const decimal = /\.(\d+)$/.exec(written);
      if (fraction) return [fraction[1]];
      return decimal ? [String(10 ** decimal[1].length)] : [];
    }));
    for (const denominator of writtenDenominators) {
      const seen = denominators.get(denominator) ?? [];
      seen.push(n);
      denominators.set(denominator, seen);
    }
    for (const written of row) {
      const decimal = /^(\d*)\.(\d+)$/.exec(written);
      if (!decimal) continue;
      const whole = decimal[1] || "0";
      const seen = wholeParts.get(whole) ?? { questions: [], places: new Set<number>() };
      if (seen.questions.at(-1) !== n) seen.questions.push(n);
      seen.places.add(decimal[2].length);
      wholeParts.set(whole, seen);
    }
    if (!patterns[index] || items[index].face.kind === "story") continue;
    for (let other = 0; other < index; other++) {
      if (items[other].face.kind === "story" || patterns[other] !== patterns[index] || row.length !== operands[other].length) continue;
      const close = values[index].flatMap((value, slot) =>
        genuinelyClose(Math.abs(value - values[other][slot])) ? [slot + 1] : []);
      if (close.length >= 2) report("R1", "close-operand-pair",
        `Q${items[other].number} and Q${n} share operators; slots ${close.join(", ")} differ by at most 2`, n);
    }
  }
  for (const [denominator, used] of denominators) {
    if (items.length >= 3 && used.length > items.length / 2) report("R1", "denominator-majority",
      `/${denominator} recurs in ${used.length}/${items.length} questions (Q${used.join(", Q")})`);
  }
  for (const [whole, { questions, places }] of wholeParts) {
    if (questions.length >= 3 && questions.length > items.length / 2 && places.size > 1) {
      report("R1", "decimal-whole-part-majority", `Whole part ${whole} recurs at different precisions in Q${questions.join(", Q")}`);
    }
  }
  for (let i = 2; i < items.length; i++) {
    const rows = values.slice(i - 2, i + 1);
    const slots = Math.min(...rows.map(row => row.length));
    for (let slot = 0; slot < slots; slot++) {
      const run = rows.map(row => row[slot]);
      if (!worksheetStep(run)) continue;
      const oldMatch = rows.every(row => row.length === rows[0].length) &&
        items.slice(i - 2, i + 1).every(item => item.face.kind !== "story") && arithmeticRun(run);
      if (oldMatch) continue;
      report("R1", "near-operand-step", `Slot ${slot + 1} steps ${operands.slice(i - 2, i + 1).map(row => row[slot]).join(", ")}`, items[i].number);
      break;
    }
  }
}

export function checkVariety(items: readonly BookItem[], report: Report) {
  const prompts = items.map(item => normalizeMath(readableFace(item.face)));
  checkBroaderVariety(prompts, items, report);
  const firsts = new Map<string, number[]>();
  const forms = new Map<string, { written: string; question: number }>();
  const stems = new Map<string, number>();
  for (const [index, prompt] of prompts.entries()) {
    const item = items[index], n = item.number;
    const operands = numbers(prompt);
    for (let previous = 0; previous < index; previous++) {
      const a = digits(prompts[previous]), b = digits(prompt);
      if (a.length >= 2 && a.length === b.length && structure(prompts[previous]) === structure(prompt) &&
        a.filter((number, i) => number !== b[i]).length === 1) {
        report("R1", "single-number-change", `Q${items[previous].number} and Q${n} differ by one number`, n);
      }
    }
    if (item.face.kind === "story") {
      const key = storyTemplate(prompt);
      const previous = stems.get(key);
      if (previous !== undefined) report("R1", "reused-story-template", `Same story stem as Q${previous}`, n);
      stems.set(key, n);
    } else {
      const group = initialGroup(prompt);
      const first = group ? group.replace(/\s/g, "") : operands[0] && valueKey(operands[0]);
      if (first) {
        const used = firsts.get(first) ?? [];
        used.push(n);
        firsts.set(first, used);
        if (used.length === 3) report("R1", "reused-first-operand", `First operand/group ${group ?? operands[0]} in Q${used.join(", Q")}`, n);
      }
    }
    for (const operand of new Set(operands)) {
      const key = valueKey(operand);
      const previous = forms.get(key);
      if (previous && previous.written !== operand && previous.question !== n) {
        report("R1", "same-value-different-form", `${previous.written} on Q${previous.question} and ${operand}`, n);
      } else if (!previous) forms.set(key, { written: operand, question: n });
    }
  }
  for (let index = 2; index < items.length; index++) {
    if (items.slice(index - 2, index + 1).some(item => item.face.kind === "story")) continue;
    const rows = prompts.slice(index - 2, index + 1).map(numbers);
    if (!rows.every(row => row.length === rows[0].length)) continue;
    for (let position = 0; position < rows[0].length; position++) {
      const written = rows.map(row => row[position]);
      if (arithmeticRun(written.map(magnitude))) {
        report("R1", "operand-step", `Operand ${position + 1} steps ${written.join(", ")}`, items[index].number);
        break;
      }
    }
  }
}
