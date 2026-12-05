// The child's v2 test screens (UNI-321), the parts with no React: the answer pad and its boxes, the arrow keys that switch
// boxes, when the box hint shows, the progress label and the end line. No server imports: safe for the browser and tests.
import type { PublicQuestionV2 } from "./types";

export type AnswerForm = PublicQuestionV2["form"];
export type PadKey = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "." | "-" | "del";

/** The pad, in the order it is drawn: digits, then the decimal point, minus and delete. Submit sits after them. */
export const PAD_KEYS: readonly PadKey[] = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", ".", "-", "del"];

/** What each box of an answer form is called on screen and to a screen reader. */
export const BOX_NAMES: Readonly<Record<AnswerForm, readonly string[]>> = {
  number: ["answer"],
  fraction: ["top number", "bottom number"],
  quotient_remainder: ["quotient", "remainder"],
};

/** The most digits one box takes. */
export const MAX_BOX_DIGITS = 9;

/** A box after one pad key: digits up to MAX_BOX_DIGITS, one decimal point ("0." when it comes first), and a minus that toggles. */
export function applyPadKey(value: string, key: PadKey): string {
  if (key === "del") return value.slice(0, -1);
  if (key === "-") return value.startsWith("-") ? value.slice(1) : `-${value}`;
  if (key === ".") return value.includes(".") ? value : `${value === "" || value === "-" ? `${value}0` : value}.`;
  return value.replace(/\D/g, "").length >= MAX_BOX_DIGITS ? value : value + key;
}

/** A box has a value once it holds a digit: a lone minus or decimal point is still empty. */
export const boxFilled = (value: string): boolean => /\d/.test(value);

/** The boxes of the question on screen and the one that takes the next key. */
export interface Boxes { focus: number; values: string[] }

export const emptyBoxes = (form: AnswerForm): Boxes => ({ focus: 0, values: BOX_NAMES[form].map(() => "") });
export const pressBox = (boxes: Boxes, key: PadKey): Boxes => ({ ...boxes, values: boxes.values.map((v, i) => (i === boxes.focus ? applyPadKey(v, key) : v)) });
/** The next (1) or previous (-1) box, wrapping round. */
export const moveFocus = (boxes: Boxes, step: 1 | -1): Boxes => ({ ...boxes, focus: (boxes.focus + step + boxes.values.length) % boxes.values.length });
export const focusBox = (boxes: Boxes, focus: number): Boxes => (boxes.focus === focus ? boxes : { ...boxes, focus });
/** Submit is allowed only when every box has a value. */
export const allFilled = (boxes: Boxes): boolean => boxes.values.every(boxFilled);

/** The boxes as the server marks them: a trailing decimal point ("3.") is dropped. */
export const serverBoxes = (values: readonly string[]): string[] => values.map((v) => v.replace(/\.$/, ""));

/** On a two-box question every arrow key switches boxes: down or right to the next, up or left to the previous (D6). */
export const ARROW_STEP: Readonly<Record<string, 1 | -1>> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

export const isTwoBox = (form: AnswerForm): boolean => BOX_NAMES[form].length === 2;

/** The box hint shows on this many two-box questions of a test; screen readers hear it on every one (D7). */
export const BOX_HINT_QUESTIONS = 3;
/** Whether the box hint is visible, given how many two-box questions this test showed before this one. */
export const boxHintVisible = (twoBoxBefore: number): boolean => twoBoxBefore < BOX_HINT_QUESTIONS;

/** The progress row has this many dots (D8). */
export const PROGRESS_DOTS = 12;
/** D8 dropped "about" from the label; the founders may bring it back, so the word lives only here. */
export const PROGRESS_SAYS_ABOUT = false;

export const questionsLeftLabel = (left: number): string => `${PROGRESS_SAYS_ABOUT ? "about " : ""}${left} question${left === 1 ? "" : "s"} left`;

/** How many of the dots are done after `answered` questions with about `left` to go. */
export const doneDots = (answered: number, left: number): number => Math.min(PROGRESS_DOTS, Math.round((answered / Math.max(1, answered + left)) * PROGRESS_DOTS));

/** The end screen's heading (D9). */
export const endHeading = (name: string | null): string => (name ? `Great job, ${name}. You did it!` : "Great job. You did it!");
