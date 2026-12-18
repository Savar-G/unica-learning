import { FACT_SPEED_FROM_GRADE } from "./facts";
import { comparedGrade } from "./grades";
import type { ReportModel, WorkReview } from "./report";
import type { Grade } from "./types";

export const REPORT_TEXT_NAME = "{name}";
export const REPORT_TEXT_MAX = 600;

export type ReportTextProblem = "length" | "format" | "voice" | "pronoun" | "number" | "speed" | "untested" | "repeat";

export type ReportTextCheck = { ok: true; text: string } | { ok: false; problem: ReportTextProblem; detail: string };

export const tidyText = (text: string) => text.replace(/[–—]/g, "-").replace(/\s+/g, " ").trim();

const FORMAT = /[*_#`<>[\]{}|\\]|https?:|www\./i;
const VOICE = /\b(?:I|I'm|I've|I'd|me|my|myself|AI|Claude|Anthropic)\b/i;
const PRONOUN = /\b(?:he|she|him|her|his|hers|himself|herself)\b/i;

function textProblem(text: string, max: number): { problem: Exclude<ReportTextProblem, "number">; detail: string } | null {
  if (text.length === 0 || text.length > max) return { problem: "length", detail: `${text.length} characters` };
  for (const [problem, rule] of [["format", FORMAT], ["voice", VOICE], ["pronoun", PRONOUN]] as const) {
    const found = text.replaceAll(REPORT_TEXT_NAME, "").match(rule);
    if (found) return { problem, detail: found[0] };
  }
  return null;
}

const TIMING = new RegExp([
  String.raw`\b(?:quick|fast|slow|rapid|swift|speed|instant|immediate|brisk)\w*|\b(?:promptly|efficiently)\b`,
  String.raw`\b(?:pace[ds]?|pacing|hesitat\w*|fluently|automatic\w*|rush\w*|hurr(?:y|ied|ies|ying)|timed|timing|timer|stopwatch|lightning)\b`,
  String.raw`\b(?:beat|beats|beating|against|race|races|raced|racing)\s+the\s+clock\b`,
  String.raw`\bseconds\b|\bsecs?\b|\b(?:a|one|per|each|few|\d+)[\s-]+second\b(?!\s+(?:time|try|look|step|number|question|row))|\b(?:a|one|per|each|the|\d+)[\s-]+minute\b(?!\s+hands?)`,
  String.raw`\b\d+(?:\.\d+)?\s+(?:s|ms)\b|\bmilliseconds?\b`,
  String.raw`\b(?:right away|at once|in a (?:flash|snap)|in no time|no time at all|record time|on the spot|at a glance|without (?:a )?(?:pause|delay|stopping)|with no delay|a while|blink of an eye|good clip|steady rate|within moments|time to spare|(?:the )?time (?:ran|was) (?:out|up)|rattled off)\b`,
  String.raw`\b(?:zip|zoom|breez|rac|flew|fly|flying|sped)\w*\s+(?:through|past)\b`,
  String.raw`\b(?:took|takes?|taking|needs?|needed|needing|spent|spends?|spending)\s+(?:a\s+(?:bit|little)\s+)?(?:longer|(?:more|less|extra)\s+time)\b`,
  String.raw`\b(?:linger\w*|took a moment|more|less|extra|longer|shorter)\s+(?:time\s+)?(?:on|with|for)\s+(?:the\s+|each\s+)?(?:\w+\s+)?facts?\b`,
  String.raw`\btime\s+(?:per|on\s+each|to\s+(?:answer|recall|respond))\b`,
  String.raw`\bper\s+(?:fact|answer|question)\b`,
].join("|"), "i");
const FACTS_TOPIC = /\b(?:facts?|recall\w*|times\s+tables?|sums?|number\s+bonds?|(?:the|this)\s+(?:quick\s+)?round)\b/i;

const THE_TEST = String.raw`(?:the|this)\s+(?:quick\s+)?(?:(?:number\s+)?facts?\s+)?(?:test|round|quiz|assessment|questions)`;
const CHILD_WORK = String.raw`(?:answers?|remainders?|units?|regrouping|zeros?|zeroes|signs?|steps?|digits?|decimal\s+point|carry|carrying|labels?|working|work|estimates?|pictures?|drawing)`;
const NOT = String.raw`(?:\bnot|\bnever|n['’]t)`;
const UNTESTED = new RegExp([
  String.raw`\buntested\b`,
  String.raw`${NOT}\s+(?:yet\s+|really\s+|been\s+|be\s+|even\s+)*(?:tested|assessed|evaluated|examined)\b`,
  String.raw`${NOT}\s+(?:yet\s+|really\s+|been\s+|be\s+|even\s+)*asked\b(?!\s+(?:for\b|to\s+(?!(?:do|answer|try|solve|complete|work)\b)))`,
  String.raw`(?<!\b${CHILD_WORK}(?:\s+(?:in|of|on|for)\s+(?:the\s+)?\w+(?:\s+\w+)?)?\s+)(?:\b(?:is|are|was|were|be|being|been)(?:\s+not|\s+never|n['’]t)|${NOT}\s+(?:yet\s+)?been)\s+(?:yet\s+|really\s+)?(?:checked|measured|covered|included|tried|reached|looked\s+at|shown|given)\b(?!\s+by\b)`,
  String.raw`\b${THE_TEST}\s+(?:(?:did|does|do|has|have|had|could|would)(?:\s+not|n['’]t)|never)\s+(?:yet\s+|really\s+|even\s+)?(?:test|check|measur|assess|evaluat|examin|ask|cover|includ|reach|look|get|got|show|touch|go|went|contain|featur|explor|address)\w*`,
  String.raw`\b${THE_TEST}\s+(?:skipped|skips|left\s+out|leaves\s+out|omitted|missed|excluded|had\s+no|has\s+no|gave\s+no|asked\s+no|included\s+no|showed\s+no)\b`,
  String.raw`\b(?:not|never)\s+(?:on|in|part\s+of|included\s+in|covered\s+by)\s+${THE_TEST}\b`,
  String.raw`\b(?:left\s+out\s+of|missing\s+from|skipped\s+in|outside(?:\s+of)?|absent\s+from)\s+${THE_TEST}\b`,
  String.raw`\b(?:yet|remains?|still\s+needs?|needs?)\s+to\s+be\s+(?:tested|checked|measured|assessed)\b`,
  String.raw`\bno\s+(?:\w+\s+){0,2}questions?\b(?!\s+(?:wrong|right|incorrect|correct)\b)`,
  String.raw`\bno\s+(?:\w+\s+){0,2}facts?\s+(?:on|in)\s+${THE_TEST}\b`,
  String.raw`\bno\s+(?:results?|information|data)\b`,
  String.raw`\b(?:did\s+not|didn['’]t|was\s+not|wasn['’]t)\s+(?:get|given|see|shown|have)\s+(?:any\s+)?(?:\w+\s+){0,2}(?:questions?|facts?)\b(?!\s+(?:wrong|right|incorrect|correct)\b)`,
  String.raw`\bnot\s+(?:yet\s+)?known\b`,
  String.raw`\b(?:is|are|remains?|stays?)\s+unknown\b|\bunknown\s+(?:so\s+far|for\s+now|yet)\b`,
  String.raw`\bdo(?:\s+not|n['’]t)\s+(?:yet\s+)?know\b`,
].join("|"), "i");

const MAIN_UNTESTED = new RegExp([
  String.raw`\buntested\b`,
  String.raw`(?:\bnot|\bnever|n['’]t)\s+(?:yet\s+|been\s+|be\s+|really\s+)*(?:tested|checked|measured|assessed|asked|covered|included|part\s+of\s+the\s+(?:test|round))\b`,
  String.raw`\b(?:did\s+not|didn['’]t|does\s+not|doesn['’]t)\s+(?:test|check|measure|assess|ask|cover|include)\b`,
].join("|"), "i");

const ABOVE_LEVEL = new RegExp(
  String.raw`\bwork(?:s|ing)?\s+(?:above|beyond|higher\s+than)\s+(?:this|that|the|their|his|her|\{name\}'s)\s+(?:(?:tested|top|highest|current|working)\s+)?level\b`,
  "gi",
);
const NEGATION = /^(?:not|never|no|nor|cannot|without|neither)$|n['\u2019]t$/i;
const NEGATION_WINDOW = 10;

function repeatedClaim(text: string): string | null {
  for (const claim of text.matchAll(ABOVE_LEVEL)) {
    const before = text.slice(0, claim.index).match(/[\p{L}\p{N}'\u2019]+/gu) ?? [];
    if (!before.slice(-NEGATION_WINDOW).some((word) => NEGATION.test(word))) return claim[0];
  }
  return null;
}

export type ParentText = "summary" | "likely-cause";

export function parentTextProblem(text: string, grade: Grade, kind: ParentText = "likely-cause"): { problem: "speed" | "untested" | "repeat"; detail: string } | null {
  const anySpeed = grade < FACT_SPEED_FROM_GRADE && kind === "summary" ? text.match(TIMING) : null;
  if (anySpeed) return { problem: "speed", detail: anySpeed[0] };
  if (grade < FACT_SPEED_FROM_GRADE) {
    const sentences = text.split(/(?<=[.!?;])\s+/);
    for (const [i, sentence] of sentences.entries()) {
      const aboutFacts = FACTS_TOPIC.test(sentence) || (i > 0 && FACTS_TOPIC.test(sentences[i - 1]));
      const speed = aboutFacts ? sentence.match(TIMING) : null;
      if (speed) return { problem: "speed", detail: speed[0] };
    }
  }
  const untested = text.match(UNTESTED) ?? text.match(MAIN_UNTESTED);
  if (untested) return { problem: "untested", detail: untested[0] };
  const repeat = kind === "summary" ? repeatedClaim(text) : null;
  if (repeat) return { problem: "repeat", detail: repeat };
  return null;
}

const UNITS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const NUMBER_WORDS: Record<string, number> = {
  zero: 0, ...UNITS, ...TENS, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, hundred: 100, thousand: 1000, million: 1_000_000, dozen: 12, twice: 2,
  half: 0.5, halves: 0.5, quarter: 0.25, quarters: 0.25,
};
const COMPOUND = new RegExp(`\\b(${Object.keys(TENS).join("|")})[- ](${Object.keys(UNITS).join("|")})\\b`, "g");

function numbersIn(text: string): number[] {
  const digits = [...text.matchAll(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g)].map((m) => Number(m[0].replaceAll(",", "")));
  const lower = text.toLowerCase();
  const compounds = [...lower.matchAll(COMPOUND)].map((m) => TENS[m[1]] + UNITS[m[2]]);
  const words = [...lower.replace(COMPOUND, " ").matchAll(/[a-z]+/g)].flatMap((m) => (m[0] in NUMBER_WORDS ? [NUMBER_WORDS[m[0]]] : []));
  return [...digits, ...compounds, ...words];
}

function numbersOf(value: unknown, into = new Set<number>()): Set<number> {
  if (typeof value === "number") into.add(value);
  else if (typeof value === "string") for (const n of numbersIn(value)) into.add(n);
  else if (Array.isArray(value)) for (const v of value) numbersOf(v, into);
  else if (value && typeof value === "object") for (const v of Object.values(value)) numbersOf(v, into);
  return into;
}

const LEVEL = (level: number) => (level === 0 ? "kindergarten" : `grade ${level}`);
const STATUS = { secure: "Secure", developing: "Developing", "needs-attention": "Needs attention" } as const;
const FACTS = { secure: "Secure", quick: "Quick", "needs-practice": "Needs practice" } as const;

export function reportFacts(m: ReportModel) {
  const f = m.facts;
  const timed = m.level.grade >= FACT_SPEED_FROM_GRADE;
  return {
    child: REPORT_TEXT_NAME,
    school_grade: LEVEL(m.level.grade),
    working_level: m.level.working === null ? null : LEVEL(m.level.working),
    ...(m.level.grade > comparedGrade(m.level)
      ? { highest_level_the_test_checks: LEVEL(comparedGrade(m.level)), working_level_against_highest_level_tested: m.howWeHelp === "on-grade" ? "the same" : "below" }
      : { working_level_against_school_grade: m.howWeHelp === "on-grade" ? "the same" : m.howWeHelp === "behind" ? "below" : "above" }),
    level_is_estimate: m.level.confidence === "low",
    help_warning: m.helpWarning === true,
    areas: m.strands.map((s) => ({ area: s.name, result: STATUS[s.status], right: s.correct, questions: s.total })),
    number_facts:
      f && f.answered > 0 && f.accuracy && f.speed
        ? {
            what: f.scope, right: f.correct, answered: f.answered, accuracy: FACTS[f.accuracy],
            ...(timed ? { round_seconds: f.seconds, typical_seconds_per_fact: f.secondsPerFact, speed: FACTS[f.speed] } : {}),
          }
        : null,
    work: (m.work ?? []).map((w) => ({ question: w.prompt, answer: w.correct ? "right" : "not right", comment: w.comment })),
  };
}

export function checkReportText(model: ReportModel, text: string): ReportTextCheck {
  const check = checkAiText(text, reportFacts(model), REPORT_TEXT_MAX);
  const problem = check.ok ? parentTextProblem(check.text, model.level.grade, "summary") : null;
  return problem ? { ok: false, ...problem } : check;
}

export function checkAiText(text: string, facts: unknown, max: number): ReportTextCheck {
  const tidy = tidyText(text);
  const problem = textProblem(tidy, max);
  if (problem) return { ok: false, ...problem };
  const known = numbersOf(facts);
  const unknown = numbersIn(tidy).filter((n) => !known.has(n));
  if (unknown.length > 0) return { ok: false, problem: "number", detail: [...new Set(unknown)].join(", ") };
  return { ok: true, text: tidy };
}

export const REVIEW_SURE_SCORE = 0.8;
export const REVIEW_COMMENT_MAX = 240;
export const REVIEW_ERROR_TYPE_MAX = 60;

export interface ReviewResult {
  errorType: string;
  kind: WorkReview["kind"];
  comment: string;
  score: number;
}

export interface ReviewedWork {
  questionId: string;
  correct: boolean;
  prompt: string;
  answer: string;
  rightAnswer: string;
  text: string | null;
}

function commentNumbersKnown(comment: string, work: ReviewedWork): boolean {
  const sources = [work.prompt, work.answer, work.rightAnswer, work.text ?? ""];
  const known = numbersOf(sources);
  const digits = new Set(sources.join(" ").match(/\d/g)?.map(Number) ?? []);
  return numbersIn(comment).every((n) => known.has(n) || (Number.isInteger(n) && n >= 0 && n <= 9 && digits.has(n)));
}

export function workReview(work: ReviewedWork, result: ReviewResult): WorkReview {
  const comment = tidyText(result.comment);
  const scored = Number.isFinite(result.score) && result.score >= REVIEW_SURE_SCORE && result.score <= 1;
  const agrees = work.correct || result.kind !== "none";
  const sure = scored && agrees && textProblem(comment, REVIEW_COMMENT_MAX) === null && commentNumbersKnown(comment, work);
  return {
    questionId: work.questionId,
    errorType: tidyText(result.errorType).slice(0, REVIEW_ERROR_TYPE_MAX),
    kind: result.kind,
    comment,
    confidence: sure ? "high" : "low",
  };
}
