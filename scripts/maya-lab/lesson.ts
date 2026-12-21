import type { Problem } from "./shared";

export type Place = "tens" | "ones";
export type Focus = Place | "trade" | "example" | "none" | "remove" | "remaining";
export type Lesson = {
  problem: Problem;
  revision: number;
  round: number;
  left: number;
  right: number;
  add: boolean;
  traded: boolean;
  tens: number[];
  ones: number[];
  attempts: number[];
  attemptCount: number;
  spoken?: number;
  focus: Focus;
  message: string;
  hints: number;
  slow?: boolean;
  solved: boolean;
  quiet: boolean;
};
export type Move =
  | { kind: "tile"; place: Place; index: number }
  | { kind: "answer"; value: number }
  | { kind: "trade" | "reset" | "next" | "hint" | "example" | "quiet" | "undo" };

const rounds = {
  "subtract-52-28": [
    [52, 28],
    [63, 37],
    [74, 49],
    [81, 54],
  ],
  "subtract-83-46": [
    [83, 46],
    [61, 25],
    [92, 67],
    [54, 38],
  ],
  "add-27-39": [
    [27, 39],
    [46, 28],
    [38, 47],
    [55, 26],
  ],
} as const;
export function createLesson(problem: Problem, round = 0): Lesson {
  const [left, right] = rounds[problem][round];
  return {
    problem,
    round,
    left,
    right,
    revision: 0,
    add: problem === "add-27-39",
    traded: false,
    tens: [],
    ones: [],
    attempts: [],
    attemptCount: 0,
    focus: "none",
    message: "",
    hints: 0,
    solved: false,
    quiet: false,
  };
}
export const hasNext = (state: Lesson) => state.round + 1 < rounds[state.problem].length;
export const nextQuestion = (s: Lesson) => (hasNext(s) ? equation(createLesson(s.problem, s.round + 1)) : null);
export const equation = (s: Lesson) => s.left + (s.add ? " + " : " − ") + s.right;
export const answer = (s: Lesson) => s.left + (s.add ? s.right : -s.right);
const tens = (n: number) => Math.floor(n / 10);
export function counts(s: Lesson) {
  const trade = s.traded ? (s.add ? 1 : -1) : 0;
  return {
    tens: tens(s.left) + (s.add ? tens(s.right) : 0) + trade,
    ones: (s.left % 10) + (s.add ? s.right % 10 : 0) - trade * 10,
  };
}

export function resumeLesson(problem: Problem, input: unknown): Lesson | null {
  if (input === undefined) return createLesson(problem);
  if (!input || typeof input !== "object") return null;
  const p = input as Record<string, unknown>;
  const natural = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
  if (
    p.problem !== problem ||
    !natural(p.round) ||
    p.round >= rounds[problem].length ||
    !natural(p.revision) ||
    p.revision > 1_000_000 ||
    !natural(p.hints) ||
    p.hints > p.revision ||
    typeof p.traded !== "boolean" ||
    typeof p.quiet !== "boolean" ||
    (p.slow !== undefined && typeof p.slow !== "boolean") ||
    !Array.isArray(p.attempts) ||
    !p.attempts.every((n) => natural(n) && n < 100)
  )
    return null;
  const s = createLesson(problem, p.round);
  s.revision = p.revision;
  s.hints = p.hints;
  s.traded = p.traded;
  s.quiet = p.quiet;
  const count = p.attemptCount ?? p.attempts.length;
  if (!natural(count) || count > p.revision || Math.min(16, count) !== p.attempts.length) return null;
  s.attemptCount = count;
  s.attempts = p.attempts;
  const totals = counts(s);
  for (const place of ["tens", "ones"] as const) {
    const marks = p[place];
    if (
      !Array.isArray(marks) ||
      new Set(marks).size !== marks.length ||
      !marks.every((n) => natural(n) && n < totals[place] && !s.add)
    )
      return null;
    s[place] = marks;
  }
  const focus = p.focus;
  if (
    focus !== "ones" &&
    focus !== "tens" &&
    focus !== "trade" &&
    focus !== "example" &&
    focus !== "none" &&
    focus !== "remove" &&
    focus !== "remaining"
  )
    return null;
  if ((focus === "remove" || focus === "remaining") && (s.add || !s.traded)) return null;
  s.focus = focus;
  s.slow = p.slow;
  const result = answer(s);
  s.solved = s.attempts.at(-1) === result;
  if (s.attempts.slice(0, -1).includes(result)) return null;
  if (p.spoken !== undefined) {
    if (p.spoken !== result || s.solved) return null;
    s.spoken = result;
  }
  if (s.solved) s.message = equation(s) + " = " + result;
  else if (p.message === "Try again" && s.attempts.length) s.message = p.message;
  else if (p.message === "Restore a ten before trading it." && s.tens.length === totals.tens) s.message = p.message;
  else if (
    !s.add &&
    s.traded &&
    s.ones.length > s.left % 10 &&
    p.message === "Restore enough ones to make a group of ten first."
  )
    s.message = p.message;
  return s;
}

