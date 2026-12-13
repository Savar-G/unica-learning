// The pinned content and answer plan of the parent-journey pilot. Pure data and functions: no app code, no browser.
// Every placement question of the synthetic bank is a multiplication or division prompt in the printed notation the
// real bank freezes (□ for each answer box). The journey answers each question from this file, by its prompt.

/** Levels frozen as live workbooks, so the report can plan Workbook 1 and draw the road. */
export const LEVELS = ["3", "4", "5"];
export const LIVE_RANGE = "3-5";
export const PARENT = Object.freeze({
  email: "journey.parent@example.invalid", name: "Jordan Fixture", child: "Sam", grade: 4, country: "CA", subdivision: "BC",
});
export const QUESTIONS_PER_TOPIC = 16;
const KINDS = ["multiply-line", "divide-remainder", "multiply-column", "divide-exact"];

/** The 16 questions of topic `topic` (1-based) of level `level`. Every prompt in the bank is different. */
export function questionsFor(level, topic) {
  const kind = KINDS[(topic - 1) % KINDS.length];
  const out = [];
  for (let k = 1; k <= QUESTIONS_PER_TOPIC; k++) {
    const id = `pj-${level}-${topic}-${k}`;
    const base = 400 * (level - 3) + 20 * topic + k;
    const divisor = 2 + (k % 8);
    const bracket = k % 2 === 0;
    if (kind === "multiply-line") {
      out.push({ id, kind, prompt: `${base} × ${divisor} = □`, form: "number", answer: [String(base * divisor)] });
    } else if (kind === "multiply-column") {
      out.push({ id, kind, prompt: `${base}\n× ${divisor}`, form: "number", answer: [String(base * divisor)] });
    } else if (kind === "divide-remainder") {
      const remainder = 1 + (k % (divisor - 1));
      const dividend = base * divisor + remainder;
      const prompt = bracket ? `□ R □\n${divisor})${dividend}` : `${dividend} ÷ ${divisor} = □ R □`;
      out.push({ id, kind, prompt, form: "quotient_remainder", answer: [String(base), String(remainder)] });
    } else {
      const dividend = base * divisor;
      const prompt = bracket ? `□\n${divisor})${dividend}` : `${dividend} ÷ ${divisor} = □`;
      out.push({ id, kind, prompt, form: "number", answer: [String(base)] });
    }
  }
  return out;
}

/**
 * The mixed answer set, by topic code. "right" and "wrong" answer every question of the topic that way. "miss-first"
 * misses the topic's first question and answers the rest right. Topics not listed are answered right.
 * A Grade 4 child who knows Level 3 except one topic, starts Level 4 well and then stops knowing it: placed on Level 4.
 */
export const ANSWER_PLAN = Object.freeze({
  "3-13": "wrong",
  "4-6": "miss-first",
  ...Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`4-${i + 8}`, "wrong"])),
  ...Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`5-${i + 1}`, "wrong"])),
});

/** A wrong answer of the same shape: the right quotient or product plus one, a remainder kept. */
export function wrongAnswer(question) {
  const [first, ...rest] = question.answer;
  return [String(Number(first) + 1), ...rest];
}

/**
 * How the journey types the answer to `question`, the nth question it meets in its topic (0-based), and the nth
 * exact division of the run. Exact divisions take turns between a blank R (marked as R 0) and an explicit "0".
 */
export function plannedAnswer(question, topicCode, nthInTopic, nthExactDivision) {
  const plan = ANSWER_PLAN[topicCode] ?? "right";
  const right = plan === "right" || plan === "miss-first" && nthInTopic > 0;
  const boxes = right ? [...question.answer] : wrongAnswer(question);
  if (question.kind === "divide-exact") {
    // The R box shows for an exact division too. Leaving it blank must count as remainder 0.
    return { right, boxes: nthExactDivision % 2 === 0 ? [boxes[0], ""] : [boxes[0], "0"] };
  }
  return { right, boxes };
}
