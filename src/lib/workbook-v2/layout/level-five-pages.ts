import { isWorkedStory, type AuthoredExample, type WorkedStory } from "../bank/authored-example";
import type { SnapshotSheet, SnapshotSide } from "../bank/snapshot";
import { physicalPageNumber } from "../assemble/physical-schedule";
import { answerLine, faceTokenText, isBookMathLine, isMixedBookDivision, LEVEL_FIVE_OPENERS, MIXED_REWRITE_TEMPLATE, type BookItem, type LevelFiveOpener, type Side } from "../contract";
import { STORY_SHAPE_ID } from "../shapes/story";
import type { PlannedSheet } from "./build-pages";
import { workedExample } from "./example";
import { isBookFractionTemplate, LEVEL_FIVE_DENSE_GUIDED_EXAMPLE, LEVEL_FIVE_FRACTIONS, LEVEL_FIVE_FRACTION_EXAMPLE, LEVEL_FIVE_GUIDED_EXAMPLE } from "./guided-fraction";
import { isSingleRewrites, repeatedPageSolution, singleRewriteSolution, underSolution } from "./level-five-openers";
import { workedStory } from "./worked-story";
import { askedFacts } from "./asked-facts";
import { BOOK_FRACTION_STORY_TEMPLATE, BOOK_STORY_TEMPLATE, FRACTION_STORY_TEMPLATE } from "./story-place";
import { exampleBox } from "./variants";
import type { PageTemplate } from "./template-types";

function compactExample(worked: NonNullable<ReturnType<typeof workedExample>>): AuthoredExample | undefined {
  if (worked.face.kind !== "equation") return undefined;
  const finished = worked.answer.parts.at(-1);
  const separator = worked.face.tokens.findIndex(token => "text" in token && token.text === "=");
  if (!finished || separator < 1 || (worked.answer.parts.length > 1 && finished.kind !== "fraction")) return undefined;
  const expression = worked.face.tokens.slice(0, separator).flatMap(token => "blank" in token ? [] : [faceTokenText(token)]).join("").replace(/\s*([+×÷−-])\s*/g, " $1 ");
  const filled = answerLine({ parts: [finished] });
  const last = worked.face.tokens.at(-1);
  // A rewrite leaves a printed denominator after its single numerator blank.
  const result = worked.answer.parts.length === 1 && last && !("blank" in last)
    ? worked.face.tokens.slice(separator + 1).map(token => "blank" in token ? filled : faceTokenText(token)).join("")
    : filled;
  const equation = `${expression} = ${result}`.replaceAll("⁄", "/");
  const steps = worked.steps.slice(0, -1).map(step => step.text);
  const normalized = (value: string) => value.replace(/\s/g, "").replaceAll("⁄", "/").replaceAll("−", "-");
  const firstStep = steps.find(step => normalized(step) !== normalized(equation));
  const lcm = /^LCM\((\d+),\s*(\d+)\)/.exec(equation);
  const explanation = lcm
    ? `List multiples of ${lcm[1]} and ${lcm[2]}. The first shared multiple is ${answerLine(worked.answer)}.`
    : firstStep ?? (equation.includes("×") ? "Multiply the top numbers, then multiply the bottom numbers." : steps[0]);
  return explanation ? { equation, explanation } : undefined;
}

function orderMixedFractionPractice(entry: PlannedSheet): readonly BookItem[] {
  // Level 5 ladder sheet 5-4 9a/9b mixes the two scaffolded rows into the unframed practice.
  if (entry.sheet.topic.code !== "5-4" || entry.sheet.firstPage !== 77) return entry.items;
  return (["front", "back"] as const).flatMap(side => {
    const onSide = entry.items.filter(item => item.side === side);
    const guided = onSide.filter(item => item.shape === "frac.rewrite" || item.shape === "frac.add-both-guided");
    if (onSide.length !== 7 || guided.length !== 2) return onSide;
    const plain = onSide.filter(item => !guided.includes(item));
    const before = side === "front" ? 2 : 4;
    return [...plain.slice(0, before), ...guided, ...plain.slice(before)].map((item, i) => ({
      ...item, number: i + 1, id: `${entry.sheet.id}/${entry.attempt}/${side}/${i + 1}`,
    }));
  });
}

/** The page that each practice page becomes when it opens its topic. */
const OPENER_OF = Object.fromEntries(Object.entries(LEVEL_FIVE_OPENERS).map(([id, { practice }]) => [practice, id])) as Readonly<Record<string, LevelFiveOpener>>;

/**
 * Preserve the questions selected from the bank and choose their print layout together, in book order. `levelSheets`
 * gives the whole level in order with its stories bound: a story page that opens its topic takes its Solution from there.
 * `problems` names each page that opens its topic with no Solution left to show. Without `levelSheets` the caller adds
 * the Solutions of those pages itself.
 */