export function readMove(input: unknown): Move | null {
  if (!input || typeof input !== "object" || !("kind" in input)) return null;
  const { kind } = input;
  switch (kind) {
    case "tile": {
      if (!("place" in input) || !("index" in input)) return null;
      const { place, index } = input;
      return (place === "tens" || place === "ones") &&
        typeof index === "number" &&
        Number.isInteger(index) &&
        index >= 0 &&
        index < 20
        ? { kind, place, index }
        : null;
    }
    case "answer": {
      if (!("value" in input)) return null;
      const { value } = input;
      return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 99 ? { kind, value } : null;
    }
    case "trade":
    case "reset":
    case "next":
    case "hint":
    case "example":
    case "quiet":
    case "undo":
      return { kind };
    default:
      return null;
  }
}

export function diagnose(s: Lesson, value: number) {
  if (value === answer(s)) return "correct";
  if (!s.add && value === (tens(s.left) - tens(s.right)) * 10 + (s.right % 10) - (s.left % 10)) return "reversed ones";
  if (value === answer(s) + (s.add ? -10 : 10)) return s.add ? "missed carry" : "forgot traded ten";
  return value % 10 === answer(s) % 10 ? "recheck tens" : "recheck ones";
}

function hint(s: Lesson): Focus {
  if (s.traded) return s.add || s.ones.length === s.right % 10 ? "tens" : "ones";
  if (s.focus === "trade") return "example";
  return s.focus === "ones" || s.focus === "tens" ? "trade" : "ones";
}

export function point(s: Lesson, focus: Focus): Lesson {
  if (s.solved || s.quiet || focus === "none") return s;
  const revised = focus === "trade" && s.traded ? hint(s) : focus;
  return {
    ...s,
    slow: false,
    spoken: undefined,
    focus: revised,
    hints: s.hints + 1,
    revision: s.revision + 1,
    message: "",
  };
}

export function move(s: Lesson, action: Move): Lesson {
  if (action.kind === "next")
    return (s.solved || s.spoken === answer(s)) && hasNext(s)
      ? { ...createLesson(s.problem, s.round + 1), revision: s.revision + 1, quiet: s.quiet }
      : s;
  if (action.kind === "quiet") return { ...s, slow: false, quiet: !s.quiet, revision: s.revision + 1, focus: "none" };
  if (s.solved) return s;
  const next: Lesson = { ...s, slow: false, spoken: undefined, revision: s.revision + 1, focus: "none", message: "" };
  switch (action.kind) {
    case "reset":
      return { ...next, tens: [], ones: [], traded: false };
    case "tile": {
      if (s.add || action.index >= counts(s)[action.place]) return s;
      const marked = s[action.place];
      next[action.place] = marked.includes(action.index)
        ? marked.filter((i) => i !== action.index)
        : [...marked, action.index];
      return next;
    }
    case "trade": {
      if (s.traded) return s;
      if (!s.add && s.tens.length === counts(s).tens) return { ...next, message: "Restore a ten before trading it." };
      const remaining = counts(s).tens - 1;
      return {
        ...next,
        traded: true,
        tens: s.tens.includes(remaining)
          ? [
              ...s.tens.filter((i) => i !== remaining),
              Array.from({ length: remaining }, (_, i) => i).find((i) => !s.tens.includes(i))!,
            ]
          : s.tens,
      };
    }
    case "undo":
      if (!s.traded) return s;
      if (!s.add && s.ones.length > s.left % 10)
        return { ...next, message: "Restore enough ones to make a group of ten first." };
      return { ...next, traded: false, ones: s.ones.map((_, i) => i) };
    case "hint":
    case "example":
      return point({ ...s, quiet: false }, action.kind === "example" ? "example" : hint(s));
    case "answer": {
      const issue = diagnose(s, action.value);
      next.attemptCount++;
      next.attempts = [...s.attempts.slice(-15), action.value];
      if (issue === "correct") return { ...next, solved: true, message: equation(s) + " = " + action.value };
      next.message = "Try again";
      if (s.quiet) return next;
      const repeated = s.attempts.some((previous) => diagnose(s, previous) === issue);
      if (repeated) return next;
      const focus =
        issue === "reversed ones"
          ? "ones"
          : issue === "forgot traded ten" || issue === "missed carry" || issue === "recheck tens"
            ? "tens"
            : "ones";
      const result = point(s, focus);
      return { ...result, attemptCount: next.attemptCount, attempts: next.attempts, message: next.message };
    }
  }
}

