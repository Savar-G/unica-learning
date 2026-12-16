// An invented Level 5 bank with one sheet for each kind of page that can come back in a child's next book. All numbers and
// stories are invented. Each sheet can be printed first in a book, which makes it the opener of its topic.
import inventedSnapshot from "../fixtures/snapshot-invented-topic.json";

const READ = "Read each story. Write the answer in the box.";
const DIVISOR = { min: 2, max: 9 };

type Row = Record<string, unknown> & { items: number };
const side = (template: string, instruction: string, rows: Row[]) => ({
  template, instruction, rowOrder: "authored", rows,
  ...(/stories|singles/.test(template) ? {} : { rowFit: "balanced" }),
});
const practice = (id: string, template: string, shape: string, items: number, limits: unknown) => ({
  id, front: side(template, "Calculate. Write your answer.", [{ id: `${id}-front`, shape, items, limits }]),
  back: side(template, "Calculate. Write your answer.", [{ id: `${id}-back`, shape, items, limits }]),
});

const word = (text: string) => text.split(" ").map(part => ({ word: part }));
const SCENARIO = { id: "five-trays", kind: "five-trays", interest: "default", thing: { one: "bead", many: "beads" }, container: { one: "tray", many: "trays" }, place: "shelf", verb: "puts", unit: { one: "bead", many: "beads" }, quantityLimits: { groups: { min: 2, max: 9 }, each: { min: 4, max: 26 } } };
const TAPE = { ...SCENARIO, id: "five-tape", kind: "five-tape", thing: { one: "piece", many: "pieces" }, unit: { one: "m", many: "m" } };
/** The back of a story sheet has other situations than its front, so a front can open its topic with one of them. */
const JARS = { ...SCENARIO, id: "five-jars", kind: "five-jars", thing: { one: "button", many: "buttons" }, container: { one: "jar", many: "jars" }, unit: { one: "button", many: "buttons" } };
const RIBBON = { ...TAPE, id: "five-ribbon", kind: "five-ribbon" };
const wholeStory = (id: string, { kind, thing, container }: typeof SCENARIO) => ({
  id, scenarioKind: kind, unit: "[unit]", difficulty: 1,
  slots: { groups: { min: 3, max: 9 }, each: { min: 4, max: 12 } },
  solver: { op: "×", left: { slot: "groups" }, right: { slot: "each" } },
  phrasings: ["There are", "We filled"].map((start, i) => ({ id: `way-${i + 1}`, tokens: [...word(start), { math: "[groups]" }, ...word(`${container.many} with`), { math: "[each]" }, ...word(`${thing.many} in each ${container.one}. How many ${thing.many} are there in all?`)] })),
});
const fractionStory = (id: string, sum: [string, string], { kind }: typeof SCENARIO, thing: string) => ({
  id, scenarioKind: kind, unit: "[unit]", difficulty: 1, slots: {}, solver: { fractionSum: sum },
  phrasings: ["Mara cut", "Mara used"].map((start, i) => ({ id: `way-${i + 1}`, tokens: [...word(start), { math: sum[0] }, ...word(`m of ${thing}. Then came`), { math: sum[1] }, ...word("m more. How many metres is that in all?")] })),
});
const storySide = (rows: string[][], template: string) => side(template, READ, rows.map(questions => ({ id: questions[0], shape: "story", items: 1, limits: { questions } })));
const each = (ids: string[]) => ids.map(id => [id]);

const WHOLE = ["five-a", "five-b", "five-c", "five-d", "five-e", "five-f"];
const SUMS: [string, string][] = [["1/4", "1/8"], ["1/3", "1/6"], ["3/10", "1/5"], ["1/6", "1/4"], ["1/5", "1/10"], ["3/8", "1/4"]];
const FRACTIONS = SUMS.map((_, i) => `five-sum-${i + 1}`);
/** Other numbers for the back. The first two have the value of an answer that the page can ask, in another spelling. */
const OTHER_SUMS: [string, string][] = [["1/4", "1/8"], ["3/8", "1/8"], ["1/10", "1/5"], ["2/9", "1/3"], ["1/12", "1/3"], ["1/8", "1/2"]];
const OTHERS = OTHER_SUMS.map((_, i) => `five-other-${i + 1}`);
const ADD = { left: "fraction", right: "fraction", pairs: "any", relation: "any", regroup: "any", reduction: "any", bottom: { min: 2, max: 12 }, common: { min: 2, max: 60 }, whole: { min: 1, max: 4 } };

const GUIDED = { pairs: "any", relation: "multiple", regroup: "any", reduction: "any", result: "any", bottom: { min: 2, max: 12 }, common: { min: 2, max: 60 } };

