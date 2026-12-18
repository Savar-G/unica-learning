import { equivalent, operationText, type AnswerValue, type Operation, type OperationPackage, type WorkedStep } from "@/lib/question-package";
import { claimExample, claimStep, readClaim, type Claim } from "@/lib/maya-teaching/claim";
import { topicClaim } from "@/lib/maya-teaching/topic-claim";
import { topicOwnWork } from "./topic-work";
import type { Act, ChildAnswer } from "./proposal";
import { confirmWordsOnly, plainNumber, wholeTurn, wholeYes, type AnswerRead } from "./numbers";
import type { LineId, LineOffer, Slots } from "./lines";
import { spotWordsAsClaim } from "./spot-words";
import { spotStepHeard } from "./spot-error";
import { placeClaim } from "./place-value-claim";

export interface SessionClaim {
  choices: readonly [string, string];
  relation: "equal" | "greater" | "less";
  value: number;
  shown: number;
  holds: boolean;
  word: string;
  other: string;
}

type ClaimStep = Extract<WorkedStep, { kind: "claim-compare" }>;
const choice = (value: string): AnswerValue => ({ type: "choice", value });

export function sessionClaim(pkg: OperationPackage | null): SessionClaim | null {
  if (!pkg) return null;
  if (pkg.operation.kind === "place-value" && pkg.item?.format !== "spot-the-error") return placeClaim(pkg);
  const step = pkg.steps.find((s): s is ClaimStep => s.kind === "claim-compare");
  const region = pkg.item?.regions.find((r) => r.kind === "choice");
  if (!step || region?.kind !== "choice" || region.choices.length !== 2 || pkg.answer.value.type !== "choice") return null;
  const [first, second] = region.choices.map((c) => c.toLowerCase());
  const word = pkg.answer.value.value;
  if (word !== (step.holds ? first : second)) return null;
  return { choices: [first, second], relation: step.relation, value: step.value, shown: step.shown, holds: step.holds, word, other: word === first ? second : first };
}

const isClaimItem = (pkg: OperationPackage) => pkg.item?.format === "circle" && pkg.item.regions.some((r) => r.kind === "choice" &&
  r.choices.length === 2 && [["true", "false"], ["yes", "no"]].some(([a, b]) => r.choices.includes(a) && r.choices.includes(b)));

export function claimSessionPackage(pkg: OperationPackage): { pkg: OperationPackage } | { held: string } | null {
  if (pkg.operation.kind === "comparison" || !isClaimItem(pkg) || sessionClaim(pkg)) return null;
  const held = { held: "Maya cannot teach this circle question yet" };
  const claim = readClaim(pkg, pkg.operation) ?? topicClaim(pkg);
  if (!claim || !equivalent(pkg.answer.value, { type: "number", value: claim.value })) return held;
  const example = claimExample(claim, pkg);
  if (!example) return held;
  const work = (steps: WorkedStep[], c: Claim): WorkedStep[] =>
    [...steps.filter((s) => s.kind !== "result"), claimStep(c), { id: "result", kind: "result", value: choice(c.word) }];
  return {
    pkg: {
      ...pkg,
      answer: { value: choice(claim.word), accepted: [], unit: null },
      steps: work(pkg.steps, claim),
      wrongAnswers: [
        { value: choice(claim.other), cause: "claim", description: "Circles the other word.", step: "claim" },
        ...pkg.wrongAnswers.map((w) => ({ ...w, step: null })),
      ],
      easierExample: {
        text: claimSentence(example, operationText(example.operation)),
        operation: example.operation,
        answer: choice(example.word),
        steps: work(pkg.easierExample.steps, example),
      },
    },
  };
}

export function claimView(pkg: OperationPackage): OperationPackage {
  if (sessionClaim(pkg)) return pkg;
  const made = claimSessionPackage(pkg);
  return made && "pkg" in made ? made.pkg : pkg;
}

