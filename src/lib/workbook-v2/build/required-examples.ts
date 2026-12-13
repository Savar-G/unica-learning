import type { AuthoredExample } from "../bank/authored-example";
import type { SnapshotRow, SnapshotSide } from "../bank/snapshot";
import { exerciseProblem, printedExerciseKeys } from "../checks/content-rules";
import { fractionSolutionForm, solutionRequirementFor, type SolutionRequirement } from "../checks/solution-coverage";
import { faceOperandKeys, pageOperands } from "../checks/solution-operands";
import { solutionMethodFor, solutionResultProblem, statesSolutionMethod } from "../checks/solution-rules";
import { DIVISION_REVIEW, faceTokenText, pairedDivisionTemplate, PRINT_RULES, tokenText, wordToken, type Answer, type BookItem, type Face, type PageModel, type Side, type Step } from "../contract";
import type { StoryQuestion } from "../shapes/story";
import { expressionFace } from "../shapes/fraction";
import { seedFrom } from "../hash";
import type { PlannedSheet } from "../layout/build-pages";
import { PRINTED_ROLES } from "../type-roles";
import { roleTextWidth } from "../layout/text-width";
import { exampleBox, movedDown } from "../layout/variants";

type Panel = NonNullable<PageModel["solutionPanel"]>;
export type SolutionSheet = PlannedSheet & { solutionPanels?: Partial<Record<Side, Panel>> };
type Presented = { ok: true; sheets: SolutionSheet[] } | { ok: false; problems: string[] };
const sides: readonly Side[] = ["front", "back"];

function printedEquation(face: Face, answer: Answer, steps: readonly Step[]): string | undefined {
  const final = answer.parts.at(-1)?.value;
  if (!final) return undefined;
  if (face.kind === "column") return face.top + " " + face.sign + " " + face.bottom + " = " + final;
  if (face.kind === "bracket") {
    const quotient = answer.parts.find(part => part.name === "quotient")?.value;
    if (quotient !== undefined && answer.parts.length > 1) return face.inside + " ÷ " + face.outside + " = " + quotient + " R" + final;
    return face.inside + " ÷ " + face.outside + " = " + final;
  }
  if (face.kind !== "equation") return steps.at(-2)?.text;
  const text = face.tokens.map(token => "blank" in token ? "□" : faceTokenText(token)).join(" ")
    .replace(/\s*[/⁄]\s*/g, "/").replace(/\s+/g, " ");
  if (!text.includes("□")) return steps.at(-2)?.text;
  const filled = new Map(answer.parts.map(part => [part.name, part.value]));
  const equation = face.tokens.map(token => "blank" in token ? filled.get(token.blank) ?? final : faceTokenText(token)).join(" ")
    .replace(/\s*[/⁄]\s*/g, "/").replace(/\s+/g, " ");
  return equation.trim();
}

function arithmeticMethod(face: Face, shape: string, steps: readonly Step[]): string | undefined {
  const known = solutionMethodFor(face, shape);
  if (known) return known;
  if (face.kind === "bracket") return "Divide. Multiply back to check the remainder.";
  const method = steps.find(step => statesSolutionMethod(step.text));
  if (method) return method.text.split("\n")[0];
  if (face.kind === "column") return "Start with the ones column and work left one place at a time.";
  const display = face.kind === "equation" ? face.tokens.flatMap(token => "blank" in token ? [] : [faceTokenText(token)]).join(" ") : "";
  if (display.includes("×")) return "Multiply the ones first. Regroup if a product reaches ten.";
  if (display.includes("÷")) return "Use the divisor to count equal groups. Check by multiplying the quotient.";
  if (display.includes("+")) return "Add the ones first. Regroup if the sum reaches ten.";
  if (display.includes("−") || display.includes("-")) return "Subtract the ones first. Regroup from the next place if needed.";
  return undefined;
}

function workedStory(face: Extract<Face, { kind: "story" }>, question: StoryQuestion, steps: readonly Step[]): AuthoredExample | undefined {
  const lines = steps.slice(0, -1).map(step => step.text);
  if (!lines.length) return undefined;
  const calculation: string[] = [];
  const sum = "fractionSum" in question.solver ? question.solver.fractionSum.join(" + ") : undefined;
  for (const line of lines) {
    if (sum && !calculation.length && !line.split(" = ")[0].includes("+")) continue;
    const [left, ...right] = line.split(" = ");
    const prior = calculation.at(-1);
    if (!prior) calculation.push(sum && sum !== left ? sum + " = " + line : line);
    else if (prior.split(" = ").at(-1) === left) calculation[calculation.length - 1] = prior + " = " + right.join(" = ");
    else calculation.push(line);
  }
  if (!calculation.length) return undefined;
  const addFractions = sum !== undefined || lines.some(line => line.includes("/") && line.includes("+"));
  const explanation = addFractions ? "Use a common denominator. Add the top numbers and simplify."
    : lines.some(line => line.includes("×")) ? "Multiply the number of groups by the amount in each group."
    : lines.some(line => line.includes("÷")) ? "Divide the whole amount into equal groups."
    : lines.some(line => line.includes("−") || line.includes(" - ")) ? "Subtract the amount that was taken away."
    : "Add the amounts to find the whole total.";
  // Compact Solution panels print the story in one line, with inline fractions in the same type size as the method.
  const prompt = face.tokens.map(tokenText).join(" ").replace(/How much [^?]+ (?:now|in all)\?$/, "How much is there now?");
  if (roleTextWidth(prompt, PRINTED_ROLES.exampleStep) > 415) return undefined;
  return { equation: calculation.join("  ·  ") + (face.unit ? " " + face.unit : ""), explanation,
    storyPrompt: prompt.split(/\s+/).map(word => wordToken(word)) };
}

