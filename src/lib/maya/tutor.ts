import type { OperationPackage } from "@/lib/question-package";
import { expressionKey, noteFromEquation, type TutorCommand, type TutorKind, type TutorStepFact } from "./tutor-kind";
import { tutorKindOf } from "./tutor-kinds";
import { patternOf } from "./tutor-kinds/evaluate";
import { affirms, equationHolds, equationsOf, neverSayProblem, sayNumbers, sentenceKey, sentencesOf, type SayEquation } from "./say-check";
import { exactSafe } from "./math-vocab";
import { exactColumnPhrases } from "./tutor-exact-phrases";
import { deniesWholeQuestion, echoesChild, selfCorrection } from "./teaching-reads";
import { answerClaims, answerProblems, falseClaims, fullRead, guardedProblems, readClaims, REMAINDER_SAID, unsafeNumberSaid, type ColumnSum, type KindRead } from "./tutor-math";

export const TUTOR_WORD_LIMIT = 60;
export const TUTOR_FIRST_TIME_WORD_LIMIT = 80;

export const TUTOR_REVIEW_IGNORED: readonly string[] = ["math", "plain_language", "held_limit"];


export function plainTeaching(sentence: string, _extra: ReadonlySet<string> = new Set()): boolean {
  void _extra;
  const text = sentence.replace(/[’]/g, "'").replace(/[−–]/g, "-").trim();
  if (judgment(text).any) return false;
  if (exactSafe(text)) return CONTEXT_FREE.test(text);
  if (WHICH_FORM.test(text.replace(/[.!?]+\s*$/, ""))) return true;
  const clauses = text.replace(/[.!?]+\s*$/, "").split(/\s*[:;]\s*|(?<!\d),\s*|,(?!\d{3}(?!\d))\s*/).map((raw) => {
    let clause = raw.trim();
    for (let k = 0; k < 4; k++) clause = clause.replace(LEAD_IN, "").trim();
    return clause;
  });
  return clauses.some((c) => c !== "") && clauses.every((c) => c === "" || PLAIN_FORMS.some((re) => re.test(c)));
}

