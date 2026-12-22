import type { Prior } from "./memory";
import { answer, counts, diagnose, equation, nextQuestion, type Lesson } from "./lesson";
import { spell } from "./spoken";

export const teachingPrinciples = `Understand their method before deciding how to help. A number suggests a possible error, never its cause. Check what their words and actions support. A correct result can hide faulty reasoning. Distinguish a guess, a partial step and a worked explanation. Follow valid alternate methods on their own terms, even if they skip the board.
Choose what helps now. Listen during productive work, clear up ambiguity with a focused question, or explain a missing connection directly. Keep what they got right. If an explanation failed, change the representation or approach instead of rephrasing the question. Ease the demand when frustrated. If asked to show how, or after an impasse, work through as much as helps, including a verified solution when needed. Connect the steps to why they work. Leave room for the learner to take over.
Use the learner's own words and your previous attempts to decide what to try next. A suggestion from the adviser is optional and may arrive late. Follow the latest evidence. A visible cue is context, never a script. Keep a supported success separate from independent work.`;

const observations = {
  method: ["unknown", "place value", "compensation", "counting on", "decomposition", "other valid", "unclear"],
  demonstrated: ["unknown", "count", "exchange", "ones", "tens", "equivalence", "full reasoning", "guess"],
  obstacle: [
    "unknown",
    "order",
    "unchanged tens",
    "missed carry",
    "removed vs remaining",
    "count",
    "arithmetic",
    "none evident",
  ],
  previousHelp: ["unknown", "helped", "did not help", "not tried"],
  confidence: ["unknown", "tentative", "confident"],
  feeling: ["unknown", "frustrated", "bored", "engaged"],
  intent: ["working", "asking for help", "explaining", "correcting", "unclear"],
} as const;
type Reading = { [K in keyof typeof observations]: (typeof observations)[K][number] };
export const readingSchema = Object.fromEntries(
  Object.entries(observations).map(([key, values]) => [key, { type: "string", enum: values }]),
);
export function readDecision(raw: unknown) {
  if (!raw || typeof raw !== "object" || !("gesture" in raw) || typeof raw.gesture !== "string") return;
  const { gesture, ...fields } = raw;
  if (Object.keys(fields).length !== Object.keys(observations).length) return;
  for (const [key, values] of Object.entries(observations)) {
    if (!Object.hasOwn(fields, key) || !values.some((v) => v === Reflect.get(fields, key))) return;
  }
  return { gesture, reading: fields as Reading };
}

type Turn = { who: "learner" | "maya" | "overlapping Maya speech"; words: string };
export class LessonHistory {
  prior?: Prior;
  private recent: Turn[] = [];
  private readings: Reading[] = [];
  private actions: string[] = [];
  note(reading: Reading) {
    this.readings = [...this.readings.slice(-2), reading];
  }
  board(action: string) {
    this.actions = [...this.actions.slice(-5), action];
  }
  private previous?: {
    question: string;
    result: "checked" | "spoken" | "shown";
    boardHints: number;
    attempts: number;
    lastInterpretation?: Reading;
  };
  heard(text: string, overlap = "") {
    if (overlap) this.recent.push({ who: "overlapping Maya speech", words: overlap.slice(-480) });
    this.recent.push({ who: "learner", words: text.slice(-480) });
    this.recent = this.recent.slice(-6);
  }
  said(delta: string) {
    const last = this.recent.at(-1);
    if (last?.who === "maya") last.words = (last.words + delta).slice(-480);
    else this.recent = [...this.recent.slice(-5), { who: "maya", words: delta.slice(-480) }];
  }
  offered(next: string | null) {
    const last = this.recent.at(-1);
    if (!next || last?.who !== "maya") return false;
    const parts = last.words.toLowerCase().replace(/([a-z])-([a-z])/g, "$1 $2").match(/[^.!?]+[.!?]*/g) ?? [];
    const question = parts.findLastIndex((part) => part.includes("?"));
    const at = question < 0 ? parts.length - 1 : question;
    let asked = (parts[at] ?? "").trim();
    if (/^(?:are you )?(?:ready|shall we|want to(?: try(?: it)?)?|up for it|sound good)\?$/.test(asked))
      asked = (parts[at - 1] ?? "") + asked;
    if (/\b(?:why|how(?! about)|what(?! about)|which|sense|explain|understand|notice|remember)\b/.test(asked)) return false;
    const [left, right] = (next.match(/\d+/g) ?? []).map((n) => "(?:" + n + "|" + spell(Number(n)) + ")");
    const named = new RegExp(
      "\\b(?:try|do|solve|tackle|work on|on to|how about|what about|ready for)(?: (?:this|it|one|with|next|problem|question))*[ ,:]*" +
        left +
        "\\b.*\\b" +
        right +
        "\\b",
    );
    const another =
      /\b(?:one more|another)(?= ?[?.!]|$)|\b(?:another|next|new|different|fresh|one more) (?:\w+ )?(?:one|problem|question)\b|\b(?:try|do) (?:\w+ )?one on your own\b/;
    return another.test(asked) || named.test(asked);
  }
  advance(s: Lesson) {
    this.previous = {
      question: equation(s),
      result: s.solved ? "checked" : s.spoken === undefined ? "shown" : "spoken",
      boardHints: s.hints,
      attempts: s.attemptCount,
      lastInterpretation: this.readings.at(-1),
    };
    this.actions = [];
    this.readings = [];
    this.recent = [];
  }
  evidence(latest: string) {
    const last = this.recent.at(-1);
    return {
      priorPractice: this.prior,
      previousProblem: this.previous,
      boardActions: this.actions,
      tentativeReadings: this.readings,
      recent: last?.who === "learner" && last.words === latest.slice(-480) ? this.recent.slice(0, -1) : this.recent,
      learner: latest.slice(-480),
    };
  }
}

