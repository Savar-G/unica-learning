export const LEVELS = ["3", "4", "5"];
export const LIVE_RANGE = "3-5";
export const PARENT = Object.freeze({
  email: "journey.parent@example.invalid", name: "Jordan Fixture", phone: "+16045550123", child: "Sam", grade: 4, country: "CA", subdivision: "BC",
});
export const minQuestions = topic => ([7, 13, 20].includes(topic) ? 15 : 8);
const KINDS = ["multiply-line", "divide-remainder", "multiply-column", "divide-exact"];
export const kindOf = topic => KINDS[(topic - 1) % KINDS.length];
const LAYOUTS = ["line", "bracket"];
export const REMAINDER_CELLS = [6, 7, 8, 9].flatMap(divisor => LAYOUTS.flatMap(layout =>
  [{ min: 2, max: 5 }, { min: 6, max: 9 }].map(quotient => ({ divisor, layout, quotient }))));
export const EXACT_CELLS = [2, 3, 4, 5, 6, 7, 8, 9, 10].flatMap(divisor => LAYOUTS.map(layout => ({ divisor, layout })));

export function rowsFor(level, topic) {
  const kind = kindOf(topic);
  const id = `pj-${level}-${topic}`;
  const a = 110 + 200 * (level - 3) + 10 * topic;
  if (kind === "multiply-line") {
    return [{ id, shape: "mul.line", form: "number", limits: { a: { min: a, max: a + 7 }, b: { min: 2, max: 9 },
      product: { min: 20, max: 89910 }, onesRowCarries: { min: 0, max: 2 }, endsInZeroA: "allowed", endsInZeroB: "never", zeroInsideProduct: "allowed" } }];
  }
  if (kind === "multiply-column") {
    return [{ id, shape: "mul.column", form: "number", limits: { digits: { min: 3, max: 3 }, a: { min: a, max: a + 7 }, b: { min: 2, max: 9 },
      carries: { min: 0, max: 3 }, carryIntoTens: { min: 0, max: 8 }, carryIntoHundreds: { min: 0, max: 8 }, carryIntoThousands: { min: 0, max: 8 },
      product: { min: 100, max: 9999 }, zeroInProduct: "allowed", wholeTens: "allowed" } }];
  }
  const nth = 5 * (level - 3) + Math.floor((topic - (kind === "divide-remainder" ? 2 : 4)) / 4);
  if (kind === "divide-remainder") {
    const { divisor, layout, quotient } = REMAINDER_CELLS[nth];
    return [{ id, shape: "div.remainder", form: "quotient_remainder",
      limits: { dividend: { min: 10, max: 89 }, divisors: [divisor], quotient, remainder: "some", form: layout } }];
  }
  const cells = topic === 20 ? [6 * (level - 3) + 4, 6 * (level - 3) + 5] : [6 * (level - 3) + (nth - 5 * (level - 3))];
  return cells.map(cell => EXACT_CELLS[cell]).map(({ divisor, layout }) => ({ id: `${id}-${divisor}-${layout}`, shape: "div.fact",
    form: "number", limits: { divisors: [divisor], quotient: { min: 2, max: 10 }, order: "mixed", form: layout } }));
}

export const ANSWER_PLAN = Object.freeze({
  "3-13": "wrong",
  ...Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`4-${i + 8}`, "wrong"])),
  ...Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`5-${i + 1}`, "wrong"])),
});

export function wrongAnswer(question) {
  const [first, ...rest] = question.answer;
  return [String(Number(first) + 1), ...rest];
}

export function plannedAnswer(question, topicCode, nthExactDivision) {
  const plan = ANSWER_PLAN[topicCode] ?? "right";
  const right = plan !== "wrong";
  const boxes = right ? [...question.answer] : wrongAnswer(question);
  if (question.kind === "divide-exact") {
    return { right, boxes: nthExactDivision % 2 === 0 ? [boxes[0], ""] : [boxes[0], "0"] };
  }
  return { right, boxes };
}