function* exampleCandidates(row: SnapshotRow, sheetId: string, side: Side) {
  for (let index = 0; index < 100; index++) {
    yield row.shape.generate(row.limits, seedFrom(sheetId, side, "new-form-solution", index));
  }
  // Small authored tables can have only one unused example. Check the complete table before refusing.
  for (const question of row.shape.list?.(row.limits) ?? []) {
    yield { question, answer: row.shape.answer(question) };
  }
}

function exampleOn(side: SnapshotSide, parent: PlannedSheet, want: SolutionRequirement, used: Set<string>): AuthoredExample | undefined {
  const row = side.rows.find(candidate => candidate.id === want.example.rowId) ?? side.rows[0];
  if (!row) return undefined;
  const practice = pageOperands(parent, want.side);
  for (const item of exampleCandidates(row, parent.sheet.id, want.side)) {
    const face = row.shape.face(item.question);
    if (want.fractionForm && fractionSolutionForm(face) !== want.fractionForm) continue;
    const keys = printedExerciseKeys(face, row.shape.id, item.question);
    if (faceOperandKeys(face).some(key => practice.has(key)) || keys.some(key => used.has(key)) || exerciseProblem(parent.sheet, side, row.shape.id, face, item.question)) continue;
    const final = item.answer.parts.at(-1)?.value ?? "";
    if (solutionResultProblem(final, row.shape.id)) continue;
    const steps = row.shape.steps(item.question);
    const equation = printedEquation(face, item.answer, steps);
    const method = arithmeticMethod(face, row.shape.id, steps);
    const candidate = face.kind === "story" ? workedStory(face, item.question as StoryQuestion, steps)
      : equation && method ? { equation, explanation: method } : undefined;
    if (!candidate || roleTextWidth(candidate.explanation, PRINTED_ROLES.exampleStep) > 490 ||
      (face.kind === "story" && roleTextWidth(candidate.equation, PRINTED_ROLES.exampleStep) > 490)) continue;
    for (const key of keys) used.add(key);
    return candidate;
  }
  return undefined;
}

function panelOn(side: SnapshotSide, sideName: Side, items: readonly BookItem[], story: boolean): { side: SnapshotSide; panel: Panel } {
  const questions = items.length;
  const template = side.template;
  const original = template.sides[sideName];
  const panel = !story && (questions >= 8 || original.places.some(place => "above" in place)) ? "dense-fraction" : "fraction";
  const example = exampleBox(sideName, panel);
  const top = example.y + example.h + PRINT_RULES.frame.gap;
  const used = original.places.slice(0, questions);
  const first = Math.min(...used.map(place => place.slot.y));
  const last = Math.max(...used.map(place => place.slot.y));
  const gap = Math.max(0, top - first);
  const shifted = original.places.map(place => {
    const remaining = first === last ? 1 : Math.max(0, (last - place.slot.y) / (last - first));
    return movedDown(place, gap * remaining);
  });
  const positions = shifted.map((place, index) => {
    if (!("rewrite" in place) && !("above" in place)) return place;
    const next = shifted.find(other => other.slot.x === place.slot.x && other.slot.y > place.slot.y);
    if (!next) return place;
    const slot = { ...place.slot, h: Math.min(place.slot.h, next.slot.y - place.slot.y) };
    if (!("above" in place) || !place.work) return { ...place, slot };
    const face = items[index]?.face;
    const lines = Math.max(face?.kind === "bracket" ? face.workLines : 0, pairedDivisionTemplate(template.id) ? DIVISION_REVIEW.workLines : 0);
    // Keep the writing lines and leave the marking clearance available to the measured row fitter.
    const height = Math.max(lines * PRINT_RULES.workLine, next.slot.y - place.work.y - 14);
    const work = { ...place.work, h: Math.min(place.work.h, height) };
    return { ...place, slot, work };
  });
  return { side: { ...side, template: { ...template, sides: {
    ...template.sides, [sideName]: { ...original, places: positions, example },
  } } }, panel };
}

/** Reserve the example prompts across the book, then fill each newly required panel. */
export function presentRequiredSolutions(presented: readonly PlannedSheet[], source: readonly PlannedSheet[],
  requirements: ReadonlyMap<string, SolutionRequirement>, used: Set<string>): Presented {
  const problems: string[] = [];
  const sheets = presented.map((entry, index): SolutionSheet => {
    const solutionPanels: Partial<Record<Side, Panel>> = {};
    const side = (name: Side): SnapshotSide => {
      const want = solutionRequirementFor(requirements, entry.sheet.id, entry.attempt, name);
      const current = entry.sheet[name];
      const existingPanel = current.template.sides[name].example;
      if (!want) return current;
      const existingForm = current.authoredExample && fractionSolutionForm(expressionFace(current.authoredExample.equation.split("=")[0].trim()));
      const coversFraction = !want.fractionForm || existingForm === want.fractionForm;
      if (existingPanel && coversFraction && (!want.story || current.authoredExample?.storyPrompt)) return current;
      const example = exampleOn(source[index].sheet[name], entry, want, used);
      if (!example) {
        problems.push("Sheet " + JSON.stringify(entry.sheet.id) + ", " + name + ", cannot provide an unused worked Solution.");
        return current;
      }
      if (existingPanel) return { ...current, authoredExample: example };
      const panel = panelOn(current, name, entry.items.filter(item => item.side === name), want.story);
      solutionPanels[name] = panel.panel;
      return { ...panel.side, authoredExample: example };
    };
    return { ...entry, sheet: { ...entry.sheet, front: side("front"), back: side("back") }, solutionPanels };
  });
  return problems.length ? { ok: false, problems } : { ok: true, sheets };
}
