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
const OTHER_SUMS: [string, string][] = [["1/4", "1/8"], ["3/8", "1/8"], ["1/10", "1/5"], ["2/9", "1/3"], ["1/13", "3/26"], ["1/14", "2/7"]];
const OTHERS = OTHER_SUMS.map((_, i) => `five-other-${i + 1}`);
const ADD = { left: "fraction", right: "fraction", pairs: "any", relation: "any", regroup: "any", reduction: "any", bottom: { min: 2, max: 12 }, common: { min: 2, max: 60 }, whole: { min: 1, max: 4 } };

const GUIDED = { pairs: "any", relation: "multiple", regroup: "any", reduction: "any", result: "any", bottom: { min: 2, max: 12 }, common: { min: 2, max: 60 } };

const REWRITE_ONE = { mode: "one", bottom: { min: 2, max: 12 }, target: { min: 2, max: 12 } };

/** The first sheet of the level. Its kind has a Solution in every book, also when the child meets it for the first time. */
const OPENING = "five-opening";
const WARM_UP = [
  practice(OPENING, "book-guided-fractions", "frac.add", 8, { ...ADD, bottom: { min: 13, max: 20 }, common: { min: 13, max: 380 } }),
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
WARM_UP.splice(5, 0, { id: MIXED_DIVISION, front: mixedSide("mixed-front"), back: mixedSide("mixed-back") });

const FRACTION_WORK = [
  // Its guided rows print a sum whose answer a story of this topic can also have.
  practice("five-add", "book-guided-fractions", "frac.add-both-guided", 8, GUIDED),
  { ...practice("five-rewrite-one", "fraction-rewrite-singles-2x6", "frac.rewrite", 12, REWRITE_ONE),
    back: side("book-guided-fractions", "Calculate. Write your answer.", [{ id: "five-rewrite-one-sums", shape: "frac.add-guided", items: 2, limits: GUIDED }, { id: "five-rewrite-one-back", shape: "frac.rewrite", items: 5, limits: REWRITE_ONE }]) },
  { ...practice("five-rewrite-pair", "book-rewrite-pairs-1x8", "frac.rewrite", 8, { mode: "pair", bottom: { min: 2, max: 12 }, target: { min: 2, max: 60 } }),
    back: practice("five-rewrite-pair", "book-guided-fractions", "frac.add", 8, ADD).back },
  { id: "five-fraction-stories", front: storySide(each(FRACTIONS.slice(0, 3)), "fraction-stories-1x3"), back: storySide(FRACTIONS.slice(3).map((id, i) => [id, OTHERS[2 * i], OTHERS[2 * i + 1]]), "fraction-stories-1x3") },
];
/** Enough later sheets for a second book after the sheets above. */
const LATER = Array.from({ length: 16 }, (_, i) => practice(`five-later-${i + 1}`, "book-guided-fractions", "frac.add", 8, ADD));
/** The kinds of sheet that print a Solution only when they open a topic in a book. */
export const REPEATED_OPENERS = [...WARM_UP, ...FRACTION_WORK].map(sheet => sheet.id).filter(id => id !== "five-add" && id !== OPENING);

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

/** Two things in two situations for the stories of one topic: its front tells the first three and its back the others. */
const situations = (id: string, one: string, many: string, metres: boolean) => ["tray", "jar"].map(container => ({ ...SCENARIO, id: `${id}-${container}`, kind: `${id}-${container}`, thing: { one, many }, unit: metres ? { one: "m", many: "m" } : { one, many }, container: { one: container, many: `${container}s` }, quantityLimits: {} }));
type Situation = ReturnType<typeof situations>[number];
const told = (id: string, { kind }: Situation, slots: Record<string, unknown>, solver: unknown, line: (string | { math: string })[]) => ({
  id, scenarioKind: kind, unit: "[unit]", difficulty: 1, slots, solver,
  phrasings: ["Today", "Now"].map((start, i) => ({ id: `way-${i + 1}`, tokens: [...word(start), ...line.flatMap((part): ({ word: string } | { math: string })[] => typeof part === "string" ? word(part) : [part])] })),
});
const AMOUNT = { min: 24, max: 96, multipleOf: 4 };
/** A total shared among a number of groups. */
const share = (id: string, at: Situation) => told(id, at, { amount: AMOUNT, groups: { min: 4, max: 4 } }, { op: "÷", left: { slot: "amount" }, right: { slot: "groups" } },
  [{ math: "[amount]" }, `${at.thing.many} are shared equally among`, { math: "[groups]" }, `${at.container.many}. How many ${at.thing.many} does each get?`]);
/** A total put in groups of a size. */
const group = (id: string, at: Situation) => told(id, at, { amount: AMOUNT, size: { min: 4, max: 4 } }, { op: "÷", left: { slot: "amount" }, right: { slot: "size" } },
  [{ math: "[amount]" }, `${at.thing.many} are put in ${at.container.many} of`, { math: "[size]" }, `How many ${at.container.many} are full?`]);
/** Two steps: a Solution never shows one, nor a part of one. */
const leftOver = (id: string, at: Situation) => told(id, at, { groups: { min: 2, max: 6 }, each: { min: 10, max: 14, multipleOf: 2 } }, { op: "remainder", left: { op: "×", left: { slot: "groups" }, right: { slot: "each" } }, right: { number: 8 } },
  [{ math: "[groups]" }, `${at.container.many} hold`, { math: "[each]" }, `${at.thing.many} each. They are packed in eights. How many ${at.thing.many} are left over?`]);
const times = (id: string, at: Situation) => told(id, at, { groups: { min: 3, max: 9 }, each: { min: 4, max: 12 } }, { op: "×", left: { slot: "groups" }, right: { slot: "each" } },
  [{ math: "[groups]" }, `${at.container.many} hold`, { math: "[each]" }, `${at.thing.many} each. How many ${at.thing.many} are there in all?`]);
const sum = (id: string, at: Situation, parts: string[]) => told(id, at, {}, { fractionSum: parts },
  [{ math: parts[0] }, `m of ${at.thing.one} is on a ${at.container.one}. Then comes`, { math: parts[1] }, "m more. How many metres is that in all?"]);
const part = (id: string, at: Situation, fraction: [number, number], count: number) => told(id, at, { count: { min: count, max: count } }, { op: "×", left: { fraction }, right: { slot: "count" } },
  ["Each", at.thing.one, "is", { math: { "1,2": "½", "1,4": "¼", "3,4": "¾" }[fraction.join()]! }, "m long. There are", { math: "[count]" }, `${at.thing.many}. How many metres is that in all?`]);

type Told = ReturnType<typeof told>;
/** What the stories of a topic are about. A test tells the topic of a Solution by it. */
export const STORY_THINGS: Readonly<Record<string, string>> = { "5-1": "shell", "5-2": "marble", "5-3": "string", "5-4": "cord", "5-5": "wire", "5-16": "lace" };
/** The front tells the first list and the back the second. The third gives the first rows of the back another choice. */
const topic = (code: string, stories: (a: Situation, b: Situation) => [Told[], Told[], Told[]?], template = "stories-1x3") => {
  const id = `five-topic-${code}`, scenarios = situations(id, STORY_THINGS[code], `${STORY_THINGS[code]}s`, !["5-1", "5-2"].includes(code)), [front, back, also = []] = stories(scenarios[0], scenarios[1]);
  const questions = [...front, ...back, ...also];
  // A scenario limits the slots that its questions have.
  const limited = scenarios.flatMap(scenario => {
    const own = questions.filter(({ scenarioKind }) => scenarioKind === scenario.kind);
    return own.length ? [{ ...scenario, quantityLimits: Object.fromEntries(own.flatMap(({ slots }) => Object.keys(slots)).map(slot => [slot, { min: 1, max: 100 }])) }] : [];
  });
  return { code, id, scenarios: limited, questions, sheet: `${id}-stories`, sides: { front: storySide(each(front.map(q => q.id)), template), back: storySide(back.map((q, i) => [q, ...also.slice(i, i + 1)].map(({ id }) => id)), template) } };
};
const STORY_TOPICS = [
  topic("5-1", (a, b) => [[times("one-a", a), share("one-b", a), times("one-c", a)], [share("one-d", b), leftOver("one-e", b), leftOver("one-f", b)]]),
  topic("5-2", (a, b) => [[group("two-a", a), group("two-b", a), group("two-c", a)], [group("two-d", b), group("two-e", b), group("two-f", b)]]),
  topic("5-3", (a, b) => [[sum("three-a", a, ["1/8", "3/8"]), sum("three-b", a, ["1/6", "1/6"]), sum("three-c", a, ["3/10", "5/10"])], [sum("three-d", b, ["1/12", "5/12"]), sum("three-e", b, ["2/9", "4/9"]), sum("three-f", b, ["1/10", "3/10"])], [sum("three-g", b, ["1/14", "5/14"])]], "fraction-stories-1x3"),
  topic("5-4", (a, b) => [[sum("four-a", a, ["1/4", "3/8"]), sum("four-b", a, ["1/3", "1/6"]), sum("four-c", a, ["2/5", "3/10"])], [sum("four-d", b, ["1/2", "1/4"]), sum("four-e", b, ["1/3", "1/9"]), sum("four-f", b, ["1/5", "1/10"])], [sum("four-g", b, ["1/2", "1/7"]), sum("four-h", b, ["1/3", "1/12"]), sum("four-i", b, ["1/5", "1/15"])]], "fraction-stories-1x3"),
  // Both sides tell the one situation of the topic, so its Solution comes from the topic before it.
  topic("5-5", a => [[sum("five-a", a, ["3/4", "1/8"]), sum("five-b", a, ["1/4", "1/6"]), sum("five-c", a, ["1/2", "1/5"])], [sum("five-d", a, ["3/4", "1/20"]), sum("five-e", a, ["1/4", "5/12"]), sum("five-f", a, ["1/6", "1/12"])]], "fraction-stories-1x3"),
  topic("5-16", a => [[part("six-a", a, [1, 4], 8), part("six-b", a, [1, 2], 6), part("six-c", a, [3, 4], 12)], [part("six-d", a, [1, 4], 12), part("six-e", a, [1, 2], 10), part("six-f", a, [3, 4], 8)]]),
];
export const STORY_TOPIC_CODES = STORY_TOPICS.map(({ code }) => code);
export const storySheetOf = (code: string) => `five-topic-${code}-stories`;
/** A sheet that asks the sum of a fixed story as a bare equation, elsewhere in the book. */
export const BARE_SUMS = "five-bare-sums";
const BARE: Readonly<Record<string, ReturnType<typeof practice>>> = {
  "5-3": practice(BARE_SUMS, "book-guided-fractions", "frac.add", 6, { ...ADD, relation: "equal", regroup: "below", reduction: "required", bottom: { min: 10, max: 10 }, common: { min: 10, max: 10 } }),
  "5-16": practice(BARE_SUMS, "book-guided-fractions", "frac.mul", 4, { left: "fraction", right: "whole", whole: { min: 10, max: 10 }, bottom: { min: 5, max: 5 }, cancel: "any", wholeAnswer: "allowed" }),
};

/**
 * One topic for each kind of story page that a book can open with again, after a sheet of plain sums that opens the topic
 * in Workbook 1. `codes` leaves out the other topics. `bare` adds a sheet to the last topic that asks the
 * sum of its fixed story. `about` names another thing for the stories of the last topic.
 */
export function levelFiveStoriesSnapshot({ codes = STORY_TOPIC_CODES, bare = false, about }: { codes?: readonly string[]; bare?: boolean; about?: string } = {}) {
  const topics = STORY_TOPICS.filter(({ code }) => codes.includes(code));
  const sheets = topics.flatMap(({ id, sheet, sides }) => [practice(`${id}-opener`, "book-guided-fractions", "frac.add", 8, ADD), { id: sheet, front: sides.front, back: sides.back }]);
  const more = Array.from({ length: 24 }, (_, i) => practice(`five-more-${i + 1}`, "book-guided-fractions", "frac.add", 8, { ...ADD, bottom: { min: 13, max: 20 }, common: { min: 13, max: 380 } }));
  const last = [...(bare ? [BARE[codes.at(-1)!]] : []), ...more];
  const snapshot = {
    ...structuredClone(inventedSnapshot), id: "invented-level-5-stories", level: { id: "invented-level-5", name: "5" },
    topics: topics.map(({ id, code, sheet }, i) => ({ id, code, title: "Story practice", sheets: [`${id}-opener`, sheet, ...(i === topics.length - 1 ? last.map(one => one.id) : [])] })),
    sheets: [...sheets, ...last].map((sheet, i) => ({ ...structuredClone(sheet), firstPage: 2 * i + 1 })),
    questions: topics.flatMap(({ questions }) => questions), scenarios: topics.flatMap(({ scenarios }) => scenarios),
  };
  const thing = STORY_THINGS[codes.at(-1)!];
  return about ? JSON.parse(JSON.stringify(snapshot).replaceAll(thing, about)) as typeof snapshot : snapshot;
}