function claimSentence(c: Pick<SessionClaim, "choices" | "relation" | "shown">, expr: string): string {
  if (c.choices[0] === "true") return c.relation === "equal" ? `Is ${expr} = ${c.shown} true or false?` : `Is ${expr} ${c.relation} than ${c.shown}? True or false?`;
  return c.relation === "equal" ? `Is ${expr} = ${c.shown} right?` : `Is ${expr} ${c.relation} than ${c.shown}?`;
}

export const CLAIM_TEMPLATES = {
  "question.claim": ["First we work out {expr}.", "Let's work out {expr} first.", "We start with {expr}.", "Let's find {expr} first.", "First, let's find {expr}."],
  "question.claim.swap": [
    "{printed} is the same as {expr}.", "We can swap them: {printed} is the same as {expr}.", "{printed} makes the same number as {expr}.",
    "Swap the numbers: {printed} is the same as {expr}.", "{printed} and {expr} make the same number.",
  ],
  "example.intro.claim": [
    "Let's try an easier one first. {ask}", "Here's a smaller one to warm up. {ask}", "Let me show you an easier one. {ask}",
    "First, a smaller one. {ask}", "I'll show you an easier one first. {ask}",
  ],
  "example.claim": ["So {show}.", "And that's it: {show}.", "There we go: {show}.", "All done: {show}.", "So in the end, {show}."],
  "invite.claim.product": [
    "What is {expr}? Then we compare it with {shown}.", "Now find {expr}. Then we compare it with {shown}.",
    "What does {expr} make? Then we check {shown}.", "So what is {expr}? Then we look at {shown}.", "Put it together: what is {expr}? Then we check {shown}.",
  ],
  "point.claim.product": [
    "Put the parts together to get {expr}. Then compare it with {shown}.", "Your columns make {expr}. Then we compare it with {shown}.",
    "Join the parts of {expr}. Then we look at {shown}.", "Put your columns together for {expr}. Then check {shown}.",
    "The columns together make {expr}. Then compare it with {shown}.",
  ],
  "operation.claim.product": [
    "First find {expr}. Then we compare it with {shown}.", "We need {expr} first. Then we look at {shown}.",
    "Work out {expr}. Then check it against {shown}.", "Find {expr}. After that, compare it with {shown}.",
    "Let's finish {expr}. Then we check {shown}.",
  ],
  "invite.claim": ["{ask}", "Now check it. {ask}", "Last part. {ask}", "Let's check. {ask}", "Now the question. {ask}"],
  "point.claim": [
    "Compare {value} with {shown}. Circle {first} or {second}.", "We found {value}. The page says {shown}. Circle {first} or {second}.",
    "Look at {value} and {shown}. Circle {first} or {second}.", "Our number is {value}. The page has {shown}. Circle {first} or {second}.",
    "Check {value} against {shown}. Circle {first} or {second}.",
  ],
  "compare.claim": [
    "{compare} Circle {first} or {second}.", "Look: {compare} Circle {first} or {second}.", "Let's compare. {compare} Circle {first} or {second}.",
    "Here's the check. {compare} Circle {first} or {second}.", "{compare} Which word do you circle?",
  ],
  "answer.claim": [
    "Yes! {expr} = {value}. So you circle {word}.", "That's right: {expr} = {value}. You circle {word}.",
    "You got it! {expr} = {value}. It's {word}.", "Well done! {expr} = {value}. You circle {word}.", "Exactly! {expr} = {value}. The answer is {word}.",
  ],
  "write.claim": [
    "Please circle {word} on your page.", "Can you circle {word} on your page?", "Now circle {word} on your page.",
    "Go ahead and circle {word} on your paper.", "Circle {word} on your page, please.",
  ],
  "write.claim.yours": [
    "Please circle your answer on your page.", "Can you circle your answer on your page?", "Go ahead and circle your answer on your paper.",
    "Now circle your answer on your page.", "Circle your answer on your page, please.",
  ],
  "close.honest": [
    "This one is hard, and it's okay to stop. You can try the easier one on paper.",
    "This is a tricky one. It's fine to stop here. You could ask a grown-up to try it with you.",
    "This one is hard. We can stop for now. Try the easier one on your paper later.",
    "This one is tough, and stopping is fine. A grown-up can help you try it.",
    "This question is hard, and that's okay. Let's stop here. Try the smaller one on paper.",
  ],
  "confirm.claim.said": [
    "You said {heard}. Is {heard} the word you circle?", "I heard {heard}. Do you circle {heard}?", "So you circle {heard}?",
    "Is {heard} your answer?", "Just checking: do you circle {heard}?",
  ],
  "confirm.claim": [
    "Which word do you circle: {first} or {second}?", "Do you circle {first} or {second}?", "Which one is it: {first} or {second}?",
    "Tell me one word: {first} or {second}?", "Which word is your answer: {first} or {second}?",
  ],
} as const satisfies Record<string, readonly string[]>;
export type ClaimTemplateKey = keyof typeof CLAIM_TEMPLATES;