const aloud = (n: number) => n + " (" + spell(n) + ")";
const count = (n: number, noun: string) => n + " " + (n === 1 ? noun.slice(0, -1) : noun);

export function brief(s: Lesson) {
  const { left, right } = s;
  const result = answer(s);
  const ones = right % 10;
  const tens = right - ones;
  const round = tens + 10;
  const extra = round - right;
  const trade = counts({ ...s, traded: true });
  const [now, kept] = [counts(s), result % 10];
  const question = "The question is " + aloud(left) + (s.add ? " plus " : " minus ") + aloud(right) + ". The answer is ";
  const ways = s.add
    ? [
        `Bundling: ${left % 10} + ${ones} = ${(left % 10) + ones}, so ${kept} ones stay and a new ten joins, making ${trade.tens} tens.`,
        `Rounding: ${left} + ${round} = ${left + round}, then take ${extra} off.`,
        `Splitting: ${left} + ${tens} = ${left + tens}, then ${ones} more.`,
        `Moving ${extra}: ${left - extra} + ${round} is the same total.`,
      ]
    : [
        `Trading: ${left} is also ${trade.tens} tens and ${trade.ones} ones. Take ${ones} ones, ${kept} stay. Take ${tens / 10} tens, ${(result - kept) / 10} stay.`,
        `Rounding: ${left} − ${round} = ${left - round}, then give ${extra} back.`,
        `Splitting: ${left} − ${tens} = ${left - tens}, then ${ones} more off, in any pieces.`,
        `Counting up: ${right} to ${round} is ${extra}, then ${left - round} more to ${left}.`,
      ];
  const last = s.attempts.at(-1);
  const next = nextQuestion(s);
  return [
    question + aloud(result) + ". Private until they reach it or ask to see it worked out.",
    "Ways that work. " + ways.join(" "),
    `On the board now: ${count(now.tens, "tens")} and ${count(now.ones, "ones")}, ${s.traded ? "after a trade" : "no trade yet"}.` +
      (s.tens.length + s.ones.length ? ` Crossed out ${count(s.tens.length, "tens")} and ${count(s.ones.length, "ones")}.` : ""),
    last !== undefined && !s.solved ? `They checked ${last}, which is not right. Possible slip: ${diagnose(s, last)}.` : "",
    s.solved || s.spoken !== undefined
      ? "They have the right answer." + (next ? " Offer the next problem once." : " Wrap up warmly.")
      : s.round
        ? "Independent practice. Let them try before helping."
        : "",
    next
      ? `The next problem, once this one is right and they want it, is ${next}. Use only that one. Never make one up.`
      : "There are no more problems after this one. Never make one up.",
    s.slow ? "They are finding this hard. Slow down and make it easier." : "",
    s.quiet ? "Quiet mode is on. Stay silent." : "",
  ]
    .filter(Boolean)
    .join("\n");
}
