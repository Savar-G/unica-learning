// An invented Level 5: 20 topics of 10 sheets that use the Level 5 page templates, with no question or wording of the real
// level. The stored-book hashes and the Workbook 1 to Workbook 2 check plan their books from it. A change here changes
// those hashes, so add a new level instead of editing this one.
type Span = readonly [min: number, max: number];
type Row = { shape: string; limits: Record<string, unknown> };
interface Design { template: string; instruction: string; items: number; rows: readonly Row[]; authoredExample?: { equation: string; explanation: string } }

const span = ([min, max]: Span) => ({ min, max });
const sum = (left: string, right: string, relation: string, common: Span): Row => ({ shape: "frac.add", limits: {
  bottom: span([2, Math.min(20, common[1])]), whole: { min: 1, max: 9 }, common: span(common), left, right, relation, regroup: "any", reduction: "any", pairs: "any" } });
const difference = (left: string, right: string, relation: string, borrow: string, common: Span): Row => ({ shape: "frac.sub", limits: {
  bottom: span([2, Math.min(20, common[1])]), whole: { min: 1, max: 9 }, common: span(common), left, right, relation, borrow, reduces: "allowed", equalWholes: "allowed", zero: "never" } });
const product = (left: string, right: string, bottom: Span): Row => ({ shape: "frac.mul", limits: {
  bottom: span(bottom), whole: { min: 1, max: 6 }, left, right, cancel: "any", wholeAnswer: "allowed" } });
const quotient = (left: string, right: string, bottom: Span): Row => ({ shape: "frac.div", limits: {
  bottom: span(bottom), whole: { min: 1, max: 6 }, left, right, cancel: "allowed", result: "any" } });
const guided = (shape: string, common: Span): Row => ({ shape, limits: {
  bottom: span([2, Math.min(20, common[1])]), common: span(common), relation: "multiple", regroup: "any", reduction: "any", pairs: "any", result: "any" } });
const rewrite = (mode: string, target: Span): Row => ({ shape: "frac.rewrite", limits: { bottom: { min: 2, max: 15 }, target: span(target), mode } });
const bracket: Row = { shape: "div.mental-bracket", limits: { dividend: { min: 12, max: 999 }, divisor: { min: 2, max: 9 }, remainder: "any" } };
const check: Row = { shape: "div.check", limits: { dividend: { min: 18, max: 999 }, divisor: { min: 2, max: 9 }, remainder: "some" } };
const multiples: Row = { shape: "lcm.pair", limits: { numbers: { min: 2, max: 20 }, form: "any" } };

const calculate = "Work out each answer.";
const design = (template: string, items: number, instruction: string, ...rows: Row[]): Design => ({ template, items, instruction, rows });
const lines = (...rows: Row[]) => design("fractions-1x8", 8, calculate, ...rows);
/** One span for the first three sheets of a topic, one for the next four and one for the last three. */
const stages = (first: Span, middle: Span, last: Span, make: (span: Span) => Design) => (sheet: number) => make(sheet < 3 ? first : sheet < 7 ? middle : last);

/** Half of a page at the hardest common bottom of its stage and half below it. */
const mixedSums = (left: string, right: string, low: Span, high: Span) => lines(sum(left, right, "unlike", high), sum(left, right, "unlike", low));
const opener = design("example-book-guided-fractions", 6, calculate, guided("frac.add-guided", [4, 10]));

/** The printed Level 5 has this many questions on the front and back of each sheet of its frames topic. */
const FRAME_ITEMS = [[6, 6], [12, 7], [6, 6], [6, 6], [6, 6], [7, 8], [8, 7], [8, 8], [7, 7], [8, 8]] as const;

