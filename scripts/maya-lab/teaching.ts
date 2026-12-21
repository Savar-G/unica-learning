import type { Prior } from "./memory";
import { equation, type Lesson } from "./lesson";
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
    result: "checked" | "spoken";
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
      result: s.solved ? "checked" : "spoken",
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
