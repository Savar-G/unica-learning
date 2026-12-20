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
const stages = (first: Span, middle: Span, last: Span, make: (span: Span) => Design) => (sheet: number) => make(sheet < 3 ? first : sheet < 7 ? middle : last);

const mixedSums = (left: string, right: string, low: Span, high: Span) => lines(sum(left, right, "unlike", high), sum(left, right, "unlike", low));
const opener = design("example-book-guided-fractions", 6, calculate, guided("frac.add-guided", [4, 10]));

const FRAME_ITEMS = [[6, 6], [12, 7], [6, 6], [6, 6], [6, 6], [7, 8], [8, 7], [8, 8], [7, 7], [8, 8]] as const;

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

export function inventedNewRulesLevelFive() {
  const old = inventedLevelFive();
  return { ...old, level: { ...old.level, contentRules: "source-content-v1" as const } };
}

function capCohortAnswer(row: ReturnType<typeof side>["rows"][number], mixedProducts: boolean) {
  const { shape, limits } = row;
  const product = shape === "frac.mul" && limits.right === "fraction";
  const quotient = shape === "frac.div" && limits.right === "fraction";
  if (!product && !quotient) return row;
  const { min, max } = limits.bottom as { min: number; max: number };
  if (product && mixedProducts) return { ...row, limits: { ...limits, left: "mixed", bottom: span([min, 7]) } };
  if (max <= (product ? 7 : 8)) return row;
  return { ...row, limits: { ...limits, bottom: span([min, Math.min(max, 11)]), cancel: product ? "some" : "only" } };
}

const cohortLateCommon: Readonly<Record<string, number>> = { "5-6": 30, "5-10": 28 };

export function inventedLevelFiveCohort() {
  const fixture = inventedNewRulesLevelFive();
  const mixedProductBacks = new Set(fixture.topics.find(({ code }) => code === "5-15")?.sheets);
  const commonBySheet = new Map(fixture.topics.flatMap(({ code, sheets }) => {
    const common = cohortLateCommon[code];
    return common === undefined ? [] : sheets.slice(7).map(id => [id, common] as const);
  }));
  return {
    ...fixture,
    id: "invented-level-five-cohort-v3",
    sheets: fixture.sheets.map(sheet => {
      const common = commonBySheet.get(sheet.id);
      const updatePractice = (side: typeof sheet.front, mixedProducts = false) => {
        const rows = side.rows.map(row => capCohortAnswer(row, mixedProducts));
        if (common === undefined) return { ...side, rows };
        const [upper, ...lower] = rows;
        return { ...side, rows: [{ ...upper, limits: { ...upper.limits, common: span([common, common]) } }, ...lower] };
      };
      return { ...sheet, front: updatePractice(sheet.front), back: updatePractice(sheet.back, mixedProductBacks.has(sheet.id)) };
    }),
  };
}