export function cue(s: Lesson) {
  if (s.solved) return s.message;
  if (s.quiet || s.spoken !== undefined) return "";
  if (s.slow) {
    if (s.focus === "tens")
      return s.tens.length ? "How many tens are still standing?" : "How many tens do you see now?";
    return s.ones.length ? "How many ones are still showing?" : "How many ones do you see now?";
  }
  const values = counts(s);
  if (!s.add && (s.ones.length || s.tens.length)) {
    const onesDone = s.ones.length === s.right % 10;
    const tensDone = s.tens.length === tens(s.right);
    if (s.focus === "ones" && onesDone) return "How many ones remain uncrossed?";
    if (s.focus === "tens" && tensDone) return "How many tens remain uncrossed?";
    if (s.focus === "none") {
      const marked = [
        s.tens.length && s.tens.length + (s.tens.length === 1 ? " ten" : " tens"),
        s.ones.length && s.ones.length + (s.ones.length === 1 ? " one" : " ones"),
      ]
        .filter(Boolean)
        .join(" and ");
      return "You crossed out " + marked + "." + (onesDone && tensDone ? " How many remain?" : "");
    }
  }
  if (s.focus === "remove") return "In " + s.right + ", which digit shows how many ones to take away?";
  if (s.focus === "remaining") return values.ones + " − " + (s.right % 10) + " = ?  How many ones stay?";
  if (s.focus === "example")
    return s.add
      ? "Smaller example · 8 + 5. Slide 2 ones across to make 10. How many ones are left over?"
      : "Smaller example · 13 − 6. Break one ten into ten ones. With the other three, can you take away six now?";
  if (s.focus === "trade")
    return s.add ? "Bundle ten loose ones into a new ten." : "Trade one ten for ten ones. The total stays the same.";
  if (s.focus === "ones")
    return s.add
      ? s.traded
        ? "How many ones remain after bundling the ten?"
        : "Find a group of ten among the loose ones."
      : s.ones.length > s.right % 10
        ? "Check how many ones you crossed out."
        : s.traded
          ? "Cross out " + (s.right % 10) + " ones in all."
          : "Start with " + (s.left % 10) + " ones. Can you take away " + (s.right % 10) + " without a trade?";
  if (s.focus === "tens")
    return s.add
      ? s.traded
        ? "Include the new ten in your count."
        : "Can ten loose ones make another ten?"
      : s.traded
        ? "A trade left " + values.tens + " tens before subtraction. How many tens need to go?"
        : "Trading one ten changes the tens column too. Which ten could you trade?";
  return "";
}

export function context(s: Lesson) {
  const regrouped = counts({ ...s, traded: true });
  return JSON.stringify({
    revision: s.revision,
    question: equation(s),
    privateAnswer: answer(s),
    objective: s.add ? "Bundle ten ones without changing the sum" : "Exchange a ten without changing the difference",
    privateChecks: {
      roundedRight: (tens(s.right) + 1) * 10,
      shiftedResult: s.left + (s.add ? 1 : -1) * (tens(s.right) + 1) * 10,
      adjustment: (s.add ? -1 : 1) * (10 - (s.right % 10)),
      inverse: s.add ? [answer(s), "-", s.right, "=", s.left] : [answer(s), "+", s.right, "=", s.left],
    },
    privateSteps: {
      regroupedOnes: regrouped.ones,
      regroupedTens: regrouped.tens,
      onesToRemove: s.add ? undefined : s.right % 10,
      visibleOnes: counts(s).ones - s.ones.length,
      remainingOnes: answer(s) % 10,
      remainingTens: tens(answer(s)),
    },
    stage: s.round ? "independent practice" : "guided practice",
    traded: s.traded,
    blocks: counts(s),
    crossedOut: { tens: s.tens.length, ones: s.ones.length },
    attempts: s.attempts.slice(-4),
    possibleError: !s.solved && s.attempts.length ? diagnose(s, s.attempts.at(-1)!) : undefined,
    solved: s.solved,
    spokenAwaitingConfirmation: s.spoken,
    practiceOffer: s.solved || s.spoken !== undefined ? nextQuestion(s) : null,
    anotherAvailable: hasNext(s),
    focus: s.focus,
    visibleCue: cue(s),
    slowDown: s.slow,
    helpCount: s.hints,
    quiet: s.quiet,
  });
}