export type MakeOffer = (line: LineId, key: ClaimTemplateKey, vars: Record<string, string | number>, extra?: Omit<LineOffer, "line" | "texts" | "key">) => LineOffer;

const num = (n: number) => String(n);
const capital = (w: string) => w[0].toUpperCase() + w.slice(1);

function askOf(c: SessionClaim, expr: string): string {
  const [a, b] = c.choices;
  if (c.choices[0] === "true") return c.relation === "equal" ? `Is ${expr} = ${num(c.shown)} ${a} or ${b}?` : `Is ${expr} ${c.relation} than ${num(c.shown)}? ${capital(a)} or ${b}?`;
  return `${claimSentence(c, expr)} Circle ${a} or ${b}.`;
}

function targetAsk(c: SessionClaim, expr: string): string {
  const [a, b] = c.choices;
  if (c.relation !== "equal") return askOf(c, expr);
  return a === "true" ? `Is the sentence on your page ${a} or ${b}?` : `Is the sentence on your page right? Circle ${a} or ${b}.`;
}

function compareOf(c: Pick<SessionClaim, "relation" | "value" | "shown">): string {
  const [v, s] = [num(c.value), num(c.shown)];
  if (c.relation === "equal") return c.value === c.shown ? `${v} and ${s} are the same number.` : `${v} is not ${s}.`;
  const same = c.value === c.shown ? `${v} is the same as ${s}, not ${c.relation}.` : null;
  return same ?? (c.value > c.shown ? `${v} is greater than ${s}.` : `${v} is less than ${s}.`);
}

export function claimLines(pkg: OperationPackage, offer: MakeOffer) {
  const c = sessionClaim(pkg);
  if (!c) return null;
  const expr = operationText(pkg.operation);
  const ask = targetAsk(c, expr);
  const step = (id: string, level: 0 | 1 | 2): Pick<LineOffer, "slots" | "level"> => ({ slots: { step: id } as Slots, level });
  const vars = { expr, value: num(c.value), shown: num(c.shown), ask, word: c.word, compare: compareOf(c), first: c.choices[0], second: c.choices[1] };
  const example = sessionClaim({ ...pkg, steps: pkg.easierExample.steps, answer: { value: pkg.easierExample.answer, accepted: [], unit: null } });
  const exampleExpr = operationText(pkg.easierExample.operation);
  const printed = printedOrder(pkg);
  return {
    yesNo: c.choices[0] === "yes",
    question: (): LineOffer[] => [printed
      ? offer("question.problem", "question.claim.swap", { expr, printed }, { slots: {}, board: expr })
      : offer("question.problem", "question.claim", { expr }, { slots: {}, board: expr })],
    exampleIntro: (): LineOffer[] => (example ? [offer("example.intro", "example.intro.claim", { ask: askOf(example, exampleExpr) }, { slots: {}, board: exampleExpr })] : []),
    exampleResult: (id: string): LineOffer[] => (example ? [offer("example.step", "example.claim", { show: `we circle ${example.word}` }, { slots: { step: id } })] : []),
    claimStep: (id: string): LineOffer[] => [
      offer("step.invite", "invite.claim.product", vars, step(id, 0)),
      offer("step.point", "point.claim.product", vars, step(id, 1)),
      offer("step.operation", "operation.claim.product", vars, step(id, 2)),
    ],
    result: (): LineOffer[] => [
      offer("step.invite", "invite.claim", vars, step("result", 0)),
      offer("step.point", "point.claim", vars, step("result", 1)),
      offer("step.operation", "compare.claim", vars, step("result", 2)),
    ],
    answerRight: (): LineOffer[] => [offer("answer.right", "answer.claim", vars, { slots: {}, board: `${expr} = ${num(c.value)}` })],
    answerGive: (): LineOffer[] => [],
    writeAnswer: (): LineOffer[] => [offer("write.answer", "write.claim", vars)],
    writeYours: (): LineOffer[] => [offer("write.yours", "write.claim.yours", {})],
    which: (): LineOffer[] => [offer("confirm.claim", "confirm.claim", { first: c.choices[0], second: c.choices[1] })],
    honestClose: (): LineOffer[] => [offer("close.honest", "close.honest", {})],
    said: (word: string): LineOffer[] => (c.choices.includes(word) ? [offer("confirm.word", "confirm.claim.said", { heard: word }, { slots: { heard: word } })] : []),
  };
}

