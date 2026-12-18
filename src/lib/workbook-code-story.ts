import { bcStepProgressions } from "@/lib/workbook-curriculum";
import type { QuestionPackage } from "@/lib/question-package";
import { PEOPLE, printedMinus, THINGS } from "@/lib/workbook-wording";
import { INTEREST_PLACES, INTEREST_THINGS } from "@/lib/workbook-interests";

let lists: { names: RegExp; things: RegExp } | null = null;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const forms = (w: string) => [w, w.replace(/ies$/, "y"), w.replace(/es$/, ""), w.replace(/s$/, ""), `${w}s`, `${w}es`];

function wordLists() {
  if (lists) return lists;
  const c = bcStepProgressions().contexts;
  const names = [...new Set([...PEOPLE, ...(c?.people ?? []).map((p) => p.name), "Sam"])];
  const things = [...new Set([...THINGS, ...INTEREST_THINGS, ...(c?.things ?? []), ...(c?.foods ?? []), ...(c?.animals ?? []), ...(c?.containers ?? []), "points", "tickets", "people"].flatMap(forms).concat(INTEREST_PLACES, c?.places ?? []))]
    .filter((w) => w.length > 1).sort((a, b) => b.length - a.length);
  lists = { names: new RegExp(`\\b(?:${names.map(escape).join("|")})(?:'s)?\\b`, "g"), things: new RegExp(`\\b(?:${things.map(escape).join("|")})\\b`, "gi") };
  return lists;
}

export function storyKey(text: string): string {
  const { names, things } = wordLists();
  return text.replace(/(\d)[   ](?=\d{3}\b)/g, "$1").replace(/[−–]/g, "-")
    .replace(names, "_who").replace(things, "_thing").replace(/\b(?:he|she|they|him|her|them|his|their|hers)\b/gi, "_who")
    .toLowerCase().replace(/\s+/g, " ").trim();
}

export const sameStory = (printed: string, code: string): boolean => storyKey(printed) === storyKey(code);

export function isNumberStory(text: string): boolean {
  if (!/\d/.test(text)) return false;
  const { names, things } = wordLists();
  return new RegExp(names.source).test(text) || new RegExp(things.source, "i").test(text);
}

export function codeStoryProblem(p: QuestionPackage, codeText: string | null | undefined): string | null {
  if (!isNumberStory(p.text)) return null;
  if (codeText && p.text === printedMinus(codeText)) return null;
  return codeText ? `the story's words are not code's ("${p.text.slice(0, 50)}"): a story prints code's text exactly` : `the story has no text of code's ("${p.text.slice(0, 50)}"): a story's words come from code`;
}
