import type { PlannedSheet } from "../layout/build-pages";
import { BRACKET_SIGN, tokenText, type BookItem, type PageModel, type Side } from "../contract";
import { PRINTED_ROLES } from "../type-roles";
import { formsForQuestion, type SolutionForm, type SolutionFormHook } from "./solution-forms";

interface FormWitness extends SolutionForm { item: BookItem }

export interface SolutionRequirement {
  sheetId: string;
  attempt: number;
  side: Side;
  reasons: string[];
  forms: readonly FormWitness[];
  hooks: readonly SolutionFormHook[];
  example: BookItem;
  story: boolean;
}

const sides: readonly Side[] = ["front", "back"];
const pageKey = ({ sheetId, attempt, side }: Pick<SolutionRequirement, "sheetId" | "attempt" | "side">) => JSON.stringify([sheetId, attempt, side]);

/**
 * Use the order of the book, including a book that begins partway through a topic. `taught` names the forms that a printed
 * Solution of an earlier issued book taught this child (prototype, empty by default). A new sheet needs no Solution for them.
 * A repeated sheet does, as do a topic opener and the first story page of a topic.
 */
export function requiredSolutions(sheets: readonly PlannedSheet[],
  extraForms: readonly SolutionFormHook[] = [], taught: ReadonlySet<string> = new Set()): ReadonlyMap<string, SolutionRequirement> {
  const required = new Map<string, SolutionRequirement>();
  const seenForms = new Set<string>();
  const seenStories = new Set<string>();
  let previousTopic: string | undefined;
  for (const entry of sheets) for (const side of sides) {
    const { sheet, attempt } = entry;
    const topic = sheet.topic.id;
    const items = entry.items.filter(item => item.side === side);
    if (!items.length) continue;
    const storyItem = items.find(item => item.face.kind === "story");
    const firstStory = storyItem !== undefined && !seenStories.has(topic);
    const onPage = new Map<string, FormWitness>();
    for (const item of items) for (const form of formsForQuestion(item, extraForms)) {
      if (seenForms.has(form.id) || (attempt === 1 && taught.has(form.id))) continue;
      if (!onPage.has(form.id) || (form.preferred && !onPage.get(form.id)?.preferred)) onPage.set(form.id, { ...form, item });
    }
    const forms = [...onPage.values()];
    for (const { id } of forms) seenForms.add(id);
    const reasons = [...(topic !== previousTopic ? ["the topic opener"] : []),
      ...forms.map(({ label }) => "the first practice with " + label),
      ...(firstStory ? ["the first story page of the topic"] : [])];
    if (firstStory) seenStories.add(topic);
    previousTopic = topic;
    if (!reasons.length) continue;
    const example = firstStory ? storyItem : forms.find(form => form.preferred)?.item ?? forms[0]?.item ?? items[0];
    const requirement = { sheetId: sheet.id, attempt, side, reasons, example, story: firstStory, forms, hooks: extraForms };
    required.set(pageKey(requirement), requirement);
  }
  return required;
}

export function solutionCoverageProblems(requirements: ReadonlyMap<string, SolutionRequirement>, pages: readonly PageModel[]): string[] {
  const byPage = new Map(pages.map(page => [pageKey(page), page]));
  return [...requirements].flatMap(([key, requirement]) => {
    const page = byPage.get(key);
    const panel = page?.regions.find(region => region.role === "example");
    const caption = panel?.ink.some(ink => ink.kind === "text" && ink.role === PRINTED_ROLES.exampleCaption && ink.text === "Solution");
    const story = !requirement.story || panel?.ink.filter(ink => ink.kind === "flow" && ink.role === PRINTED_ROLES.exampleStep).length === 1;
    const location = page ? "Page " + page.page : "Sheet " + requirement.sheetId + " " + requirement.side;
    if (!panel || !caption || !story) return [location + " needs a worked Solution for " + requirement.reasons.join(" and ") + "."];
    if (requirement.forms.some(form => form.id === "long-division")) {
      const bracket = panel.ink.some(ink => ink.kind === "text" && ink.role === PRINTED_ROLES.exampleMaths && ink.text === BRACKET_SIGN);
      const steps = panel.ink.flatMap(ink => ink.kind === "flow" && ink.role === PRINTED_ROLES.exampleStep
        ? ink.tokens.map(tokenText) : []).join(" ");
      if (!bracket || !/\b\d+\s+[−-]\s+[1-9]\d*\s+leaves \d+\b/i.test(steps) || !/\bthe remainder is \d+\b/i.test(steps)) {
        return [location + " needs a division bracket and worked steps with a subtraction through the remainder."];
      }
      const quotient = panel.ink.find(ink => ink.kind === "text" && ink.role === PRINTED_ROLES.exampleMaths);
      if (quotient?.kind === "text" && /^[1-9](?: R\d+)?$/.test(quotient.text)) {
        const product = /\b([1-9]\d*) × ([1-9]) = ([1-9]\d*)\. (\d+) [−-] ([1-9]\d*) leaves (\d+)\./.exec(steps);
        if (!product) return [location + " needs the multiplication fact used in the division subtraction."];
        const [, divisor, times, multiplied, dividend, subtracted, remainder] = product.map(Number);
        if (times !== Number(quotient.text[0]) || divisor * times !== multiplied || multiplied !== subtracted || dividend - subtracted !== remainder) {
          return [location + " has a multiplication fact that does not match the division subtraction."];
        }
      }
    }
    if (requirement.forms.some(form => form.id === "figure.bar")) {
      const labels = panel.ink.filter(ink => ink.kind === "text" && ink.role === PRINTED_ROLES.figure);
      if (labels.length < 2) return [location + " needs a Solution drawn as a bar model with equal groups."];
    }
    return requirement.forms.filter(form => !page?.workedSolutionForms?.includes(form.id))
      .map(form => location + " needs a Solution worked in the form for " + form.label + ".");
  });
}

export function solutionRequirementFor(requirements: ReadonlyMap<string, SolutionRequirement>, sheetId: string, attempt: number, side: Side) {
  return requirements.get(pageKey({ sheetId, attempt, side }));
}