/** What each side of a topic practises, from the place of its sheet in the topic (0 to 9). */
const TOPICS: readonly { title: string; side: (place: number, name: "front" | "back") => Design }[] = [
  { title: "Dividing in a bracket", side: place => place % 2 ? design("book-facts-2x8", 16, calculate, check) : design("division-review-2x3", 6, calculate, bracket) },
  { title: "Adding over one bottom", side: stages([7, 11], [9, 15], [13, 20], s => lines(sum("fraction", "fraction", "equal", s))) },
  { title: "Adding mixed numbers over one bottom", side: stages([7, 13], [9, 16], [13, 20], s => lines(sum("mixed", "fraction", "equal", s))) },
  { title: "Adding with a frame", side: (place, name) => {
    if (place === 0 && name === "front") return { ...opener, authoredExample: { equation: "1/3 + 1/6 = 2/6 + 1/6 = 3/6 = 1/2", explanation: "Multiply both numbers in 1/3 by 2. Then add." } };
    if (place === 1 && name === "front") return design("fraction-rewrite-singles-2x6", 12, "Fill in each missing number.", rewrite("one", [4, 12]));
    const items = FRAME_ITEMS[place][name === "front" ? 0 : 1];
    return stages([4, 10], [8, 14], [12, 20], s => design("book-guided-fractions", items, calculate,
      items === 6 ? guided(place % 2 ? "frac.add-both-guided" : "frac.add-guided", s) : sum("fraction", "fraction", "multiple", s)))(place);
  } },
  { title: "Common multiples and equal pairs", side: (place, name) => place < 5 ? design("fractions-1x8", 8, "Find the least common multiple.", multiples)
    : place === 5 && name === "front" ? design("book-rewrite-pairs-1x8", 8, "Write both fractions over one bottom number.", rewrite("pair", [12, 24]))
    : lines({ ...sum("mixed", "fraction", "unlike", [18, 24]), limits: { ...sum("mixed", "fraction", "unlike", [18, 24]).limits, bottom: { min: 2, max: 15 } } }) },
  { title: "Adding over two bottoms", side: place => place < 3 ? lines(sum("mixed", "fraction", "unlike", [12, 24])) : mixedSums("mixed", "fraction", [12, 23], [24, 24]) },
  { title: "Adding with unrelated bottoms", side: place => place < 3 ? lines(sum("mixed", "fraction", "coprime", [12, 24])) : place < 7 ? lines(sum("mixed", "fraction", "coprime", [20, 24])) : mixedSums("mixed", "fraction", [12, 23], [24, 24]) },
  { title: "Adding two mixed numbers", side: place => place < 3 ? lines(sum("mixed", "mixed", "unlike", [8, 12])) : place < 7 ? lines(sum("mixed", "mixed", "unlike", [12, 24])) : mixedSums("mixed", "mixed", [12, 23], [24, 24]) },
  { title: "Adding past one whole", side: stages([10, 24], [14, 24], [20, 24], s => lines(sum("mixed", "mixed", "unlike", s))) },
  { title: "Adding review", side: place => place < 3 ? lines(sum("mixed", "mixed", "unlike", [18, 24])) : mixedSums("mixed", "mixed", [12, 23], [24, 24]) },
  { title: "Subtracting over one bottom", side: stages([5, 9], [8, 12], [12, 18], s => lines(difference("mixed", "fraction", "equal", "never", s))) },
  { title: "Borrowing over one bottom", side: stages([5, 7], [6, 10], [9, 18], s => lines(difference("mixed", "fraction", "equal", "only", s))) },
  { title: "Subtracting over two bottoms", side: stages([6, 15], [8, 21], [12, 24], s => lines(difference("mixed", "mixed", "unlike", "never", s))) },
  { title: "Borrowing over two bottoms", side: stages([8, 24], [12, 24], [15, 24], s => lines(difference("mixed", "mixed", "unlike", "only", s))) },
  { title: "Multiplying fractions", side: stages([4, 8], [5, 9], [5, 9], s => lines(product("fraction", "fraction", s))) },
  { title: "Multiplying by a whole number", side: stages([5, 17], [8, 18], [10, 20], s => lines(product("fraction", "whole", s))) },
  { title: "Dividing fractions", side: stages([3, 8], [4, 9], [5, 12], s => lines(quotient("fraction", "fraction", s))) },
  { title: "Dividing mixed numbers", side: stages([3, 9], [4, 9], [5, 12], s => lines(quotient("mixed", "fraction", s))) },
  { title: "Multiplying and dividing", side: (place, name) => stages([5, 10], [5, 12], [6, 12], s => place === 0
    ? lines(name === "front" ? product("fraction", "fraction", s) : quotient("fraction", "fraction", s))
    : lines(product("fraction", "fraction", s), quotient("fraction", "fraction", s)))(place) },
  { title: "Adding and subtracting", side: (place, name) => stages([6, 12], [9, 15], [12, 18], s => place === 0
    ? lines(name === "front" ? sum("mixed", "fraction", "equal", s) : difference("mixed", "fraction", "equal", "never", s))
    : lines(sum("mixed", "fraction", "equal", s), difference("mixed", "fraction", "equal", "never", s)))(place) },
];
const SHEETS_PER_TOPIC = 10;
const sheetId = (topic: number, place: number) => `invented-${topic + 1}-${place + 1}`;

