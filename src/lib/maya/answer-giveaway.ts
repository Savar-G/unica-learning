// Whether Maya's words or board give the whole answer away (part C review and final checks of 2026-11-15), and the step
// values the child said first, which Maya may say back. The tutor core runs it on each message and board command.
import { PLACE_NAMES } from "@/lib/board";
import type { OperationPackage } from "@/lib/question-package";
import { comparisonWords } from "../question-package-comparison";
import { sessionClaim } from "./claim";
import { comparisonOf } from "./comparison";
import { namesValue } from "./say-check";
import { heardAnswers, type Session } from "./session";
import { stepFacts, tutorKind } from "./tutor";
import { placeDigitsSaid } from "./tutor-math";

/**
 * Maya's words or board give the whole answer away (part C review, 2026-11-15): a true equation whose result is the
 * answer, the answer as a number that is not a value of the work or an operand (and that the child has not said), or a
 * board that now holds every digit of the answer.
 */
// Final check 3 (2026-11-15): only a right final answer the child COMMITTED to (`committedRight`: the committed read the
// stance uses, or a result that stood) lets Maya say the answer back without giving it away. A number said in passing
// ("I have 24 crayons. Help me."), a denial ("My answer is not 24.") or another question's answer is no such answer.
export function tellsAnswer(base: Session, pkg: OperationPackage, texts: readonly string[], drawn: readonly string[], committedRight: boolean): boolean {
  // A word answer ("true", "yes", ">"): a statement of Maya's (not a question, not a choice "A or B") that holds the word
  // the child has not said yet gives it away (final check 1, 2026-11-15: "The answer is true. Circle true.").
  const word = (pkg.answer.value as { value?: unknown }).value;
  if (pkg.answer.value.type !== "number") {
    if (typeof word !== "string" || word.trim() === "") return false;
    const w = word.trim().toLowerCase();
    const holdsWord = (t: string, x: string) => new RegExp(`(^|[^a-z0-9])${x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9])`, "i").test(t);
    // Final check 5 (2026-11-15): any message of Maya's, a question too ("Do you agree the answer is true?"), that names
    // the answer word without naming the other choice word gives the answer. With no choice words code knows, only a
    // statement with no "or" counts (final check 1).
    const claim = sessionClaim(pkg);
    const op = comparisonOf(pkg);
    const others = claim ? [claim.other] : op ? comparisonWords(op).map((x) => x.toLowerCase()).filter((x) => x !== w) : null;
    // Final check 8 (2026-11-15), inverted: a sentence that names ANY choice word, a question too ("Will you circle the
    // first word: true or false?"), gives the answer by default. Only a proven open choice does not: the whole sentence
    // is one closed question form that offers the answer word and one other choice, each once, and picks neither ("Is it
    // true or false?", "True or false?"). A question mark and two words joined by "or" prove nothing alone.
    const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const openChoice = (x: string, o: string) => {
      const t = x.replace(/[‘’ʼ]/g, "'").trim().toLowerCase().replace(/\s+/g, " ");
      const pair = `(?:${esc(w)} or ${esc(o)}|${esc(o)} or ${esc(w)})`;
      const ask = "(?:is it|is that|is this|is the (?:answer|claim|statement|sentence)|which is it,|do you think it is|do you think it's)";
      // Also the two-question form that offers each choice once: "Is it true, or is it false?".
      const split = `(?:${ask} ${esc(w)},? or ${ask} ${esc(o)}|${ask} ${esc(o)},? or ${ask} ${esc(w)})`;
      return new RegExp(`^(?:(?:\\{name\\}|so|now|okay|ok),? )?(?:(?:${ask} )?${pair}|${split})\\?$`).test(t);
    };
    const gives = (x: string) => others
      ? (holdsWord(x, w) || others.some((o) => holdsWord(x, o))) && !others.some((o) => openChoice(x, o))
      : holdsWord(x, w);
    return !committedRight && texts.some(gives);
  }
  const answer = pkg.answer.value.value;
  const own = new Set<number>([...tutorKind(pkg).workValues(pkg), ...(pkg.operation.operands as unknown[]).filter((v): v is number => typeof v === "number")]);
  // Maya saying back the answer the child committed to gives nothing away.
  // Final check 8 (2026-11-15), inverted: before the child committed the right answer, any sentence of Maya's (a
  // question too) or note on the board that holds the answer value in any form, digits or words, gives the answer, also
  // when the value is a value of the work too ("The answer is 6.", "Write 6 on your paper." on 3 × 2). "hint" or "guided"
  // is recorded only when code proves the message holds no answer value.
  if (!committedRight && texts.some((x) => namesValue(x, answer))) return true;
  // Final check 5 (2026-11-15): a message that names every digit of the answer in its place, in any order, in digits or
  // words ("Write 2 in the tens place and 4 in the ones place", "2 tens and 4 ones"), gives the answer. A place quantity
  // that makes up another number of the question ("28 is 2 tens and 8 ones") names no digit of the answer.
  if (!committedRight && Number.isInteger(answer) && answer >= 0) {
    const named = new Map<number, Set<number>>();
    // A component Maya gave on an earlier turn still counts. A later child answer never erases that help.
    const all = [...base.turns.filter(t => t.speaker === "maya").map(t => t.text), ...texts];
    for (const group of all.flatMap((x) => placeDigitsSaid(x))) {
      const total = group.reduce((t, p) => t + p.n * p.place, 0);
      if (group.length > 1 && total !== answer && own.has(total)) continue;
      for (const p of group) if (!childOwnsDigit(base, p.place, p.n)) named.set(p.place, (named.get(p.place) ?? new Set()).add(p.n));
    }
    const digitsOf = String(answer).split("").reverse().map(Number);
    if (digitsOf.every((d, k) => named.get(10 ** k)?.has(d))) return true;
  }
  const digits = String(Math.trunc(Math.abs(answer))).length;
  // The kinds name a place as the package does ("ten thousands"); the board names it with "_".
  return Number.isInteger(answer) && answer >= 0 && digits <= PLACE_NAMES.length && PLACE_NAMES.slice(0, digits).every((place, k) => !childOwnsDigit(base, 10 ** k, Math.floor(answer / 10 ** k) % 10) && (drawn.includes(`digit:${place}`) || drawn.includes(`digit:${place.replace(/_/g, " ")}`)));
}

