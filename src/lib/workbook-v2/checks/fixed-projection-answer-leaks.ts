import { tokenText, type BookItem, type Ink, type PageModel } from "../contract";
import { notationText } from "../notation";
import { isSame, valueOf } from "../shapes/fraction-read";
import { slashStoryFractions } from "../themes/solver";
import { regionalSpellingHits } from "../themes/regional-spelling";
import { questionRows, regionsByItem } from "./printed-answers";
import { pageIdOf } from "./findings";

const quantity = /(?<![\d/])(?:-?(?:\d+ +)?\d+ *\/ *\d+|-?(?:\d*\.\d+|\d+))(?![\d/])/g;
const normalized = (text: string) => slashStoryFractions(text).replaceAll("⁄", "/").replace(/[−–]/g, "-")
  .replace(/(?<=\d),(?=\d{3}(?!\d))/g, "").replace(/\s+/g, " ").trim();

function readable(ink: Ink): string {
  if (ink.kind === "text") return ink.text;
  if (ink.kind === "math") return notationText(ink.notation);
  if (ink.kind === "flow") return ink.tokens.map(tokenText).join(" ");
  return "";
}

export function answersShownInQuestion(question: string, expected: string): string[] {
  const prompt = normalized(question);
  const wanted = normalized(expected);
  const exact = valueOf(wanted);
  if (exact) return [...new Set([...prompt.matchAll(quantity)].map(([found]) => found).filter(found => {
    const rendered = valueOf(found.replace(/ *\/ */g, "/"));
    return rendered && isSame(exact, rendered);
  }))];
  if (!wanted || !/[\p{L}\p{N}]/u.test(wanted)) return [];
  const escaped = wanted.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "iu").test(prompt) ? [wanted] : [];
}

const CONVERSION_SHAPES = new Set([
  "decimal.from-fraction", "decimal.to-fraction", "frac.to-mixed", "frac.to-improper", "frac.reduce", "frac.reduce-once",
]);

const writtenForm = (number: string) => number.includes("/") ? number.includes(" ") ? "mixed" : "fraction"
  : number.includes(".") ? "decimal" : "whole";

export function answerLeaksForShape(question: string, expected: string, shape: string): string[] {
  const shown = answersShownInQuestion(question, expected);
  if (shape === "frac.reduce" || shape === "frac.reduce-once") {
    return shown.filter(value => value.replace(/ *\/ */g, "/") === normalized(expected));
  }
  if (CONVERSION_SHAPES.has(shape)) {
    return shown.filter(value => writtenForm(value.replace(/ *\/ */g, "/")) === writtenForm(normalized(expected)));
  }
  if (shape === "lcm.three" || shape === "lcm.pair") {
    const inputs = /LCM\(\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*(\d+))?\s*\)/i.exec(question)?.slice(1).filter(Boolean).map(Number);
    const target = Number(expected);
    if (inputs?.includes(target) && inputs.every(input => input > 0 && target % input === 0)) return [];
  }
  return shown;
}

export function isNearDuplicatePrompt(first: string, second: string): boolean {
  const a = normalized(first), b = normalized(second);
  if (a.length !== b.length) return false;
  const at = a.split("").findIndex((value, index) => value !== b[index]);
  if (at < 0 || !/\d/.test(a[at]) || !/\d/.test(b[at])) return false;
  const rest = a.slice(at + 1);
  return rest === b.slice(at + 1) && !/^(?:\d|\.\d| *\/ *\d)/.test(rest);
}

export function fixedProjectionPrompts(pages: readonly PageModel[], items: readonly BookItem[]) {
  const byPage = new Map(pages.map(page => [page.id, page]));
  const byItem = regionsByItem(pages);
  return items.flatMap(item => {
    const page = byPage.get(pageIdOf(item));
    const regions = byItem.get(item.id);
    if (!page || !regions) return [];
    const reassembled = questionRows(regions, item.face, page.template);
    const prompt = reassembled.length ? reassembled.join(" ")
      : regions.filter(region => region.role === "question").flatMap(region => region.ink.map(readable)).join(" ");
    return [{ item, page: page.page, prompt }];
  });
}

export function fixedProjectionAnswerLeaks(pages: readonly PageModel[], items: readonly BookItem[]) {
  return fixedProjectionPrompts(pages, items).flatMap(({ item, page, prompt }) => item.answer.parts.flatMap(part => {
    const shown = answerLeaksForShape(prompt, part.value, item.shape);
    return shown.length ? [{ sheet: item.sheetId, side: item.side, page, question: item.number,
      shape: item.shape, prompt, part: part.name, expected: part.value, shown }] : [];
  }));
}

export function fixedProjectionNearDuplicates(pages: readonly PageModel[], items: readonly BookItem[]) {
  const printed = fixedProjectionPrompts(pages, items);
  return printed.flatMap(({ item, page, prompt }, index) => {
    const previous = printed[index - 1];
    if (!previous || previous.item.sheetId !== item.sheetId || previous.item.side !== item.side
      || previous.item.number + 1 !== item.number || !isNearDuplicatePrompt(previous.prompt, prompt)) return [];
    return [{ sheet: item.sheetId, side: item.side, page, first: previous.item.number, second: item.number,
      firstPrompt: previous.prompt, secondPrompt: prompt }];
  });
}

export function wholeNumberGroups(prompt: string) {
  const openings: number[] = [];
  const findings: { group: string; value: string }[] = [];
  for (let index = 0; index < prompt.length; index++) {
    if (prompt[index] === "(") openings.push(index);
    if (prompt[index] !== ")") continue;
    const start = openings.pop();
    if (start === undefined) continue;
    const group = prompt.slice(start + 1, index);
    const result = valueOf(group, true);
    if (result?.bottom === BigInt(1)) findings.push({ group, value: result.top.toString() });
  }
  return findings;
}

export function fixedProjectionWholeGroups(pages: readonly PageModel[], items: readonly BookItem[]) {
  return fixedProjectionPrompts(pages, items).flatMap(({ item, page, prompt }) => wholeNumberGroups(prompt).map(group => ({
    sheet: item.sheetId, side: item.side, page, row: item.rowId, question: item.number, prompt, ...group,
  })));
}

export function fixedProjectionRegionalSpelling(pages: readonly PageModel[], spellings: ReadonlyMap<string, string>) {
  if (spellings.size === 0) return [];
  return pages.flatMap(page => page.regions.flatMap(region => {
    if (region.role !== "question" && region.role !== "example") return [];
    const slot = region.role === "example" ? "Solution" : region.id.slice(region.id.lastIndexOf("/") + 1).replace("-", " ");
    return region.ink.flatMap(readable).flatMap(text => regionalSpellingHits(text, spellings).map(hit => ({
      sheet: page.sheetId, side: page.side, page: page.page, slot, text, ...hit,
    })));
  }));
}