function side({ template, instruction, items, rows, authoredExample }: Design, name: string) {
  return { instruction, template, rowOrder: "authored", ...(template.startsWith("book-") && { rowFit: "balanced" }), ...(authoredExample && { authoredExample }), rows: rows.map((row, i) => ({ id: `${name}-${i + 1}`, shape: row.shape, items: items / rows.length, limits: structuredClone(row.limits) })) };
}

export function inventedLevelFive() {
  const places = Array.from({ length: SHEETS_PER_TOPIC }, (_, place) => place);
  return {
    format: 1 as const, id: "invented-level-five-v1", level: { id: "level-5", name: "5" },
    topics: TOPICS.map(({ title }, t) => ({ id: `invented-topic-${t + 1}`, code: `5-${t + 1}`, title, sheets: places.map(place => sheetId(t, place)) })),
    sheets: TOPICS.flatMap((topic, t) => places.map(place => ({
      id: sheetId(t, place), firstPage: 2 * (t * SHEETS_PER_TOPIC + place) + 1, front: side(topic.side(place, "front"), "front"), back: side(topic.side(place, "back"), "back"),
    }))),
  };
}

/** The same level as a version written for the new content rules. */
export function inventedNewRulesLevelFive() {
  const old = inventedLevelFive();
  return { ...old, level: { ...old.level, contentRules: "source-content-v1" as const } };
}

/**
 * The new-rules level with enough questions for every worked Solution that one question can show.
 *
 * Sheets 1 to 3 of topic 14 start at sixths. A full page leaves a low panel for the worked Solution, and of the questions
 * there only halves with thirds have working short enough for it.
 *
 * Its topics 19 and 20 mix two operations on a side, as the real level does. A book that opens such a topic on one of those
 * sides needs a Solution for each operation, a page prints one, and so the book is refused.
 */
export function inventedTwoOperationLevelFive() {
  const level = inventedNewRulesLevelFive();
  const roomy = new Set([0, 1, 2].map(place => sheetId(13, place)));
  for (const sheet of level.sheets) if (roomy.has(sheet.id)) for (const own of [sheet.front, sheet.back]) for (const row of own.rows) {
    row.limits = { ...row.limits, common: { min: 6, max: 15 } };
  }
  return { ...level, id: "invented-two-operation-level-five" };
}

/** The fronts that open topic 19 or 20 in some Workbook 2 of the cohort. */
const COHORT_OPENERS = [[18, 2], [18, 6], [19, 2], [19, 6]] as const;

/**
 * The same level made only for the test that publishes every Workbook 1 and 2 (workbook-v2-publish/two-book-cohort.cases.ts):
 * the fronts that open a topic there have one operation each, as sheet 1 of the topic has. So that test says nothing of a page
 * with two operations, which the real level has. two-book-cohort-parts.test.ts shows that a book is still refused there.
 */
export function inventedCohortLevelFive() {
  const level = inventedTwoOperationLevelFive();
  const single = new Set(COHORT_OPENERS.map(([topic, place]) => sheetId(topic, place)));
  for (const { id, front } of level.sheets) if (single.has(id)) {
    const [row] = front.rows;
    front.rows = [{ ...row, items: front.rows.reduce((sum, { items }) => sum + items, 0) }];
  }
  return { ...level, id: "invented-cohort-level-five" };
}