function printedOrder(pkg: OperationPackage): string | null {
  if (pkg.operation.kind !== "multiply") return null;
  const [a, b] = pkg.operation.operands;
  const text = pkg.text.replace(/\s+/g, " ");
  return !text.includes(`${a} × ${b}`) && text.includes(`${b} × ${a}`) ? `${b} × ${a}` : null;
}

export function claimShow(step: WorkedStep, expr: string, problem: "target" | "example" = "target"): string | null {
  if (step.kind !== "claim-compare") return null;
  return problem === "example" ? `${expr} = ${num(step.value)}. ${compareOf(step)}` : `${expr} = ${num(step.value)}. Now we compare it with ${num(step.shown)}.`;
}

const FORMS: Record<string, Record<string, string>> = {
  "true": { true: "true" }, "false": { false: "false" },
  yes: { yes: "yes", yeah: "yes", yep: "yes", yup: "yes" }, no: { no: "no", nope: "no" },
};
const ANY_WORD = /\b(?:true|false|yes|yeah|yep|yup|no|nope|nah|right|wrong|correct|incorrect)\b/g;
const HAS_WORD = new RegExp(ANY_WORD.source);
const NO_ANSWER = /\bno (?:idea|clue)\b|\b(?:don'?t|do not|dunno) know\b|\bdunno\b|\bnot sure\b/;
const HEDGE = /^(?:maybe|probably|perhaps|i think|i guess|i believe|is it|might be)\b/;
const COMMIT = /^(?:it'?s|it is|that'?s|that is|(?:the |my )?answer is|i say|i'?d say|i circle|i circled|i'?ll circle|i will circle|i would circle|i pick|i picked|i choose|i chose|we circle|circle|i tick|i ticked|i'?ll tick|i will tick|i would tick|we tick|tick)\s+/;
const FILLER = /^(?:(?:um+|uh+|oh|okay|ok|so|well),?\s+)+/;
const REASON = /^(?:because|since|cause|cuz|as)\b/;

export type WordRead = { word: string; committed: boolean } | { unclear: true } | null;

export function readClaimWord(text: string, choices: readonly [string, string], work: ClaimWork | null = null): WordRead {
  const t = text.toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, " ").trim();
  if (NO_ANSWER.test(t)) return null;
  const found = t.match(ANY_WORD) ?? [];
  if (found.length === 0) return null;
  const forms = Object.assign({}, ...choices.map((w) => FORMS[w])) as Record<string, string>;
  const mapped = new Set(found.map((w) => forms[w] ?? `other:${w}`));
  const words = [...mapped].filter((w) => !w.startsWith("other:"));
  if (words.length === 0) return null;
  if (mapped.size > 1 || t.includes("?") || /\b(?:not|isn'?t|n't)\s+(?:true|false|yes|no|right|correct)\b/.test(t)) return { unclear: true };
  const body = t.replace(FILLER, "").replace(/[.!]+$/, "").trim();
  if (HEDGE.test(body)) return { unclear: true };
  const word = words[0];
  const said = found[0] as string;
  const tailOk = (tail: string) => {
    const rest = tail.replace(/^[,.!;:]\s*/, "").trim();
    if (rest === "") return true;
    if (HAS_WORD.test(rest)) return false;
    return ownWork(rest.replace(REASON, "").trim(), work);
  };
  const committed = COMMIT.exec(body);
  if (committed) {
    const after = body.slice(committed[0].length);
    return after.startsWith(said) && tailOk(after.slice(said.length)) ? { word, committed: true } : null;
  }
  const so = new RegExp(`^(.*?),?\\s+so\\s+(?:it'?s\\s+|it is\\s+|the answer is\\s+|i circle\\s+)?${said}$`).exec(body);
  if (so) return !HAS_WORD.test(so[1]) && ownWork(so[1], work) ? { word, committed: true } : null;
  if (body.startsWith(said) && tailOk(body.slice(said.length))) return { word, committed: false };
  return null;
}

export interface ClaimWork {
  value: number;
  shown: number;
  operation: Operation;
  spotPackage?: OperationPackage;
}

const workOf = (c: SessionClaim | null, pkg: OperationPackage | null): ClaimWork | null =>
  c && pkg ? { value: c.value, shown: c.shown, operation: pkg.operation, ...(pkg.item?.format === "spot-the-error" ? { spotPackage: pkg } : {}) } : null;

const MORE_WORDS = "more|greater|bigger|larger";
const LESS_WORDS = "less|smaller|fewer";

function ownWork(raw: string, work: ClaimWork | null): boolean {
  const text = raw.replace(/[.!,;:]+$/, "").trim();
  if (text === "") return true;
  if (work === null) return false;
  if (work.spotPackage && spotStepHeard({ pkg: work.spotPackage, text, uncertain: false, value: work.value, resultAsked: null, shown: false })) return true;
  if (topicOwnWork(text, work.operation, (piece) => ownWork(piece, work))) return true;
  const same = (x: number | null, y: number) => x !== null && equivalent({ type: "number", value: x }, { type: "number", value: y });
  const bare = numberIn(text);
  if (bare !== null) return same(bare, work.value);
  if (claimStepHeard({ text, uncertain: false, operation: work.operation, value: work.value, resultAsked: null, shown: false })) return true;
  const pair = (a: string, b: string): [number, number] | null => {
    const [x, y] = [numberIn(a), numberIn(b)];
    if (x === null || y === null) return null;
    return (same(x, work.value) && same(y, work.shown)) || (same(x, work.shown) && same(y, work.value)) ? [x, y] : null;
  };
  const t = text.toLowerCase();
  const minus = /^(.+?)\s+(?:minus|take away|−|-)\s+(.+?)\s+(?:is|equals|makes|=)\s+(.+)$/.exec(t);
  if (minus) {
    const p = pair(minus[1], minus[2]);
    return p !== null && p[0] >= p[1] && same(numberIn(minus[3]), p[0] - p[1]);
  }
  const fits = (word: string, a: number, b: number) => (new RegExp(`^(?:${MORE_WORDS})$`).test(word) ? a > b : a < b);
  const than = new RegExp(`^(.+?)\\s+is\\s+(${MORE_WORDS}|${LESS_WORDS})\\s+than\\s+(.+)$`).exec(t);
  if (than) {
    const p = pair(than[1], than[3]);
    return p !== null && fits(than[2], p[0], p[1]);
  }
  const alone = new RegExp(`^(.+?)\\s+is\\s+(${MORE_WORDS}|${LESS_WORDS})$`).exec(t);
  if (alone) return (same(numberIn(alone[1]), work.value) && fits(alone[2], work.value, work.shown)) ||
    (same(numberIn(alone[1]), work.shown) && fits(alone[2], work.shown, work.value));
  const not = /^(.+?)\s+is\s+not\s+(.+)$/.exec(t);
  if (not) {
    const p = pair(not[1], not[2]);
    return p !== null && !same(p[0], p[1]);
  }
  const equal = /^(.+?)\s+is\s+(?:the same as\s+)?(.+)$/.exec(t);
  if (equal) {
    const p = pair(equal[1], equal[2]);
    return p !== null && same(p[0], p[1]);
  }
  return false;
}

const PLAIN_YES = /^(?:(?:um+|uh+|oh|okay|ok|well),?\s+)*(?:yes|yeah|yep|yup)(?:,?\s+(?:it is|that's it|i do))?[.!]*$/;

export interface ClaimTurn {
  pkg: OperationPackage | null;
  text: string | null;
  heardAsked: boolean;
  wordAsked: string | null;
  claimAsked?: boolean;
}

export function claimQuestionAsked(chosen: readonly Pick<LineOffer, "line" | "slots">[]): boolean {
  return chosen.some((o) => o.line === "confirm.claim" || (["step.invite", "step.point", "step.operation"].includes(o.line) && o.slots.step === "result"));
}

const wordText = (pkg: OperationPackage | null, text: string) => (pkg?.item?.format === "spot-the-error" ? spotWordsAsClaim(text) : text);

function wordIn(t: ClaimTurn): WordRead {
  const c = sessionClaim(t.pkg);
  if (!c || t.text === null) return null;
  if (t.wordAsked !== null && !t.heardAsked && c.choices.includes(t.wordAsked) && PLAIN_YES.test(t.text.toLowerCase().replace(/[’]/g, "'").trim())) {
    return { word: t.wordAsked, committed: true };
  }
  const read = readClaimWord(wordText(t.pkg, t.text), c.choices, workOf(c, t.pkg));
  return read && "word" in read && read.committed ? read : t.claimAsked === true ? read : null;
}

function committedWord(t: ClaimTurn): string | null {
  const read = wordIn(t);
  return read && "word" in read && read.committed ? read.word : null;
}

export const claimCommitted = (t: ClaimTurn): boolean => committedWord(t) !== null;

export function claimRead(t: ClaimTurn, base: AnswerRead): AnswerRead {
  const word = committedWord(t);
  if (word === null) return base;
  const w = choice(word);
  return { ...base, kept: [...base.kept, w], final: w, choice: false, outside: [...base.outside, w], sure: true };
}

export function claimConfirm(t: ClaimTurn): { kind: "which" } | { kind: "said"; word: string } | null {
  const read = wordIn(t);
  if (!read) return null;
  if ("unclear" in read) return { kind: "which" };
  return read.committed ? null : { kind: "said", word: read.word };
}

export function claimSaid(t: ClaimTurn): string | null {
  const c = sessionClaim(t.pkg);
  const read = t.text === null || !c ? null : readClaimWord(wordText(t.pkg, t.text), c.choices, workOf(c, t.pkg));
  return read && "word" in read ? read.word : null;
}

export const claimResultDone = (pkg: OperationPackage | null, done: readonly string[]): boolean => !!sessionClaim(pkg) && done.includes("claim");

export const claimUnclear = (t: ClaimTurn): boolean => claimConfirm(t) !== null;

export function claimAnswers(t: ClaimTurn, answers: readonly ChildAnswer[] | undefined, solvedRight: boolean): ChildAnswer[] | undefined {
  const c = sessionClaim(t.pkg);
  if (!c) return answers ? [...answers] : undefined;
  const own = (answers ?? []).filter((a) => !(a.step === "result" && (a.problem ?? "target") === "target"));
  const word = committedWord(t);
  const add: ChildAnswer[] = word && !(solvedRight && word === c.word) ? [{ value: choice(word), step: "result", verdict: word === c.word ? "right" : "wrong" }] : [];
  const out = [...own, ...add];
  return out.length > 0 ? out : undefined;
}

export function claimActs(pkg: OperationPackage | null, acts: Act[], stuck = false, exampleDue = false): Act[] {
  if (!sessionClaim(pkg)) return acts;
  const out = claimActsOf(acts, stuck);
  const closing = out.includes("close") && !out.some((a) => TEACHING.includes(a));
  if (!exampleDue) return out;
  if (closing) return ["example_step", ...out.filter((a) => a === "confirm")];
  return out.includes("guide") && !out.includes("example_step") ? [...out, "example_step"] : out;
}

const TEACHING: readonly Act[] = ["accept_answer", "guide", "try_target", "example_step", "clarify", "ask_write"];

function claimActsOf(acts: Act[], stuck: boolean): Act[] {
  if (stuck && acts.includes("guide")) return ["close", ...acts.filter((a) => a === "confirm")];
  if (!acts.includes("give_answer")) return acts;
  const rest = acts.filter((a) => a !== "give_answer");
  const teaching = rest.some((a) => TEACHING.includes(a));
  return teaching ? rest : [...new Set<Act>([...rest.filter((a) => a !== "close"), "close"])];
}

export function claimReveals(pkg: OperationPackage, act: Act, texts: readonly string[], said: string | null = null): boolean {
  const c = sessionClaim(pkg);
  if (!c || act === "example_step" || (act === "confirm" && said === c.word)) return false;
  const says = new RegExp(`\\b(?:circle|answer is|it'?s|it is)\\s+${c.word}\\b(?!\\s+or\\b)`, "i");
  return texts.some((t) => says.test(t));
}

export function claimFinal(pkg: OperationPackage | null, text: string, wordAsked: string | null, heardAsked = false): AnswerValue | null {
  const word = committedWord({ pkg, text, heardAsked, wordAsked });
  return word === null ? null : choice(word);
}

function numberIn(text: string): number | null {
  const t = text.trim();
  return /^\d+(?:\.\d+)?$/.test(t) ? Number(t) : plainNumber(t);
}

const OPERATION_WORDS: Partial<Record<Operation["kind"], { words: string; swap: boolean }>> = {
  add: { words: "plus|and|\\+", swap: true }, "decimal-add": { words: "plus|and|\\+", swap: true },
  multiply: { words: "times|x|×|multiplied by", swap: true }, "decimal-multiply": { words: "times|x|×|multiplied by", swap: true },
  subtract: { words: "minus|take away|−|-", swap: false }, "decimal-subtract": { words: "minus|take away|−|-", swap: false },
  divide: { words: "divided by|÷", swap: false },
};

export function claimStepHeard(input: { text: string; uncertain: boolean; operation: Operation; value: number; resultAsked: AnswerValue | null; shown: boolean }): boolean {
  const body = input.uncertain ? null : wholeTurn(input.text);
  if (body === null) return false;
  const is = (n: number | null) => n !== null && equivalent({ type: "number", value: n }, { type: "number", value: input.value });
  const paper = /^(?:i wrote|i have|i've got)\s+(.+?)(?:\s+on my (?:paper|page))?$/.exec(body) ?? /^(.+?)\s+is on my (?:paper|page)$/.exec(body);
  if (paper && is(numberIn(paper[1]))) return true;
  if (input.shown) return false;
  const yes = wholeYes(body);
  if (yes) return input.resultAsked?.type === "number" && is(input.resultAsked.value) && (yes.value === null || is(yes.value));
  const bare = /^(?:it's|it is|i got|that's)\s+(.+)$/.exec(body);
  if (is(numberIn(bare ? bare[1] : body))) return true;
  const op = OPERATION_WORDS[input.operation.kind];
  const m = op ? new RegExp(`^(.+?)\\s+(?:${op.words})\\s+(.+?)\\s+(?:is|equals|makes|=)\\s+(.+)$`).exec(body) : null;
  if (!op || !m || !is(numberIn(m[3]))) return false;
  const [a, b] = [numberIn(m[1]), numberIn(m[2])];
  const [x, y] = input.operation.operands as number[];
  const same = (p: number | null, q: number) => p !== null && equivalent({ type: "number", value: p }, { type: "number", value: q });
  return (same(a, x) && same(b, y)) || (op.swap && same(a, y) && same(b, x));
}

export function claimStepConfirmable(text: string, value: number): boolean {
  const numbers = text.match(/\d+(?:\.\d+)?/g) ?? [];
  return numbers.length === 1 && Number(numbers[0]) === value && confirmWordsOnly(text.replace(/\d+(?:\.\d+)?/, " "));
}