export function levelFivePages(planned: readonly PlannedSheet[], templates: ReadonlyMap<string, PageTemplate>, levelSheets?: () => readonly SnapshotSheet[]): { sheets: PlannedSheet[]; problems: string[] } {
  const problems: string[] = [];
  let facts: ReadonlySet<string> | undefined;
  const asked = () => facts ??= new Set(planned.flatMap(({ items }) => items).flatMap(askedFacts));
  /** The worked story of each topic that a page opened so far. */
  const worked = new Map<string, WorkedStory>();
  /** The questions of each page, in the order of the book. */
  const pages = () => planned.flatMap(({ items }) => (["front", "back"] as const).map(side => items.filter(item => item.side === side)));
  const sheets = planned.map((entry, i) => {
    const { sheet } = entry;
    const items = orderMixedFractionPractice(entry);
    const opener = planned[i - 1]?.sheet.topic.id !== sheet.topic.id;
    // A page that opens its topic and has no panel of its own gets a Solution above the same questions, in any book and
    // also when the child meets it for the first time.
    const opened = (side: Side, value: SnapshotSide): SnapshotSide => {
      if (!levelSheets || !opener || side !== "front" || value.template.sides.front.example) return value;
      const id = OPENER_OF[value.template.id];
      const factPage = value.template.id === "book-facts-2x8";
      if (!id && !factPage) return value;
      const story = value.rows.every(row => row.shape.id === STORY_SHAPE_ID);
      const single = isSingleRewrites(sheet);
      const found = story ? workedStory(sheet.topic.code, levelSheets(), items, asked(), worked)
        : (single ? singleRewriteSolution(sheet, pages(), 2 * i) : repeatedPageSolution(sheet, items, asked(), factPage ? "fact" : LEVEL_FIVE_OPENERS[id].panel))
          ?? `every question for its Solution shows a fact or an answer that ${single ? "this page or a page beside it" : "the book"} asks`;
      if (typeof found === "string") {
        problems.push(`Sheet "${sheet.id}" opens topic ${sheet.topic.code}${entry.attempt > 1 ? " again" : ""}, and ${found}.`);
        return value;
      }
      const authoredExample = found;
      if (isWorkedStory(found)) worked.set(sheet.topic.code, found);
      const template = factPage ? { ...templates.get("example-book-facts-2x8")!, leftAnchored: value.template.leftAnchored } : underSolution(value.template, id);
      return { ...value, template, authoredExample };
    };
    const face = (side: Side): SnapshotSide => opened(side, practiceFace(side));
    const practiceFace = (side: Side): SnapshotSide => {
      const value = sheet[side];
      const { id } = value.template;
      if (id === "stories-1x3" || id === FRACTION_STORY_TEMPLATE) {
        const story = id === FRACTION_STORY_TEMPLATE ? BOOK_FRACTION_STORY_TEMPLATE : BOOK_STORY_TEMPLATE;
        return { ...value, template: templates.get(story)!, rowFit: "balanced" };
      }
      const lcm = id === "book-lcm-1x8" || id === "example-book-lcm-1x8" ||
        (value.template.fractionLayout === true && value.rows.every(row => row.shape.id === "lcm.pair"));
      if (!lcm && !value.template.fractionLayout && !isBookFractionTemplate(id)) {
        if (isBookMathLine(id) || isMixedBookDivision(id)) {
          const template = { ...value.template, leftAnchored: true as const };
          return { ...value, template, ...(id === MIXED_REWRITE_TEMPLATE && { rowFit: "balanced" as const }) };
        }
        if (id === "book-rewrite-pairs-1x8") return { ...value, template: { ...value.template, leftAnchored: true }, rowFit: "balanced" };
        return id === "fraction-rewrite-singles-2x6" ? { ...value, rowFit: "balanced" } : value;
      }
      const example = opener && side === "front";
      const withPanel = example || value.template.sides[side].example !== undefined;
      const guidedOpener = id === "example-book-guided-fractions";
      const onSide = items.filter(item => item.side === side);
      const denseGuided = withPanel && onSide.length === 8 &&
        onSide.some(({ answer }) => answer.parts.length > 1 && answer.parts.at(-1)?.kind === "fraction");
      const baseId = lcm ? withPanel ? "example-book-lcm-1x8" : "book-lcm-1x8"
        : guidedOpener ? id : withPanel ? "example-book-fractions-1x8" : "book-guided-fractions";
      const base = templates.get(baseId)!;
      const template = lcm ? { ...base, leftAnchored: true as const } : {
        ...base, id: guidedOpener ? LEVEL_FIVE_GUIDED_EXAMPLE : denseGuided ? LEVEL_FIVE_DENSE_GUIDED_EXAMPLE
          : withPanel ? LEVEL_FIVE_FRACTION_EXAMPLE : LEVEL_FIVE_FRACTIONS,
        ...(denseGuided && { sides: { ...base.sides, [side]: { ...base.sides[side], example: exampleBox(side, "dense-fraction") } } }),
      };
      const presented: SnapshotSide = { ...value, template, rowFit: "balanced" };
      if (!example || value.authoredExample) return presented;
      const source = { ...sheet, [side]: presented };
      // A restricted LCM continuation can use every result in its row.
      // Its example still needs a different pair within the same limits.
      const distinct = workedExample(source, side, onSide);
      const worked = distinct ?? (lcm ? workedExample(source, side, onSide, { allowSharedAnswer: true }) : null);
      const authoredExample = worked && compactExample(worked);
      return authoredExample ? { ...presented, authoredExample: distinct ? authoredExample : { ...authoredExample, allowSharedLcmAnswer: true } } : presented;
    };
    return { ...entry, items, printedFrontPage: physicalPageNumber(2 * i), sheet: { ...sheet, front: face("front"), back: face("back") } };
  });
  return { sheets, problems };
}
