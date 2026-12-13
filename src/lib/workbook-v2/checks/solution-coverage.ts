import { SOLUTION_FORM_HOOKS, type SolutionFormHook } from "../bank/snapshot";
import type { PlannedSheet } from "../layout/build-pages";
import { faceTokenText, templateFamily, type BookItem, type Face, type PageModel, type Side } from "../contract";
import { PRINTED_ROLES } from "../type-roles";

type Form = { name: string; item: BookItem };
type FormHook = (items: readonly BookItem[]) => Form[];

export interface SolutionRequirement {
  sheetId: string;
  attempt: number;
  side: Side;
  reasons: string[];
  example: BookItem;
  story: boolean;
  fractionForm?: string;
}

const hasMixed = /\b\d+ \d+[/⁄]\d+\b/;
const mixedOperands = /^(\d+ \d+[/⁄]\d+|\d+[/⁄]\d+|\d+)\s*[+−-]\s*(\d+ \d+[/⁄]\d+|\d+[/⁄]\d+|\d+)$/;

export function fractionSolutionForm(face: Face): string | undefined {
  if (face.kind !== "equation") return undefined;
  const expression = face.tokens.flatMap(token => "blank" in token ? [] : [faceTokenText(token)]).join(" ")
    .replace(/\s*[/⁄]\s*/g, "/").replace(/\s+/g, " ").split("=", 1)[0].trim();
  const terms = mixedOperands.exec(expression)?.slice(1);
  if (!terms || !terms.some(term => hasMixed.test(term))) return undefined;
  return terms.some(term => /^\d+$/.test(term)) ? "a whole number with a mixed number" : "mixed numbers";
}

function fractionForms(items: readonly BookItem[]): Form[] {
  return items.flatMap(item => {
    const name = fractionSolutionForm(item.face);
    return name ? [{ item, name }] : [];
  });
}

const hooks: Readonly<Record<SolutionFormHook, FormHook>> = { "mixed-number-operands": fractionForms };
const commonForms = new Map<string, string>([
  ["book-facts", "inline facts"],
  ["book-guided-fractions", "guided fraction arithmetic"],
  ["book-fractions", "fraction arithmetic"],
  ["fractions", "fraction arithmetic"],
  ["book-lcm", "lowest common multiples"],
  ["columns", "column working"],
  ["brackets", "long division"],
  ["book-rewrite-pairs", "paired fraction rewrites"],
  ["book-rewrite-triples", "three fraction rewrites"],
  ["fraction-rewrite-singles", "single fraction rewrites"],
]);

function formsOf(extraForms: readonly SolutionFormHook[], template: string, items: readonly BookItem[]): Form[] {
  const name = commonForms.get(templateFamily(template));
  const specific = extraForms.flatMap(form => hooks[form](items));
  const bracket = items.find(item => item.face.kind === "bracket");
  return [...specific, ...(bracket ? [{ item: bracket, name: "long division" }] : []),
    ...(name && items.length ? [{ item: items[0], name }] : [])];
}

const sides: readonly Side[] = ["front", "back"];
const pageKey = ({ sheetId, attempt, side }: Pick<SolutionRequirement, "sheetId" | "attempt" | "side">) => JSON.stringify([sheetId, attempt, side]);

/** Use the order of the book, including a book that begins partway through a topic. */
export function requiredSolutions(sheets: readonly PlannedSheet[],
  extraForms: readonly SolutionFormHook[] = SOLUTION_FORM_HOOKS): ReadonlyMap<string, SolutionRequirement> {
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
    const forms = storyItem ? [] : formsOf(extraForms, sheet[side].template.id, items);
    const newForms = forms.filter(({ name }) => {
      if (seenForms.has(name)) return false;
      seenForms.add(name);
      return true;
    });
    const reasons = [...(topic !== previousTopic ? ["the topic opener"] : []),
      ...newForms.map(({ name }) => "the first practice with " + name),
      ...(firstStory ? ["the first story page of the topic"] : [])];
    if (firstStory) seenStories.add(topic);
    previousTopic = topic;
    if (!reasons.length) continue;
    const example = firstStory ? storyItem : newForms[0]?.item ?? items[0];
    const fractionForm = newForms[0] && fractionSolutionForm(newForms[0].item.face);
    const requirement = { sheetId: sheet.id, attempt, side, reasons, example, story: firstStory,
      ...(fractionForm && { fractionForm }) };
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
    const story = !requirement.story || panel?.ink.some(ink => ink.kind === "flow" && ink.role === PRINTED_ROLES.exampleStep);
    return panel && caption && story ? [] : [
      (page ? "Page " + page.page : "Sheet " + requirement.sheetId + " " + requirement.side) + " needs a worked Solution for " + requirement.reasons.join(" and ") + ".",
    ];
  });
}

export function solutionRequirementFor(requirements: ReadonlyMap<string, SolutionRequirement>, sheetId: string, attempt: number, side: Side) {
  return requirements.get(pageKey({ sheetId, attempt, side }));
}
