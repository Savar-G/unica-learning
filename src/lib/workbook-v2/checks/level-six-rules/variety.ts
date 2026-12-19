import type { BookItem } from "../../contract";
import { arithmeticRun, magnitude, normalizeMath, numbers, readableFace, valueKey } from "./numbers";
import type { Report } from "./types";

const unit = /(?<!\p{L})(?:kilograms?|grams?|kg|kilomet(?:er|re)s?|km|met(?:er|re)s?|centimet(?:er|re)s?|cm|m|millilit(?:er|re)s?|ml|lit(?:er|re)s?|L|cups?|boxes?|bags?|pieces?|rolls?|bottles?|trays?|meters?)(?!\p{L})/iu;

export function storyParts(item: BookItem) {
  const text = normalizeMath(readableFace(item.face));
  const asksAt = Math.max(text.lastIndexOf("?") < 0 ? text.lastIndexOf(". ") + 1 : 0,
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

export function checkVariety(items: readonly BookItem[], report: Report) {
  const prompts = items.map(item => normalizeMath(readableFace(item.face)));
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