const WARM_UP = [
  practice("five-multiply", "book-facts-2x8", "mul.line-recall", 16, { a: { min: 12, max: 999 }, b: DIVISOR, onesRowCarries: { min: 0, max: 2 } }),
  practice("five-divide", "book-facts-2x8", "div.fact", 16, { form: "line", order: "mixed", divisors: [2, 3, 4, 5, 6, 7, 8, 9], quotient: { min: 2, max: 9 } }),
  practice("five-check", "book-facts-2x8", "div.check", 16, { dividend: { min: 12, max: 999 }, divisor: DIVISOR, remainder: "any" }),
  practice("five-long-division", "division-review-2x3", "div.mental-bracket", 6, { dividend: { min: 12, max: 999 }, divisor: DIVISOR, remainder: "any" }),
  { id: "five-whole-stories", front: storySide(each(WHOLE.slice(0, 3)), "stories-1x3"), back: storySide(each(WHOLE.slice(3)), "stories-1x3") },
];
const MUL = { a: { min: 12, max: 999 }, b: DIVISOR, product: { min: 24, max: 8991 }, endsInZeroA: "allowed", endsInZeroB: "allowed", onesRowCarries: { min: 0, max: 2 }, zeroInsideProduct: "allowed" };
/** A page of six multiplications and four long divisions. */
export const MIXED_DIVISION = "five-mixed-division";
const mixedSide = (id: string) => side("book-mixed-division-6-4", "Calculate. Write your answer.", [
  { id: `${id}-multiply`, shape: "mul.line", items: 6, limits: MUL },
  { id: `${id}-divide`, shape: "div.mental-bracket", items: 4, limits: { dividend: { min: 12, max: 999 }, divisor: DIVISOR, remainder: "any" } },
]);
WARM_UP.splice(4, 0, { id: MIXED_DIVISION, front: mixedSide("mixed-front"), back: mixedSide("mixed-back") });

const FRACTION_WORK = [
  // Its guided rows print a sum whose answer a story of this topic can also have.
  practice("five-add", "book-guided-fractions", "frac.add-both-guided", 8, GUIDED),
  practice("five-rewrite-one", "fraction-rewrite-singles-2x6", "frac.rewrite", 12, { mode: "one", bottom: { min: 2, max: 12 }, target: { min: 2, max: 12 } }),
  { ...practice("five-rewrite-pair", "book-rewrite-pairs-1x8", "frac.rewrite", 8, { mode: "pair", bottom: { min: 2, max: 12 }, target: { min: 2, max: 60 } }),
    back: practice("five-rewrite-pair", "book-guided-fractions", "frac.add", 8, ADD).back },
  { id: "five-fraction-stories", front: storySide(each(FRACTIONS.slice(0, 3)), "fraction-stories-1x3"), back: storySide(FRACTIONS.slice(3).map((id, i) => [id, OTHERS[2 * i], OTHERS[2 * i + 1]]), "fraction-stories-1x3") },
];
/** Enough later sheets for a second book after the sheets above. */
const LATER = Array.from({ length: 16 }, (_, i) => practice(`five-later-${i + 1}`, "book-guided-fractions", "frac.add", 8, ADD));
/** The kinds of sheet that print a Solution only when they open a topic in a book. */
export const REPEATED_OPENERS = [...WARM_UP, ...FRACTION_WORK].map(sheet => sheet.id).filter(id => id !== "five-add");

export function levelFiveRepeatsSnapshot() {
  const sheets = [...WARM_UP, ...FRACTION_WORK, ...LATER].map((sheet, i) => ({ ...structuredClone(sheet), firstPage: 2 * i + 1 }));
  return {
    ...structuredClone(inventedSnapshot), id: "invented-level-5-repeats", level: { id: "invented-level-5", name: "5" },
    topics: [
      { id: "five-warm-up", code: "5-1", title: "Whole number practice", sheets: WARM_UP.map(sheet => sheet.id) },
      { id: "five-fractions", code: "5-4", title: "Fraction practice", sheets: FRACTION_WORK.map(sheet => sheet.id) },
      { id: "five-later", code: "5-5", title: "More fraction practice", sheets: LATER.map(sheet => sheet.id) },
    ],
    sheets,
    questions: [...WHOLE.map((id, i) => wholeStory(id, i < 3 ? SCENARIO : JARS)), ...SUMS.map((sum, i) => fractionStory(FRACTIONS[i], sum, i < 3 ? TAPE : RIBBON, i < 3 ? "tape" : "ribbon")),
      ...OTHER_SUMS.map((sum, i) => fractionStory(OTHERS[i], sum, RIBBON, "ribbon"))],
    scenarios: [SCENARIO, JARS, { ...TAPE, quantityLimits: {} }, { ...RIBBON, quantityLimits: {} }],
  };
}
