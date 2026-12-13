import type { AuthoredExample } from "../bank/authored-example";
import type { SnapshotSide } from "../bank/snapshot";
import { physicalPageNumber } from "../assemble/physical-schedule";
import { answerLine, faceTokenText, MIXED_DIVISION_TEMPLATE, MIXED_REWRITE_TEMPLATE, type Side } from "../contract";
import type { PlannedSheet } from "./build-pages";
import { workedExample } from "./example";
import { isBookFractionTemplate, LEVEL_FIVE_FRACTIONS, LEVEL_FIVE_FRACTION_EXAMPLE, LEVEL_FIVE_GUIDED_EXAMPLE } from "./guided-fraction";
import type { PageTemplate } from "./template-types";

function compactExample(worked: NonNullable<ReturnType<typeof workedExample>>): AuthoredExample | undefined {
  if (worked.face.kind !== "equation" || worked.answer.parts.length !== 1) return undefined;
  const equation = worked.face.tokens.map(token => "blank" in token ? answerLine(worked.answer) : faceTokenText(token))
    .join("").replaceAll("⁄", "/").replace(/\s*=\s*/g, " = ");
  const steps = worked.steps.slice(0, -1).map(step => step.text);
  const normalized = (value: string) => value.replace(/\s/g, "").replaceAll("⁄", "/").replaceAll("−", "-");
  const firstStep = steps.find(step => normalized(step) !== normalized(equation));
  const lcm = /^LCM\((\d+),\s*(\d+)\)/.exec(equation);
  const explanation = lcm
    ? `List multiples of ${lcm[1]} and ${lcm[2]}. The first shared multiple is ${answerLine(worked.answer)}.`
    : firstStep ?? (equation.includes("×") ? "Multiply the top numbers, then multiply the bottom numbers." : steps[0]);
  return explanation ? { equation, explanation } : undefined;
}

/** Preserve the questions selected from the bank and choose their print layout together, in book order. */
export function levelFivePages(planned: readonly PlannedSheet[], templates: ReadonlyMap<string, PageTemplate>): PlannedSheet[] {
  return planned.map((entry, i) => {
    const { sheet, items } = entry;
    const opener = planned[i - 1]?.sheet.topic.id !== sheet.topic.id;
    const face = (side: Side): SnapshotSide => {
      const value = sheet[side];
      const { id } = value.template;
      if (id === MIXED_DIVISION_TEMPLATE) {
        const original = value.template.sides[side];
        const places = original.places.map(place => "fixedMathCells" in place ? { ...place, fixedMathCells: undefined } : place);
        const template = { ...value.template, sides: { ...value.template.sides, [side]: { ...original, places } } };
        return { ...value, template };
      }
      if (!value.template.fractionLayout && !isBookFractionTemplate(id)) {
        return id === MIXED_REWRITE_TEMPLATE || id === "book-rewrite-pairs-1x8" || id === "fraction-rewrite-singles-2x6"
          ? { ...value, rowFit: "balanced" } : value;
      }
      const example = opener && side === "front";
      const lcm = value.rows.every(row => row.shape.id === "lcm.pair");
      const workedFraction = example || value.authoredExample !== undefined;
      const guidedOpener = id === "example-book-guided-fractions";
      const baseId = lcm ? example ? "example-book-lcm-1x8" : "book-lcm-1x8"
        : guidedOpener ? id : workedFraction ? "example-book-fractions-1x8" : "book-guided-fractions";
      const base = templates.get(baseId)!;
      const template = lcm ? base : {
        ...base, id: guidedOpener ? LEVEL_FIVE_GUIDED_EXAMPLE
          : workedFraction ? LEVEL_FIVE_FRACTION_EXAMPLE : LEVEL_FIVE_FRACTIONS,
      };
      const presented: SnapshotSide = { ...value, template, rowFit: "balanced" };
      if (!example || value.authoredExample) return presented;
      const worked = workedExample({ ...sheet, [side]: presented }, side, items.filter(item => item.side === side));
      const authoredExample = worked && compactExample(worked);
      return authoredExample ? { ...presented, authoredExample } : presented;
    };
    return { ...entry, printedFrontPage: physicalPageNumber(2 * i), sheet: { ...sheet, front: face("front"), back: face("back") } };
  });
}
