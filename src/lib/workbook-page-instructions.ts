import { packageItem, type QuestionPackage } from "@/lib/question-package";
import type { PageContent } from "@/lib/workbook-page";
import { questionWorkSpace, WORK_INSTRUCTION } from "@/lib/workbook-work-space";

export const WARM_UP_INSTRUCTION = "A warm-up on things you learned before. Do every question.";

export interface InstructionQuestion { number: number; package: QuestionPackage | null; place?: string | null }
interface InstructionPage { content?: PageContent; questions: readonly InstructionQuestion[] }

export const isWarmUpPage = (content: PageContent | null | undefined) => content?.kind === "day" && content.blocks.some(b => b.slot === "warm-up");

export function answerInstruction(questions: readonly Pick<InstructionQuestion, "package">[], choices = true): string {
  const regions = questions.flatMap(q => q.package ? packageItem(q.package).regions : []);
  const box = regions.some(r => r.kind === "box"), lines = regions.some(r => r.kind === "lines");
  const circle = choices && regions.some(r => r.kind === "choice" && r.mark === "circle");
  const tick = choices && regions.some(r => r.kind === "choice" && r.mark === "tick");
  return [box ? lines ? "Write in the answer spaces." : "Write in boxes." : lines ? "Write on the lines." : null,
    circle && tick ? "Circle or tick one choice." : circle ? "Circle one choice." : tick ? "Tick one choice." : null]
    .filter(Boolean).join(" ") || "Read each question.";
}

export function practiceInstruction(questions: readonly InstructionQuestion[], level: number, circleLine: string | null): string[] {
  const own = questions.filter(q => q.package && q.place !== "warm-up");
  const formats = new Set(own.map(q => q.package!.item?.format ?? "write-number"));
  const regions = own.flatMap(q => packageItem(q.package!).regions);
  const writes = regions.some(r => r.kind === "box"), lines = regions.some(r => r.kind === "lines");
  const write = [...formats].some(f => !["circle", "boxes"].includes(f));
  const boxLine = writes && write ? (level === 4 ? "Fill in the boxes." : "Fill in the missing numbers and write the answers in the boxes.") : "Fill in the missing numbers.";
  return [formats.has("boxes") ? boxLine : writes ? "Write the answer in the box." : null, lines ? "Write on the lines." : null, circleLine].filter((x): x is string => !!x);
}

export function workQuestionNumbers(page: InstructionPage): number[] {
  const c = page.content;
  if (c?.kind !== "day") return [];
  return [...new Set(page.questions.filter(q => {
    if (!q.package) return false;
    const slot = c.blocks.find(b => b.items.includes(q.number))?.slot ?? q.place;
    return packageItem(q.package).regions.some(r => r.kind === "work") || !!c.consistentLayout && questionWorkSpace(q.package, slot) > 0;
  }).map(q => q.number))].sort((a, b) => a - b);
}

function numberedList(numbers: readonly number[]): string {
  const parts: string[] = [];
  for (let at = 0; at < numbers.length; at++) {
    const start = numbers[at];
    let end = at;
    while (end + 1 < numbers.length && numbers[end + 1] === numbers[end] + 1) end++;
    if (end - at >= 3) { parts.push(`${start} to ${numbers[end]}`); at = end; }
    else parts.push(String(start));
  }
  return parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

export function workLine(numbers: readonly number[]): string | null {
  return numbers.length ? `Show your work under question${numbers.length === 1 ? "" : "s"} ${numberedList(numbers)}.` : null;
}

export function workbookWorkLine(page: InstructionPage): string | null {
  return workLine(workQuestionNumbers(page));
}

const SAID_ELSEWHERE = [WORK_INSTRUCTION, /Show your work (?:for|under) questions? [^.]*\./g];
const RETIRED_WARM_UP = ["Beat your own count from last time.", "Do as many as you can.", "Take your time: there is no timer.", "Facts you know.", "Facts to 20.",
  /\b(?:Circle|Tick) (?:one choice|or tick one choice|your answers?|true or false|yes or no)\./g];
const warmUp = (page: InstructionPage) => isWarmUpPage(page.content);
export const mergeWarmUp = (text: string) => text
  .replace("Do every question. Write in boxes.", "Answer every question in its box.")
  .replace("Do every question. Write on the lines.", "Answer every question on its line.");

export function workbookPageInstruction(page: InstructionPage): string | null {
  if (page.content?.kind !== "day" || page.content.level !== 16 || !page.content.consistentLayout) return null;
  const text = [warmUp(page) ? WARM_UP_INSTRUCTION : null, answerInstruction(page.questions, !warmUp(page))].filter(Boolean).join(" ");
  return warmUp(page) ? mergeWarmUp(text) : text;
}

export function printedInstruction(page: InstructionPage): string | null {
  const c = page.content;
  if (c?.kind !== "day") return null;
  const scoped = workbookPageInstruction(page);
  if (scoped !== null) return scoped;
  let text = c.subtitle;
  for (const said of [...SAID_ELSEWHERE, ...(warmUp(page) ? RETIRED_WARM_UP : [])]) text = text.replaceAll(said, " ");
  text = text.replace(/\s+/g, " ").trim();
  if (warmUp(page) && !text.includes(WARM_UP_INSTRUCTION)) text = `${WARM_UP_INSTRUCTION} ${text}`.trim();
  const printed = text || answerInstruction(page.questions);
  return warmUp(page) ? mergeWarmUp(printed) : printed;
}
