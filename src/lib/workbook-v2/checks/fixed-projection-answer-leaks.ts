import { tokenText, type BookItem, type Ink, type PageModel } from "../contract";
import { notationText } from "../notation";
import { isSame, valueOf } from "../shapes/fraction-read";
import { slashStoryFractions } from "../themes/solver";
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

export function fixedProjectionAnswerLeaks(pages: readonly PageModel[], items: readonly BookItem[]) {
  const byPage = new Map(pages.map(page => [page.id, page]));
  const byItem = regionsByItem(pages);
  return items.flatMap(item => {
    const page = byPage.get(pageIdOf(item));
    const regions = byItem.get(item.id);
    if (!page || !regions) return [];
    const reassembled = questionRows(regions, item.face, page.template);
    const prompt = reassembled.length ? reassembled.join(" ")
      : regions.filter(region => region.role === "question").flatMap(region => region.ink.map(readable)).join(" ");
    return item.answer.parts.flatMap(part => {
      const shown = answersShownInQuestion(prompt, part.value);
      return shown.length ? [{ sheet: item.sheetId, side: item.side, page: page.page, question: item.number,
        shape: item.shape, prompt, part: part.name, expected: part.value, shown }] : [];
    });
  });
}