const N = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)`;
const U = String.raw`(?:hundred thousands?|ten thousands?|ones?|tens?|hundreds?|thousands?)`;
const Q = String.raw`(?:${N}(?:\s+${U})?)`;
const E = String.raw`(?:${Q}(?:\s+(?:plus|minus|take away|times|multiplied by|divided by|\+|-|×|÷|x)\s+(?:the\s+)?${Q})*)`;
const PLACE = String.raw`(?:the\s+)?${U}(?:\s+(?:column|place))?`;
const WHICH_FORM = new RegExp(String.raw`^(?:so\s+)?which is (?:bigger|greater|smaller|less|more),?\s+${E}\s+or\s+${E}$`, "i");
const ASSERT_FORM = new RegExp(String.raw`^(?:so\s+)?${E}\s+(?:is|equals|=|makes|is not|isn't)\s+${E}(?:\s+and\s+${Q})*$`, "i");
const WRITE_FORM = new RegExp(String.raw`^(?:write|put) ${N} in ${PLACE}$`, "i");
const QUESTION_FORMS: readonly RegExp[] = [
  new RegExp(String.raw`^(?:so\s+)?(?:what is|what's|what do you get for|what do we get for)\s+${E}$`, "i"),
  new RegExp(String.raw`^how many ${U}(?:\s+(?:are left|are there|do we have(?: now)?|now))?$`, "i"),
  new RegExp(String.raw`^what (?:do we write|do you write|goes|do we put|do you put) in ${PLACE}$`, "i"),
  /^what is the (?:whole |final )?answer$/i,
  new RegExp(String.raw`^is\s+${E}\s+the same as\s+${E}$`, "i"),
  new RegExp(String.raw`^is\s+${E}\s+(?:greater|less|more|bigger|smaller)\s+than\s+${E}$`, "i"),
  new RegExp(String.raw`^(?:which digit is|what digit is|what is the digit) in ${PLACE}(?:\s+of\s+${N})?$`, "i"),
  new RegExp(String.raw`^what is the value of (?:the\s+)?(?:${N}|digit in ${PLACE})(?:\s+in\s+${N})?$`, "i"),
  /^what is the missing number$/i,
  WHICH_FORM,
];
const NO_CLAIM_FORMS: readonly RegExp[] = [
  new RegExp(String.raw`^(?:we\s+)?(?:trade|regroup)\s+(?:1|one|a)\s+ten\s+(?:for|into|as)\s+(?:10|ten)\s+ones$`, "i"),
  new RegExp(String.raw`^(?:now\s+)?(?:subtract|add)\s+${PLACE}$`, "i"),
  new RegExp(String.raw`^(?:(?:in|for|on|to)\s+)?${PLACE}$`, "i"),
];
const PLAIN_FORMS: readonly RegExp[] = [ASSERT_FORM, ...QUESTION_FORMS.filter((re) => re !== WHICH_FORM), WRITE_FORM, ...NO_CLAIM_FORMS];

export function exactKey(sentence: string): string {
  return sentence.replace(/[‘’ʼ]/g, "'").replace(/[−–]/g, "-").replace(/\s+/g, " ").trim().replace(/[.!?]$/, "").trim().toLowerCase();
}

export function exactTexts(pkg: OperationPackage): ReadonlySet<string> {
  const kind = tutorKind(pkg);
  const steps = kind.steps(pkg);
  const keys = new Set<string>();
  for (const phrase of exactColumnPhrases(pkg)) keys.add(exactKey(phrase));
  for (const st of steps) for (const sentence of sentencesOf(st.work)) {
    keys.add(exactKey(sentence));
    for (const part of sentence.split(/\s*[;:]\s*/)) if (part.trim()) keys.add(exactKey(part));
  }
  for (let k = 0; k <= steps.length; k++) {
    const q = kind.stepQuestion(pkg, steps.slice(0, k).map((st) => st.id));
    if (q) for (const sentence of sentencesOf(q)) keys.add(exactKey(sentence));
  }
  keys.delete("");
  return keys;
}

export function ownNumbers(pkg: OperationPackage): ReadonlySet<number> {
  const kind = tutorKind(pkg);
  const answer = pkg.answer.value.type === "number" ? [pkg.answer.value.value] : [];
  const operands = (pkg.operation.operands as unknown[]).filter((v): v is number => typeof v === "number");
  const said = [pkg.text, ...kind.steps(pkg).map((st) => st.work)].flatMap((t) => (typeof t === "string" ? sayNumbers(t).flatMap((x) => (x.q && x.q[1] === 1 ? [x.q[0]] : [])) : []));
  return new Set<number>([...operands, ...answer, ...kind.workValues(pkg), ...kind.streamScope(pkg).numbers, ...said]);
}

export function exampleOnly(pkg: OperationPackage): ReadonlySet<number> {
  const e = pkg.easierExample;
  if (!e) return new Set();
  const own = ownNumbers(pkg);
  const value = (e.answer as { value?: unknown } | undefined)?.value;
  const operands = (((e.operation as { operands?: unknown[] } | undefined)?.operands) ?? []).filter((v): v is number => typeof v === "number");
  const said = typeof e.text === "string" ? sayNumbers(e.text).flatMap((t) => (t.q && t.q[1] === 1 ? [t.q[0]] : [])) : [];
  return new Set([...operands, ...said, ...(typeof value === "number" ? [value] : [])].filter((n) => !own.has(n)));
}

export function tutorTexts(pkg: OperationPackage, turns: readonly string[], exampleSeen = false): Pick<TutorCheckContext, "exact" | "own" | "exampleOnly"> {
  const only = exampleOnly(pkg);
  const named = (t: string) => /\b(?:easier|example)\b/i.test(t) || sayNumbers(t).some((x) => !!x.q && x.q[1] === 1 && only.has(x.q[0]));
  const inPlay = pkg.easierExample ? (exampleSeen || only.size === 0 || turns.some(named)) : false;
  return { ...(inPlay ? {} : { exact: exactTexts(pkg) }), own: ownNumbers(pkg), exampleOnly: only };
}

export function codeAlone(sentence: string, ctx: Pick<TutorCheckContext, "op" | "trades" | "answer" | "columns" | "exact" | "own"> = {}): boolean {
  const key = exactKey(sentence);
  if (!key || /\{name\}/i.test(key)) return false;
  if (unsafeNumberSaid(sentence)) return false;
  if (ctx.exact?.has(key)) return true;
  if (judgment(sentence).any) return false;
  const asks = /\?\s*$/.test(sentence.trim());
  const form = ASSERT_FORM.test(key) || (asks && QUESTION_FORMS.some((re) => re.test(key)) && questionHolds(key, ctx.own));
  return form && unreadMath(sentence, ctx).length === 0;
}

const VALUE_QUESTION = new RegExp(String.raw`^what is the value of (?:the\s+)?(?:(${N})|digit in (${PLACE}))(?:\s+in\s+(${N}))?$`, "i");
const DIGIT_QUESTION = new RegExp(String.raw`^(?:which digit is|what digit is|what is the digit) in (${PLACE})(?:\s+of\s+(${N}))?$`, "i");
const PLACE_INDEX: Record<string, number> = { one: 0, ten: 1, hundred: 2, thousand: 3, "ten thousand": 4, "hundred thousand": 5 };
const placeIndex = (place: string) => PLACE_INDEX[place.toLowerCase().replace(/^the\s+/, "").replace(/\s+(?:column|place)$/, "").replace(/s$/, "")] ?? -1;
const valueOf = (said: string) => sayNumbers(said).find((t) => t.q && t.q[1] === 1)?.q?.[0] ?? null;

function questionHolds(key: string, own: ReadonlySet<number> | undefined): boolean {
  const value = VALUE_QUESTION.exec(key);
  const digit = value ? null : DIGIT_QUESTION.exec(key);
  if (value || digit) {
    const said = value ? value[3] : digit![2];
    const n = said === undefined ? null : valueOf(said);
    if (n === null || !Number.isSafeInteger(n) || n < 0 || (own !== undefined && !own.has(n))) return false;
    const digits = String(n);
    if (value && value[1] !== undefined) {
      const d = valueOf(value[1]);
      return d !== null && Number.isInteger(d) && d >= 0 && d <= 9 && digits.includes(String(d));
    }
    const at = placeIndex((value ? value[2] : digit![1]) ?? "");
    return at >= 0 && at < digits.length;
  }
  return sayNumbers(key).every((t) => !!t.q && t.q[1] === 1 && (own === undefined || own.has(t.q[0])));
}

export function unreadMath(sentence: string, ctx: Pick<TutorCheckContext, "op" | "trades" | "answer" | "columns"> = {}): string[] {
  let text = sentence.replace(/[’]/g, "'").replace(/[−–]/g, "-").trim();
  const asks = /\?\s*$/.test(text);
  const parts = text.replace(/[.!?]+\s*$/, "").split(/(\s*[:;]\s*|(?<!\d),\s*|,(?!\d{3}(?!\d))\s*)/);
  text = parts.map((raw, k) => {
    if (k % 2 === 1) return raw;
    let clause = raw.trim();
    for (let n = 0; n < 4; n++) clause = clause.replace(LEAD_IN, "").replace(/^(?:and|or|but)\s+/i, "").trim();
    return NO_CLAIM_FORMS.some((re) => re.test(clause)) || (asks && QUESTION_FORMS.some((re) => re.test(clause))) ? " ; " : raw;
  }).join("");
  if (ctx.answer !== undefined) {
    const said = answerClaims(sentence.replace(/[’]/g, "'").replace(/[−–]/g, "-").trim(), ctx.answer).read.length;
    const found = answerClaims(text, ctx.answer).read;
    const spans = (found.length <= said ? found : []).sort((a, b) => b.index - a.index);
    for (const { index, length } of spans) text = `${text.slice(0, index)} ; ${text.slice(index + length)}`;
  }
  return readClaims(text, ctx.op, ctx.trades, ctx.columns).unread;
}

const COLUMN_PLACES = ["ones", "tens", "hundreds", "thousands", "ten thousands", "hundred thousands", "millions"];

export function columnSums(pkg: OperationPackage): ColumnSum[] {
  return pkg.steps.flatMap((s) => (s.kind === "add-column" && COLUMN_PLACES.includes(s.place) ? [{ terms: [...(s.carryIn > 0 ? [s.carryIn] : []), ...s.digits], place: 10 ** COLUMN_PLACES.indexOf(s.place) }] : []));
}

const LEAD_IN = /^(?:\{name\}|(?:now|so|next|then)\b)[\s!.]*/i;
const CONTEXT_FREE = /^i'm (?:an ai\b|not a real person\b)/i;

export function isTutorQuestion(pkg: OperationPackage | null | undefined): pkg is OperationPackage {
  return !!pkg && tutorKindOf(pkg) !== null;
}

export function tutorKind(pkg: OperationPackage): TutorKind {
  const kind = tutorKindOf(pkg);
  if (!kind) throw new Error("maya tutor: no tutor kind fits this question");
  return kind;
}

export const stepFacts = (pkg: OperationPackage): TutorStepFact[] => tutorKind(pkg).steps(pkg);

export const numberMeaning = (pkg: OperationPackage, n: number): string => tutorKind(pkg).numberMeaning(pkg, n);

const OP_SIGN: Record<SayEquation["ops"][number], string> = { "+": "+", "-": "−", "*": "×", "/": "÷" };
const EXPRESSION_OP: Record<string, string> = { plus: "+", "+": "+", minus: "−", "-": "−", "take away": "−", times: "×", "×": "×", x: "×", "*": "×", "multiplied by": "×", "divided by": "÷", "÷": "÷", "/": "÷" };

const KEY_OP: Record<string, string> = { "+": "+", "−": "-", "×": "*", "÷": "/" };
const PLACE_AFTER = /^(?:ones?|tens?|hundreds?|thousands?)\b\s*/i;

export function questionExpressions(sentence: string): { operands: number[]; ops: string[] }[] {
  const out: { operands: number[]; ops: string[] }[] = [];
  const tokens = sayNumbers(sentence);
  let k = 0;
  while (k < tokens.length) {
    if (!tokens[k].q || tokens[k].q![1] !== 1) { k++; continue; }
    const run = [tokens[k]];
    const ops: string[] = [];
    while (k + 1 < tokens.length && tokens[k + 1].q && tokens[k + 1].q![1] === 1) {
      const gap = sentence.slice(run.at(-1)!.end, tokens[k + 1].at).trim().toLowerCase().replace(PLACE_AFTER, "").trim();
      const op = EXPRESSION_OP[gap];
      if (!op) break;
      ops.push(KEY_OP[op]);
      run.push(tokens[++k]);
    }
    k++;
    if (run.length < 2) continue;
    const before = sentence.slice(0, run[0].at).split(":").at(-1)!.trim();
    if (!/^(?:(?:now|so)[,\s]+)?(?:what(?:'s| is| are)|what do you get (?:for|from)|how much is|calculate|work out)?$/i.test(before)) continue;
    const after = sentence.slice(run.at(-1)!.end).trimStart().replace(PLACE_AFTER, "").trim();
    if (!/^(?:(?:in all|altogether|now)\s*)?\?$/i.test(after)) continue;
    out.push({ operands: run.map((t) => t.q![0]), ops });
  }
  return out;
}

export function askedStep(pkg: OperationPackage, question: string): { step: string; value: number } | null {
  if (!/\?\s*$/.test(question)) return null;
  const term = /^what is the (?:(\d+)(?:st|nd|rd|th)|(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)) term\?$/i.exec(question.trim());
  const pattern = term && tutorKind(pkg).id === "evaluate" ? patternOf(pkg) : null;
  if (term && pattern) {
    const n = term[1] ? Number(term[1]) : ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"].indexOf(term[2].toLowerCase()) + 1;
    if (n >= 1 && n <= pattern.term) return { step: `pattern-term:${n}`, value: pattern.start + (n - 1) * pattern.step };
  }
  const asked = questionExpressions(question);
  if (asked.length !== 1) return null;
  const key = expressionKey(asked[0].operands, asked[0].ops);
  const hits = stepFacts(pkg).flatMap((st) => equationsOf(st.work).flatMap((e) => {
    const whole = [...e.operands, e.result].every((o) => o.q !== null && o.q[1] === 1);
    return !e.negated && whole && equationHolds(e) === true && expressionKey(e.operands.map((o) => o.q![0]), e.ops) === key ? [{ step: st.id, value: e.result.q![0] }] : [];
  }));
  return hits.length > 0 && hits.every((h) => h.step === hits[0].step && h.value === hits[0].value) ? hits[0] : null;
}

export function childFacts(pkg: OperationPackage, text: string, readWhole: (value: number) => boolean = () => false, answer: { value: number | string | null; verdict: "right" | "wrong" | "unknown" } | null = null): string[] {
  const facts: string[] = [];
  const inEquations = new Set<number>();
  for (const sentence of sentencesOf(text)) {
    for (const e of equationsOf(sentence, { whole: true })) {
      const holds = equationHolds(e);
      if (holds === null) continue;
      const said = `${e.operands.map((o, k) => (k === 0 ? o.key : `${OP_SIGN[e.ops[k - 1]]} ${o.key}`)).join(" ")} ${e.negated ? "≠" : "="} ${e.result.key}`;
      facts.push(`The child said ${said}: that is ${holds !== e.negated ? "true" : "false"}.`);
      for (const v of [...e.operands, e.result]) if (v.q && v.q[1] === 1) inEquations.add(v.q[0]);
    }
  }
  for (const sentence of sentencesOf(text)) {
    const tokens = sayNumbers(sentence).filter((t) => t.q && t.q[1] === 1);
    let k = 0;
    while (k < tokens.length) {
      const run = [tokens[k]];
      const ops: string[] = [];
      while (k + 1 < tokens.length) {
        const gap = sentence.slice(run.at(-1)!.end, tokens[k + 1].at).trim().toLowerCase();
        const op = EXPRESSION_OP[gap];
        if (!op) break;
        ops.push(op);
        run.push(tokens[++k]);
      }
      k++;
      if (run.length < 2) continue;
      if (/^\s*(?:is|are|=|equals|makes|gives)\b/i.test(sentence.slice(run.at(-1)!.end))) continue;
      facts.push(`The child said ${run.map((t, i) => (i === 0 ? t.q![0] : `${ops[i - 1]} ${t.q![0]}`)).join(" ")}: an expression with no result.`);
      for (const t of run) inEquations.add(t.q![0]);
    }
  }
  const parts = pkg.answer.value.type === "remainder" && typeof answer?.value === "string" ? { value: answer.value, verdict: answer.verdict } : null;
  if (parts) {
    const judged = parts.verdict === "unknown" ? `Code does not judge it: it cannot tell whether the child gave ${parts.value} as their answer (childAnswer "unknown").` : `As the child's answer this turn it is ${parts.verdict} (childAnswer "${parts.verdict}").`;
    facts.push(`The child said ${parts.value}: a quotient and a remainder. ${judged}`);
    for (const n of parts.value.match(/\d+/g) ?? []) inEquations.add(Number(n));
  }
  const seen = new Set<number>();
  let unread = false;
  for (const t of sayNumbers(text)) {
    if (!t.q || t.q[1] !== 1) { unread = true; continue; }
    if (seen.has(t.q[0]) || inEquations.has(t.q[0])) continue;
    seen.add(t.q[0]);
    if (!readWhole(t.q[0])) { unread = true; continue; }
    const judged = answer && (answer.value === t.q[0] || (answer.value === null && answer.verdict === "unknown")) && answer.verdict !== "right"
      ? answer.verdict === "wrong" ? ` As the child's answer this turn it is wrong (childAnswer "wrong").` : ` Code does not judge it: it cannot tell whether the child gave ${t.q[0]} as their answer (childAnswer "unknown").`
      : "";
    facts.push(`The child said ${t.q[0]}: ${numberMeaning(pkg, t.q[0])}.${judged}`);
  }
  if (unread && (!parts || parts.verdict === "unknown")) facts.push("Code did not read all of the child's words in full: it cannot say which number the child gave, or whether it is right.");
  return facts;
}

export function childSaysFalse(text: string, options: { whole?: boolean } = {}): boolean {
  return sentencesOf(text).some((x) => equationsOf(x, options).some((e) => equationHolds(e) === e.negated && equationHolds(e) !== null));
}

export interface TutorCheckContext {
  stance: "right" | "wrong" | "none";
  childValues?: readonly number[];
  op?: "add" | "subtract";
  answer?: number;
  claims?: (sentence: string) => string[];
  trades?: readonly number[];
  nameWords?: number;
  columns?: readonly ColumnSum[];
  exact?: ReadonlySet<string>;
  own?: ReadonlySet<number>;
  exampleOnly?: ReadonlySet<number>;
  wordAnswer?: boolean;
  childTurn?: string;
  wordLimit?: number;
  stepMiss?: { pkg: OperationPackage };
  listsAnswer?: (sentence: string) => boolean;
}

const NEGATIVE_JUDGMENT = /\b(?:not\s+(?:quite|yet|right|correct|true|exactly|it)|isn'?t\s+(?:right|correct|true)|wrong|incorrect|false|nope|try again)\b/gi;
const POSITIVE_JUDGMENT = /\b(?:right|correct(?:ly)?|true|yes|yep|yeah|exactly|perfect(?:ly)?|great job|good job|great work|good work|well done|nice|spot on|got it|nail(?:ed)?|excellent|awesome|brilliant|amazing|you did it)\b/i;

export function judgment(sentence: string, wordAnswer = false): { any: boolean; positive: boolean; negative: boolean } {
  let text = sentence.replace(/[‘’ʼ]/g, "'");
  if (wordAnswer) text = text.replace(/\b(?:true|false)\b/gi, " ");
  const negative = new RegExp(NEGATIVE_JUDGMENT.source, "i").test(text);
  const positive = POSITIVE_JUDGMENT.test(text.replace(NEGATIVE_JUDGMENT, " "));
  return { any: negative || positive, positive, negative };
}

export const bindingReview = (sentence: string, wordAnswer = false, stance: TutorCheckContext["stance"] = "none"): boolean => stance !== "none" || judgment(sentence, wordAnswer).any;

export function stanceHeld(sentence: string, ctx: Pick<TutorCheckContext, "stance" | "exact" | "op" | "trades" | "answer" | "columns" | "own"> & { extra?: ReadonlySet<string> }): boolean {
  if (ctx.stance === "none") return false;
  const text = sentence.replace(/[’]/g, "'").trim();
  if (ctx.exact?.has(exactKey(text)) || /\?\s*$/.test(text) || (exactSafe(text) && CONTEXT_FREE.test(text))) return false;
  return !(plainTeaching(text, ctx.extra) && codeAlone(text, ctx));
}

const needsMath = (sentence: string, ctx: Parameters<typeof stanceHeld>[1]): boolean => !codeAlone(sentence, ctx) || stanceHeld(sentence, ctx);

export function agreementClause(sentence: string): string | null {
  const text = sentence.replace(/[‘’ʼ]/g, "'").trim();
  const m = AGREE_OPENER.exec(text);
  if (!m) return null;
  const clause = m[1].replace(/[.!]+\s*$/, "").trim();
  if (!/[\p{L}\p{N}]/u.test(clause.replace(/\{name\}/gi, "")) || /\?\s*$/.test(text)) return null;
  return judgment(clause).any ? null : clause;
}
const AGREE_OPENER = /^(?:\{name\}\s*,?\s*)?(?:yes|yeah|yep|right|exactly|true|correct|that'?s (?:right|true|correct)|that is (?:right|true|correct)|you'?re (?:right|correct)|you are (?:right|correct))(?:\s*,\s*(?:\{name\}\s*,\s*)?|\s+that\s+)(\S.*)$/i;

const CAND_NUM = String.raw`(?:\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)`;
const CAND_UNIT = String.raw`(?:ones?|tens?|hundreds?|thousands?)`;
const CAND_OP = String.raw`(?:plus|minus|take away|times|multiplied by|divided by|\+|-|×|÷|x)`;
const CAND_OPERATION = String.raw`(?:the\s+)?${CAND_NUM}(?:\s+${CAND_UNIT})?(?:\s+${CAND_OP}\s+${CAND_NUM}(?:\s+${CAND_UNIT})?)+`;
const STEP_REQUEST = new RegExp(String.raw`^(?:(?:um|uh|so|but|well|okay|ok|hmm)[,\s]+)*(?:i\s+(?:still\s+)?(?:don't|do not|can't|cannot|can not)\s+(?:get|understand|do|figure out|work out|solve)|i\s+(?:don't|do not)\s+know how to\s+(?:do|solve|work out)|(?:i'm|i am)\s+(?:stuck|confused)\s+(?:on|with|about|by)|how\s+(?:do|can|should)\s+(?:i|we|you)\s+(?:do|solve|work out)|(?:can you\s+|please\s+)?(?:help me with|help me do|explain|show me how to do))\s+${CAND_OPERATION}(?:\s+(?:please|yet|at all))?$`, "i");

export function childAnswerCandidate(text: string): boolean {
  const said = text.replace(/[‘’ʼ]/g, "'").replace(/[−–]/g, "-").replace(/\s+/g, " ").trim();
  const asks = /^how\b/i.test(said);
  const body = said.replace(asks ? /\s*[?.!]?$/ : /\s*[.!]?$/, "");
  if (!body || /[.!?;:,]/.test(body.replace(/^(?:(?:um|uh|so|but|well|okay|ok|hmm),\s*)+/i, ""))) return true;
  return !STEP_REQUEST.test(body);
}

export function tooSmallProblems(sentence: string): string[] {
  const text = sentence.replace(/[‘’ʼ]/g, "'").replace(/[−–]/g, "-");
  const out: KindRead[] = [];
  for (const m of text.matchAll(TOO_SMALL)) {
    const before = text.slice(0, m.index);
    const after = text.slice(m.index + m[0].length);
    if (QUANTITY_JOIN_BEFORE.test(before) || !CLAUSE_END_AFTER.test(after)) continue;
    const a = valueOf(m[1]);
    const b = valueOf(m[3]);
    const ua = m[2]?.toLowerCase().replace(/s$/, "");
    const ub = m[4]?.toLowerCase().replace(/s$/, "");
    if (a === null || b === null || !Number.isSafeInteger(a) || !Number.isSafeInteger(b) || (ua ?? null) !== (ub ?? null)) continue;
    if (a > b) out.push({ problem: `${a} is not too small to take ${b} away: ${a} is not less than ${b}`, text, at: m.index, end: m.index + m[0].length });
  }
  return guardedProblems(out);
}
const QUANTITY_JOIN_BEFORE = new RegExp(String.raw`(?:[\d.,+\-×÷*/=x]|\b(?:plus|minus|times|by|of|over|point|negative|and|a|away|hundred|thousand|${N}))\s*$`, "i");
const CLAUSE_END_AFTER = /^(?:\s+away)?\s*(?:$|[.!?;:](?!\d)|,(?!\d)|\s+(?:so|because|since|but)\b)/i;
const TOO_SMALL = new RegExp(String.raw`\b(${N})(?:\s+(${U}))?\s+(?:is|are)\s+(?:too small|too little|not (?:big|large) enough)\s+to\s+(?:take|subtract)\s+(?:away\s+)?(${N})(?:\s+(${U}))?`, "gi");

const REMAINDER_FORM = new RegExp(REMAINDER_SAID, "gi");
const MULTIPLE_OF = /\b(LCM|multiples?)\s+(?:of|for)\s+(?:both\s+)?[\w-]+(?:\s+(?:and|after)\s+(?:of\s+)?[\w-]+)?(?=\s+(?:is|isn't|isn’t|are|aren't|equals?|=|makes?)(?:\s|$))/gi;

const JUDGES_RIGHT = /^(?:yes|yep|yeah|right|correct|exactly)\b|\b(?:is|that'?s|that is|it'?s|you'?re|you are|you got it)\s+(?:right|correct)\b|\byou got it\b|\bwell done\b/i;
const JUDGES_WRONG = /\b(?:not quite|not yet|not right|isn'?t right|incorrect|that'?s wrong|is wrong|try again)\b/i;

export type TutorVerdict =
  | { ok: true; needsReview: boolean; review: string[]; math: string[] }
  | { ok: false; reason: "empty" | "too_long" | "never_say" | "false_equation" | "affirms_wrong" | "wrong_stance"; detail: string };


export function checkTutorSay(text: string, ctx: TutorCheckContext & { extra?: ReadonlySet<string> }): TutorVerdict {
  const say = text.trim();
  if (!say) return { ok: false, reason: "empty", detail: "The message is empty: say one short helpful thing and ask one small question." };
  const words = say.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length + ((ctx.nameWords ?? 1) - 1) * (say.match(/\{name\}/g)?.length ?? 0);
  const limit = ctx.wordLimit ?? TUTOR_WORD_LIMIT;
  if (words > limit) return { ok: false, reason: "too_long", detail: `The message has ${words} words; the limit is ${limit}. Say the same one idea in fewer words, then one small question.` };
  const never = neverSayProblem(say);
  if (never) return { ok: false, reason: "never_say", detail: never };
  const sentences = sentencesOf(say);
  const fix = selfCorrection(say);
  if (fix) return { ok: false, reason: "never_say", detail: `The message corrects itself ("${fix}"). Say only what is true, once, with no "wait" or "I mean", and end with one question.` };
  const third = sentences.find((x) => /\bthe child(?:'s)?\b/i.test(x));
  if (third) return { ok: false, reason: "never_say", detail: `"${third}" talks about "the child". Talk to the child: say "you".` };
  if (ctx.childTurn && sentences.length > 0 && echoesChild(sentences[0], ctx.childTurn)) {
    return { ok: false, reason: "never_say", detail: `"${sentences[0]}" says the child's own question back. Start with the explanation of what they asked, then ask one small question about the next step.` };
  }
  if (ctx.stepMiss) {
    const deny = sentences.find((x) => deniesWholeQuestion(x, ctx.stepMiss!.pkg));
    if (deny) return { ok: false, reason: "never_say", detail: `"${deny}" denies the whole question, but the child's number answered a step. Start with "Not quite." or the step's own true fact, then ask the step's question again with its numbers.` };
  }
  const listed = ctx.listsAnswer ? sentences.find(ctx.listsAnswer) : undefined;
  if (listed) return { ok: false, reason: "never_say", detail: `"${listed}" lists the answer, and the child has not said it yet. Stop the list one number earlier and ask what comes next.` };
  for (const sentence of sentences) {
    const plain = sentence.replace(MULTIPLE_OF, "$1");
    for (const e of equationsOf(plain.replace(REMAINDER_FORM, " "), { whole: true, guard: fullRead })) {
      const holds = equationHolds(e);
      if (holds === null) continue;
      if (holds === e.negated) return { ok: false, reason: "false_equation", detail: `"${sentence}" ${e.negated ? "calls a true equation false" : "holds a false equation"}. Every equation Maya says must be true.` };
    }
    const claim = falseClaims(plain, ctx.op, ctx.trades)[0] ?? tooSmallProblems(sentence)[0] ?? ctx.claims?.(sentence)[0];
    if (claim) return { ok: false, reason: "false_equation", detail: `"${sentence}": ${claim}. Every equation and place-value statement must be true.` };
    const wrongAnswer = ctx.answer === undefined ? undefined : answerProblems(sentence, ctx.answer)[0];
    if (wrongAnswer) return { ok: false, reason: "false_equation", detail: `"${sentence}": ${wrongAnswer}.` };
  }
  for (const [i, sentence] of sentences.entries()) {
    if (ctx.stance === "wrong" && ((i === 0 && affirms(sentence)) || JUDGES_RIGHT.test(sentence))) {
      return { ok: false, reason: "affirms_wrong", detail: "Code found the child's answer wrong: never say it is right, correct or well done. Say kindly that it is not right yet, and where." };
    }
    if (ctx.stance === "right" && JUDGES_WRONG.test(sentence)) {
      return { ok: false, reason: "wrong_stance", detail: "Code found the child's answer right: say so, never \"not quite\" or \"wrong\"." };
    }
  }
  const active = sentences.some((x) => sayNumbers(x).some((t) => !!t.q && t.q[1] === 1 && !!ctx.exampleOnly?.has(t.q[0]))) ? { ...ctx, exact: undefined } : ctx;
  const review = sentences.filter((x) => !plainTeaching(x, ctx.extra) || stanceHeld(x, active));
  const first = sentences.findIndex((x) => needsMath(x, active));
  const math = first === -1 ? [] : sentences.slice(first);
  return { ok: true, needsReview: review.length > 0, review, math };
}

export function tutorStreamSentence(sentence: string, previous: readonly string[], streamCtx: TutorStreamContext): "send" | "stop" | { talk: boolean; math: boolean } {
  const ctx = [...previous, sentence].some((x) => sayNumbers(x).some((t) => !!t.q && t.q[1] === 1 && !!streamCtx.exampleOnly?.has(t.q[0]))) ? { ...streamCtx, exact: undefined } : streamCtx;
  const verdict = checkTutorSay([...previous, sentence].join(" "), ctx);
  if (!verdict.ok) return "stop";
  const j = judgment(sentence, ctx.wordAnswer);
  const judgesRight = (previous.length === 0 && affirms(sentence)) || JUDGES_RIGHT.test(sentence) || j.positive;
  const judgesWrong = (previous.length === 0 && DENIES.test(sentence)) || JUDGES_WRONG.test(sentence) || j.negative;
  if ((judgesRight && !ctx.mayAffirm) || (judgesWrong && !ctx.mayDeny)) return "stop";
  const foreign = sayNumbers(sentence).some((t) => !t.q || t.q[1] !== 1 || !ctx.allowed.has(t.q[0]));
  if (foreign) return "stop";
  const outside = equationsOf(sentence).some((e) => !ctx.expressions.has(expressionKey(e.operands.map((o) => o.q?.[0] ?? NaN), e.ops)));
  if (outside) return "stop";
  const held = stanceHeld(sentence, ctx);
  const talk = !plainTeaching(sentence, ctx.extra) || held;
  const math = needsMath(sentence, ctx) || previous.some((x) => needsMath(x, ctx));
  return talk || math ? { talk, math } : "send";
}

export interface TutorStreamContext extends TutorCheckContext {
  extra?: ReadonlySet<string>;
  mayAffirm: boolean;
  mayDeny: boolean;
  allowed: ReadonlySet<number>;
  expressions: ReadonlySet<string>;
}

export function tutorStreamContext(pkg: OperationPackage, text: string, stance: TutorCheckContext["stance"], extra: ReadonlySet<string>, credited: readonly number[] = [], wordQuestion = false): TutorStreamContext {
  const kind = tutorKind(pkg);
  const said = sentencesOf(text).flatMap((x) => {
    const last = sayNumbers(x).filter((t) => t.q && t.q[1] === 1).at(-1);
    return last ? [last.q![0]] : [];
  });
  const answer = pkg.answer.value.type === "number" ? pkg.answer.value.value : null;
  const right = new Set<number>([...(answer === null ? [] : [answer]), ...kind.workValues(pkg)]);
  const scope = kind.streamScope(pkg);
  const allowed = new Set<number>([...scope.numbers, ...(answer === null ? [] : [answer]), ...sayNumbers(text).flatMap((t) => (t.q && t.q[1] === 1 ? [t.q[0]] : []))]);
  const expressions = new Set<string>([...scope.expressions, ...sentencesOf(text).flatMap((x) => equationsOf(x).map((e) => expressionKey(e.operands.map((o) => o.q?.[0] ?? NaN), e.ops)))]);
  const op = kind.op?.(pkg);
  return {
    stance,
    extra,
    expressions,
    childValues: said,
    ...(op ? { op } : {}),
    ...(answer === null ? {} : { answer }),
    claims: (sentence: string) => kind.claimProblems(pkg, sentence),
    trades: kind.workValues(pkg),
    columns: columnSums(pkg),
    exact: exactTexts(pkg),
    own: ownNumbers(pkg),
    exampleOnly: exampleOnly(pkg),
    ...(wordQuestion ? { wordAnswer: true } : {}),
    allowed,
    mayAffirm: wordQuestion ? stance === "right" && said.every((n) => n === answer || credited.includes(n)) : said.length === 0 || (stance === "right" && said.every((n) => n === answer || credited.includes(n))),
    mayDeny: stance === "wrong" || (stance === "none" && !said.some((n) => right.has(n))),
  };
}

const DENIES = /^\s*(?:not quite|not yet|not right|no\b|nope|that'?s not|that isn'?t|incorrect|close)/i;

export function continuedSay(sent: readonly string[], say: string): { text: string; echoed: number } | null {
  const rest = sentencesOf(say.trim());
  let echoed = 0;
  while (echoed < sent.length && echoed < rest.length && sentenceKey(rest[echoed]) === sentenceKey(sent[echoed])) echoed++;
  const tail = rest.slice(echoed);
  const fixed = new Set(sent.map(sentenceKey));
  if (tail.length === 0 || tail.some((x) => fixed.has(sentenceKey(x)))) return null;
  return { text: [...sent, ...tail].join(" "), echoed };
}

export function stepsStated(pkg: OperationPackage, sentences: readonly string[]): string[] {
  const said = new Set(sentences.flatMap((x) => equationsOf(x).filter((e) => !e.negated && equationHolds(e) === true && [...e.operands, e.result].every((o) => o.q?.[1] === 1)).map((e) => expressionKey(e.operands.map((o) => o.q![0]), e.ops))));
  return stepFacts(pkg).filter((st) => equationsOf(st.work).some((e) => [...e.operands, e.result].every((o) => o.q?.[1] === 1) && said.has(expressionKey(e.operands.map((o) => o.q![0]), e.ops)))).map((st) => st.id);
}

export function tutorFallbackText(pkg: OperationPackage, done: readonly string[], solved: boolean, asked?: string | null): string {
  if (solved) return `You solved this one. ${FINAL_ASK}`;
  const kind = tutorKind(pkg);
  const op = kind.op?.(pkg);
  const safe = (q: string | null | undefined): q is string => {
    if (!q) return false;
    const verdict = checkTutorSay(q, { stance: "none", claims: (x) => kind.claimProblems(pkg, x), trades: kind.workValues(pkg), exact: exactTexts(pkg), ...(op ? { op } : {}) });
    return plainTeaching(q) && verdict.ok && verdict.math.length === 0;
  };
  if (safe(asked)) return `Let me say that another way. ${asked}`;
  const q = kind.stepQuestion(pkg, done);
  return `Let me say that another way. ${safe(q) ? q : "So what is the whole answer?"}`;
}

export const FINAL_ASK = "Do you want to try another one?";

export function tutorDrawings(pkg: OperationPackage, draw: readonly { offer: string; place?: string; sentence?: number }[], drawn: readonly string[], noteId: (i: number) => string): { commands: TutorCommand[]; keys: string[] } {
  const kind = tutorKind(pkg);
  const { commands, keys } = kind.draw(pkg, draw, drawn, noteId);
  const numbers = tutorBoardNumbers(pkg);
  return commands.every((c) => safeCommand(c, numbers)) ? { commands, keys } : { commands: [], keys: [] };
}

export function tutorBoardNumbers(pkg: OperationPackage): ReadonlySet<string> {
  const kind = tutorKind(pkg);
  const answer = pkg.answer.value.type === "number" ? [pkg.answer.value.value] : [];
  return new Set<string>([...kind.streamScope(pkg).numbers, ...kind.workValues(pkg), ...answer].map(String));
}

const SHOWN_FIELDS = new Set(["text", "label", "caption", "title", "value", "values"]);

export function safeCommand(cmd: unknown, numbers: ReadonlySet<string>, key = ""): boolean {
  if (typeof cmd === "string") {
    if (!SHOWN_FIELDS.has(key)) return !/\s/.test(cmd) && cmd.length <= 40;
    if (/^\d+$/.test(cmd)) return numbers.has(String(Number(cmd)));
    return noteFromEquation(cmd) === cmd;
  }
  if (typeof cmd === "number") return !SHOWN_FIELDS.has(key) || numbers.has(String(cmd));
  if (cmd === null || typeof cmd === "boolean") return true;
  if (Array.isArray(cmd)) return cmd.every((x) => safeCommand(x, numbers, key));
  if (typeof cmd === "object") return Object.entries(cmd as Record<string, unknown>).every(([k, v]) => safeCommand(v, numbers, k));
  return false;
}

export { expressionKey } from "./tutor-kind";
export { tutorSteps, stepEquation, type TutorStep } from "./tutor-kinds/column";