/** Only a step value that code read as right, before Maya supplied it, belongs to the child. */
export function rememberChildFirst(s: Session): void {
  if (!s.tutor || !s.package || !s.turn) return;
  const facts = stepFacts(s.package);
  const maya = s.turns.filter(t => t.speaker === "maya").map(t => t.text);
  const keys = [...s.tutor.drawn, ...(s.tutor.sent ?? []).flatMap(x => x.keys)];
  const notes = keys.filter(k => k.startsWith("note:")).map(k => k.slice(5));
  const answer = s.package.answer.value;
  for (const a of heardAnswers(s)) {
    if (a.verdict !== "right" || a.value.type !== "number" || a.step === "result") continue;
    const st = facts.find(f => f.id === a.step);
    if (!st?.place || st.result !== a.value.value) continue;
    const k = PLACE_NAMES.findIndex(p => p.replace(/_/g, " ") === st.place);
    if (k < 0) continue;
    const value = a.value.value;
    // #1106 review: no grammar can prove that an earlier mention supplied nothing. Hold the exemption whenever
    // Maya's words or a board note already named the value, including a short result before another sentence.
    const given = keys.includes(`digit:${st.place}`) || keys.includes(`digit:${st.place.replace(/ /g, "_")}`) ||
      [...maya, ...notes].some(t => namesValue(t, value) || (answer.type === "number" && namesValue(t, answer.value)));
    if (!given && !s.tutor.childFirst?.includes(st.id)) (s.tutor.childFirst ??= []).push(st.id);
  }
}

/** The exemption is tied to the validated step and place, never to all occurrences of a work number. */
function childOwnsDigit(s: Session, place: number, value: number): boolean {
  if (!s.package || !s.tutor?.childFirst?.length) return false;
  const p = PLACE_NAMES[Math.log10(place)];
  return stepFacts(s.package).some(st => s.tutor!.childFirst!.includes(st.id) && st.place === p?.replace(/_/g, " ") && st.result === value);
}

/** Final check 9: the structural fields of a board command (its op and ids), which a child never sees. */
const BOARD_ID_FIELD = /^(?:op|id|ids|transactionId|[a-z]+Id)$/;
/** Final check 9 (2026-11-15): every text and value a board command holds, nested ones too, as text. */
export function boardTexts(cmd: unknown, key = ""): string[] {
  if (BOARD_ID_FIELD.test(key)) return [];
  if (typeof cmd === "string") return [cmd];
  if (typeof cmd === "number") return [String(cmd)];
  if (Array.isArray(cmd)) return cmd.flatMap((x) => boardTexts(x, key));
  if (cmd && typeof cmd === "object") return Object.entries(cmd as Record<string, unknown>).flatMap(([k, v]) => boardTexts(v, k));
  return [];
}
