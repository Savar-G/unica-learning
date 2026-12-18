import { type StepItemKind, type StepTemplateRef } from "./workbook-item-data";
export { type StepItemKind, type StepTemplateRef } from "./workbook-item-data";
import { likelihoodWord } from "./workbook-likelihood";
import { takeAwayProblem } from "./workbook-wording";
import { commaNumbers } from "./workbook-template";
import { choicesFor, cleanTemplateText, disallowedFactorOne, integerAnswer, MOST_ANSWER_WORDS, needsColumnWork, NUMERIC, plausibleGroups, plausibleWrong, sequenceOf, UNIT_NUMBER } from "./workbook-template-text";
import { BC_SKILL_MAP } from "@/lib/assessment";
import { checkQuestionPackage, type AnswerRegion, type Item, type ItemCheck, type QuestionPackage } from "@/lib/question-package";
import { storedDomain, templateAnswerValue, templateScalar, type TemplateScalar, type TemplateSource } from "@/lib/question-package-template";
import type { Curriculum, CurriculumStep, NumberDomain, NumberRange, StepTemplate, TemplateDifficulty } from "@/lib/workbook-curriculum";
import { prepareTemplate, seededRandom, slotDomain } from "@/lib/workbook-curriculum/template";
import { isChallengeOnly, isTwoStep, templateAtLevel } from "@/lib/workbook-curriculum/house-templates";
import type { AiItem, BuiltQuestion, SlotPlace } from "@/lib/workbook-generator-items";
import type { SlotName } from "@/lib/workbook-page";
import { TWO_WAYS_LEVELS, twoWaysMethods } from "@/lib/workbook-two-ways";

export const STEP_STORY_PLACES: ReadonlySet<SlotName> = new Set<SlotName>(["word-problems", "picture-stories", "challenge", "math-in-the-world"]);
export const TEACH_PLACES: ReadonlySet<SlotName> = new Set<SlotName>(["now-you", "finish-these", "on-your-own", "practice-row", "unit-b-practice", "word-problems", "spot-the-error", "solve-it-two-ways", "try-first", "worked-example", "watch-one", "reminder"]);
export const NO_TEMPLATE_PLACES: ReadonlySet<SlotName> = new Set<SlotName>(["in-your-head", "how-do-you-know"]);

const BANNED_FROM_U4 = /\b(?:draw|drawing|trace|tracing)\b/i;
const BANNED = /\b(?:watch one|finish two|stretch you|unit [ab]|maybe)\b/i;

export function stepOf(curriculum: Curriculum, skill: string, step: number | null): CurriculumStep | null {
  const steps = curriculum.skillSteps(skill) ?? [];
  if (!steps.length) return null;
  return step === null ? steps.at(-1)! : steps.find((s) => s.number === step) ?? null;
}

export function stepRank(curriculum: Curriculum, skill: string, step: number | null): number | null {
  const level = curriculum.levelOfSkill(skill);
  const own = curriculum.skill(skill);
  const at = stepOf(curriculum, skill, step);
  if (!level || !own || !at) return null;
  return level.number * 10_000 + own.order * 20 + at.number;
}

export function stepBounds(step: CurriculumStep): { min: number; max: number } | null {
  const nums: number[] = [];
  const add = (d: NumberDomain) => {
    if (Array.isArray(d)) for (const v of d) { if (typeof v === "number") nums.push(v); }
    else { const r = d as NumberRange; nums.push(r.min, r.max, ...(r.values ?? [])); }
  };
  for (const d of Object.values(step.numbers ?? {})) add(d);
  for (const v of step.values ?? []) if (typeof v === "number") nums.push(v);
  return nums.length ? { min: Math.min(0, ...nums), max: Math.max(...nums) } : null;
}

export const printedNumbersOf = (text: string): number[] => (text.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);

export function stepRangeProblem(step: CurriculumStep, text: string): string | null {
  const bounds = stepBounds(step);
  if (!bounds) return null;
  const out = printedNumbersOf(text).find((n) => n < bounds.min || n > bounds.max);
  return out === undefined ? null : `the number ${out} is outside ${step.skill} step ${step.number}'s range (${bounds.min} to ${bounds.max})`;
}

function kindAt(place: SlotName | null, answer: string, text: string): { kind: StepItemKind; choices?: string[] } | null {
  const numeric = NUMERIC.test(answer) || UNIT_NUMBER.test(answer);
  if (place === "mixed-set") return numeric ? { kind: "mixed" } : null;
  if (place === "spot-the-error") return integerAnswer(answer) ? { kind: "spot" } : null;
  if (place === "solve-it-two-ways") return numeric ? { kind: "two-ways" } : null;
  const story = !!place && STEP_STORY_PLACES.has(place);
  if (numeric) return { kind: story ? "story" : "box" };
  const choices = choicesFor(text, answer);
  if (choices) return { kind: "choice", choices };
  const orderedNumbers = answer.length <= 64 && /^-?\d+(?:\.\d+|\/\d+)?(?:, -?\d+(?:\.\d+|\/\d+)?){1,5}$/.test(answer);
  const short = orderedNumbers || answer.length <= 24 && (answer.split(/\s+/).length <= MOST_ANSWER_WORDS || /^-?\d+(?:, -?\d+)+$/.test(answer));
  return short ? { kind: story ? "story" : "box" } : null;
}

export function mixedTemplateSign(t: Pick<StepTemplate, "format" | "answer" | "derived"> & { text?: string }): string | null {
  if (t.format !== "story") return null;
  let expression = t.answer.trim();
  for (let depth = 0; depth < 4; depth++) {
    const binary = /^([A-Za-z]\w*|\d+)\s*(\/\/|[+*\/-])\s*([A-Za-z]\w*|\d+)$/.exec(expression);
    if (binary) {
      if (t.text && [binary[1], binary[3]].some(name => {
        const token = /^\d+$/.test(name) ? `\\b${name}\\b` : `\\{${name}\\}`;
        const matches = [...t.text!.matchAll(new RegExp(token, "g"))];
        return !matches.length || matches.some(match => {
          const before = t.text!.slice(0, match.index);
          const after = t.text!.slice(match.index! + match[0].length);
          return /(?:[-−/]\s*|[\d}][.,]?)$/.test(before) || /^(?:\s*\/|[\d{]|[.,][\d{])/.test(after);
        });
      })) return null;
      return ({ "+": "+", "-": "−", "*": "×", "/": "÷", "//": "÷" } as Record<string, string>)[binary[2]];
    }
    const derived = t.derived && Object.entries(t.derived).find(([name]) => name === expression);
    if (!derived) return null;
    expression = derived[1].trim();
  }
  return null;
}

export function wantedDifficulty(place: SlotName | null, day: number, ordinal: number): TemplateDifficulty[] {
  if (place === "warm-up") {
    if (day <= 3) return ["easy", "medium", "hard"];
    if (day <= 6) return ordinal % 2 === 0 ? ["easy", "medium", "hard"] : ["medium", "easy", "hard"];
    return ordinal % 3 === 0 ? ["medium", "hard", "easy"] : ["hard", "medium", "easy"];
  }
  if (place === "challenge" || place === "show-what-you-know") return ["hard", "medium", "easy"];
  if (day >= 8 && (place === "on-your-own" || place === "practice-row" || place === "remember-these" || place === "unit-b-practice" || place === "friday-5")) return ["hard", "medium", "easy"];
  if (day >= 8 && (place === "now-you" || place === "finish-these")) return ["medium", "easy", "hard"];
  if (place === "now-you" || place === "finish-these" || place === "worked-example" || place === "watch-one" || place === "reminder" || place === "try-first") return ["easy", "medium", "hard"];
  if (place === "on-your-own") return ["medium", "hard", "easy"];
  if (place === "word-problems" || place === "picture-stories") return day >= 8 ? ["hard", "medium", "easy"] : ["medium", "easy", "hard"];
  if (place === "practice-row" || place === "unit-b-practice") {
    const turn = (ordinal + Math.floor((day - 1) / 3)) % 3;
    return turn === 0 ? ["easy", "medium", "hard"] : turn === 1 ? ["medium", "hard", "easy"] : ["hard", "medium", "easy"];
  }
  return ["medium", "easy", "hard"];
}

export function sentenceFrame(text: string, names: readonly string[]): string {
  const name = new RegExp(`\\b(?:${names.map((n) => n.replace(/[^A-Za-z]/g, "")).filter(Boolean).join("|") || "_"})\\b`, "g");
  return text.replace(name, "_").replace(/-?\d+(?:\.\d+)?/g, "#").replace(/\s+/g, " ").trim().toLowerCase();
}

const HAS_SENTENCE = /\{(?:name|They|they|them|their|Their|things|animals|foods|places|container)\}/;

const SMALL_THINGS = /\b\d{4,}\s+(leaves|beads|shells|stickers|crayons|marbles|buttons|blocks|acorns|apples|pencils|cookies|toy cars|stamps|grapes|carrots|muffins|crackers|pancakes|berries|orange slices|hockey cards|books|cards|pebbles|rocks|feathers|seeds|toys|balloons)\b/i;
const escapeWord = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export interface StepItemRequest {
  curriculum: Curriculum;
  skill: string;
  step: number | null;
  place: SlotName | null;
  level: number;
  day: number;
  seed: number;
  attempt: number;
  hardOnly?: boolean;
  allEasy?: boolean;
  maxDifficulty?: TemplateDifficulty;
  noColumnWork?: boolean;
  ordinal: number;
  usedOnPage?: ReadonlyMap<number, number>;
  room?: number;
  avoid?: string | null;
  interests?: { things: readonly string[]; places: readonly string[] };
}

export function sumTemplate(t: StepTemplate, allowUnits = false): boolean {
  const literals = [...t.answer.matchAll(/(['"])(.*?)\1/g)].map(([, , literal]) => literal);
  const numberWithUnit = allowUnits && literals.length > 0 && literals.every(literal => /^ (?:mm|cm|km|m|kg|g|mL|L|cm²|m²|cm³|m³|km per hour|words per minute)$/.test(literal));
  return ["bare", "missing", "story"].includes(t.format) && (!/['"]/.test(t.answer) || numberWithUnit)
    && !/\bevery (?:other )?place\b/i.test(t.text)
    && /[+×÷−]|\s-\s|\b(?:count on|count back|more|less|fewer|add|adds|take|takes|left|rest|altogether|times|groups? of|shares?|split|makes?|in all|total|each|every|per|holds?|fills?|grows?|loses?)\b/i.test(t.text);
}

export function templateProblem(t: StepTemplate, level: number): string | null {
  if (/\(picture:/i.test(t.text)) return "it needs a picture code cannot draw";
  const words = t.text.replace(/\{[^}]*\}/g, "#");
  if (/\b(?:shade|shades|shaded|colou?r in)\b/i.test(words)) return "it asks to shade a figure code does not print";
  if (/\b(?:dots?|counters?|tally|tallies|chart|graph|grid|picture|pictured|shown|array|bars?|pictograph|symbols?)\b/i.test(words)) return "it names a picture code does not print";
  if (/\bbackwards?\b|\bfacing the (?:right|wrong) way\b/i.test(words)) return "it needs a reversed numeral code cannot draw";
  if (likelihoodWord(words)) return `it rates likelihood as "${likelihoodWord(words)}", not never, sometimes or always`;
  if (/\blikely\b|\bcertain\b|\bpossible\b/i.test(t.answer)) return "its answer is a likelihood word other than never, sometimes or always";
  if (level >= 4 && BANNED_FROM_U4.test(words)) return "it asks for drawing or tracing";
  if (BANNED.test(words)) return "it uses rejected workbook wording";
  return null;
}

const numberAnswerOf = (t: StepTemplate) => ["bare", "missing", "story"].includes(t.format)
  && (t.format === "story" && /str\(/.test(t.answer) || [...t.answer.matchAll(/(['"])(.*?)\1/g)].every(([, , literal]) =>
    /^[\d\s$,+/.-]*$|^%\.?\d*[fgd]$|^ (?:mm|cm|km|m|kg|g|mL|L|cm²|m²|cm³|m³)$/.test(literal)));
const difficultyRank = (d: TemplateDifficulty) => ["easy", "medium", "hard"].indexOf(d);

export function challengeTemplateCount(curriculum: Curriculum, skill: string, step: number | null, level: number): number {
  const printable = (stepOf(curriculum, skill, step)?.templates ?? []).filter((t) => !templateProblem(t, level));
  const hardest = printable.filter(t => difficultyRank(t.difficulty) === Math.max(...printable.map(t => difficultyRank(t.difficulty))));
  const numeric = hardest.filter(numberAnswerOf);
  const reserved = numeric.length ? numeric : hardest;
  return reserved.length + printable.filter((t) => isTwoStep(t) && !reserved.includes(t)).length;
}

export function hasHardNumberTemplate(curriculum: Curriculum, skill: string, step: number | null, level: number): boolean {
  return (stepOf(curriculum, skill, step)?.templates ?? []).some((t) => t.difficulty === "hard" && numberAnswerOf(t) && !templateProblem(t, level));
}

const FILL_CACHE = new WeakMap<Curriculum, Map<string, ReturnType<typeof stepTemplateFill>>>();

export function stepTemplateItem(r: StepItemRequest): { ref: StepTemplateRef; text: string; numbers: number[] } | null {
  let cache = FILL_CACHE.get(r.curriculum);
  if (!cache) FILL_CACHE.set(r.curriculum, cache = new Map());
  const { curriculum: _c, usedOnPage, ...rest } = r;
  void _c;
  const key = JSON.stringify([rest, usedOnPage ? [...usedOnPage].sort((a, b) => a[0] - b[0]) : null]);
  if (cache.has(key)) { const hit = cache.get(key)!; return hit ? structuredClone(hit) : null; }
  if (cache.size > 200_000) cache.clear();
  const made = stepTemplateItemUncached(r);
  cache.set(key, made ? structuredClone(made) : null);
  return made;
}

function stepTemplateItemUncached(r: StepItemRequest): { ref: StepTemplateRef; text: string; numbers: number[] } | null {
  if ((r.place === "show-what-you-know" || r.place === "level-test") && !r.allEasy) {
    for (let k = 0; k < 48; k += 3) { const hard = stepTemplateFill({ ...r, attempt: r.attempt + k, hardOnly: true }); if (hard) return hard; }
    if (r.level >= 10) return null;
    const any = stepTemplateFill(r);
    return any ? { ...any, ref: { ...any.ref, hardest: true } } : null;
  }
  return stepTemplateFill(r);
}

function stepTemplateFill(r: StepItemRequest): { ref: StepTemplateRef; text: string; numbers: number[] } | null {
  const step = stepOf(r.curriculum, r.skill, r.step);
  const contexts = r.curriculum.contexts;
  if (!step?.templates?.length || !contexts) return null;
  const wanted = wantedDifficulty(r.place, r.day, r.ordinal);
  const numberAnswer = numberAnswerOf;
  const printable = step.templates.map((t, index) => ({ t: templateAtLevel(r.level, step, index, t), index })).filter(({ t }) => !templateProblem(t, r.level)
    && (r.place !== "warm-up" || t.format === "bare" || t.format === "missing")
    && (!r.maxDifficulty || difficultyRank(t.difficulty) <= difficultyRank(r.maxDifficulty))
    && (r.place !== "solve-it-two-ways" || sumTemplate(t)) && (r.place !== "spot-the-error" || numberAnswer(t))
    && (r.place === "challenge" || !isTwoStep(t))
    && (r.place === "challenge" || r.place === "show-what-you-know" || r.place === "level-test" || !isChallengeOnly(t)));
  if (!printable.length) return null;
  const rank = (d: TemplateDifficulty) => ["easy", "medium", "hard"].indexOf(d);
  const top = Math.max(...printable.map(({ t }) => rank(t.difficulty)));
  const hardest = printable.filter(({ t }) => rank(t.difficulty) === top);
  const numeric = hardest.filter(({ t }) => numberAnswer(t));
  const reserved = numeric.length ? numeric : hardest;
  const circled = (t: StepTemplate) => ["true-false", "choose", "compare"].includes(t.format);
  const harder = printable.filter((x) => (rank(x.t.difficulty) > top || rank(x.t.difficulty) === top && !circled(x.t)) && !reserved.includes(x));
  const rest = printable.filter((x) => !reserved.includes(x) && !harder.includes(x));
  let usable = r.place === "challenge" ? reserved : rest.length ? rest : printable.filter((x) => !harder.includes(x));
  const storyPage = !!r.place && STEP_STORY_PLACES.has(r.place) && r.place !== "challenge";
  if (r.place && TEACH_PLACES.has(r.place) && !storyPage && new Set(rest.map(({ t }) => t.format)).size < 3) usable = [...rest, ...reserved];
  else if (storyPage && (!rest.some(({ t }) => t.format === "story") || r.attempt >= 128)) usable = [...rest, ...reserved];
  const reviewPlace = !!r.place && !TEACH_PLACES.has(r.place) && !STEP_STORY_PLACES.has(r.place);
  if (r.place === "warm-up") usable = printable;
  else if (reviewPlace && (r.curriculum.levelOfSkill(r.skill)?.number ?? r.level) < r.level) usable = printable;
  else if (reviewPlace && r.attempt >= 192) usable = printable.filter((x) => !harder.includes(x));
  if (!usable.length) usable = printable;
  if (r.place === "mixed-set") usable = usable.filter(({ t }) => mixedTemplateSign(t));
  if (r.level <= 9 && r.attempt >= 320 && r.place !== "challenge" && r.place !== "show-what-you-know" && r.place !== "level-test" && (r.curriculum.levelOfSkill(r.skill)?.number ?? r.level) <= r.level) usable = printable;
  if (r.place && STEP_STORY_PLACES.has(r.place) && r.place !== "challenge" && r.attempt < 256 && usable.some(({ t }) => t.format === "story")) usable = usable.filter(({ t }) => t.format === "story");
  if (r.place === "challenge" && r.attempt < 256) usable = [...reserved, ...printable.filter((x) => isTwoStep(x.t) && !reserved.includes(x))];
  const topPlace = r.place === "show-what-you-know" || r.place === "level-test";
  if (topPlace) usable = r.hardOnly && r.level >= 10 ? printable.filter(({ t }) => rank(t.difficulty) === top)
    : r.hardOnly && printable.some(({ t }) => t.difficulty !== "easy") ? printable.filter(({ t }) => t.difficulty !== "easy") : printable;
  if (r.place === "show-what-you-know" && r.ordinal % 2 === 0 && r.attempt < (r.hardOnly ? 16 : 192) && usable.some(({ t }) => numberAnswer(t))) usable = usable.filter(({ t }) => numberAnswer(t));
  if (!usable.length) return null;
  const used = (i: number) => r.usedOnPage?.get(i) ?? 0;
  const storyPlace = !!r.place && STEP_STORY_PLACES.has(r.place) && r.place !== "challenge";
  const numberPlace = r.place === "solve-it-two-ways" || r.place === "spot-the-error";
  const fit = (t: StepTemplate) => numberPlace ? (["bare", "missing"].includes(t.format) ? 0 : t.format === "story" ? 2 : 1)
    : !storyPlace ? 0 : t.format === "story" ? 0 : ["bare", "missing"].includes(t.format) ? 1 : 2;
  const byDifficulty = r.place === "challenge" || topPlace || r.place === "warm-up" || r.place === "worked-example" || r.place === "watch-one" || r.place === "reminder";
  const order = usable
    .map((x, k) => ({ ...x, rank: wanted.indexOf(x.t.difficulty), turn: (k + r.seed) % usable.length }))
    .sort((a, b) => Number(isTwoStep(a.t)) - Number(isTwoStep(b.t)) || (byDifficulty ? a.rank - b.rank : 0) || fit(a.t) - fit(b.t) || used(a.index) - used(b.index) || a.rank - b.rank || a.turn - b.turn);
  const people = contexts.people.map((p) => p.name);
  for (let k = 0; k < order.length; k++) {
    const { t, index } = order[(k + r.attempt) % order.length];
    let prepared;
    try {
      const purchase = t.text.includes("{things}") && (/\$|\bdollars?\b|\b(?:buys?|bought)\b/.test(t.text)
        || !r.interests?.things.length && /Each \{container\} holds|puts .* in each \{container\}/.test(t.text));
      const people = r.place === "spot-the-error" ? contexts.people : contexts.people.filter((x) => x.name !== "Sam");
      const interest = r.interests ? { ...(r.interests.things.length ? { things: r.interests.things } : {}), ...(r.interests.places.length ? { places: r.interests.places } : {}) } : {};
      prepared = prepareTemplate(step, t, { ...contexts, people, ...interest, ...(purchase ? { things: ["books", "notebooks", "tickets", "toy cars"] } : {}) });
    } catch { continue; }
    const random = seededRandom(((r.seed * 31 + r.attempt * 7919 + k * 104729) % 2147483647) + 1);
    const fills: { ref: StepTemplateRef; text: string; numbers: number[] }[] = [];
    const tries = r.place === "challenge" || topPlace ? 24 : r.place === "warm-up" ? 18 : 12;
    for (let tryNo = 0; tryNo < tries; tryNo++) {
      let filled;
      try { filled = prepared.fill(random); } catch { break; }
      let text = cleanTemplateText(filled.text);
      const seq = sequenceOf(text, filled.answer);
      if (seq && r.place !== "spot-the-error" && r.place !== "solve-it-two-ways") text = seq.text;
      if (r.avoid && new RegExp(`\\b${r.avoid}\\b`, "i").test(text)) continue;
      if ((text.match(/ \+ /g) ?? []).length >= 2) text = text.replace(/ \+ 0+(?=\s*(?:[+=.?]|$))/g, "");
      if (disallowedFactorOne(text, r.level)) continue;
      if (r.place === "challenge" && (/(?:^|[^\d.,])0 (?:and|\+)|(?:and|\+) 0(?![\d.,])/.test(text) || filled.answer === "0")) continue;
      text = text.replace(/^True or false: counting by (\d+), (\d+) marks? above (\d+) is (\d+)\.$/, (_, k: string, m: string, v: string, shown: string) =>
        `True or false: start at ${v} and count on by ${k}s ${m === "1" ? "once" : m === "2" ? "twice" : `${m} times`}. You reach ${shown}.`);
      text = text.replace(/\b(They|they) (has|does|is|was|[a-z]+?(?:ches|shes|xes|sses|oes)|[a-z]+s)\b/g, (_, who: string, verb: string) =>
        `${who} ${({ has: "have", does: "do", is: "are", was: "were" } as Record<string, string>)[verb] ?? (/(?:ch|sh|x|ss|o)es$/.test(verb) ? verb.slice(0, -2) : verb.slice(0, -1))}`);
      if (/\b1 (?!(?:more|less|fewer|of|and|or|is|to|in|comes|makes|says|gets|eats|has|was|goes|needs|wants|plus|minus|times|tens|ones)\b)(?:hockey |toy |orange )?[a-z]+s\b/i.test(text) || /\b(?:has|have|had|picks|sees|finds) 0\b/i.test(text) || /(?:^|[^\d.,/])1 are\b/.test(text)) continue;
      text = plausibleGroups(text);
      if (r.level >= 13 && /\bpacks? of 1 [a-z]|\bholds? 1 [a-z]+s\b|\bwith 1 [a-z]+s in each\b/i.test(text)) continue;
      if (/\b(?:red|blue|green|yellow|purple|orange)\b(?! slices)/i.test(text) && /\b(?:apples?|acorns?|leaves|leaf|carrots?|grapes?|berries|berry|cookies|cookie|pancakes?|muffins?|crackers?|orange slices|pumpkins?|bananas?|shells?|pinecones?|pebbles?)\b/i.test(text)) continue;
      const SMALL = r.interests?.things.length ? new RegExp(`${SMALL_THINGS.source.slice(0, -3)}|${r.interests.things.map(escapeWord).join("|")})\\b`, "i") : SMALL_THINGS;
      const small = SMALL.exec(text);
      if (small) {
        if (/\b(?:holds?|box(?:es)?|bags?|jars?|trays?|baskets?|bins?|containers?|packs?|bottles?)\b/i.test(text)) continue;
        const big = (r.seed + r.attempt + tryNo) % 2 ? "points" : "tickets";
        text = text.replace(new RegExp(`\\b${small[1]}\\b`, "gi"), big);
      }
      if (templateProblem({ ...t, text }, r.level)) continue;
      if (r.noColumnWork && needsColumnWork(text)) continue;
      const roomLimit = r.place === "warm-up" && r.room !== undefined && r.level >= 10 && commaNumbers(filled.answer).length >= 4
        ? Math.min(r.room, 19)
        : r.room;
      if (roomLimit !== undefined && (r.place === "warm-up" ? commaNumbers(text).length : text.length) > roomLimit) continue;
      if (stepRangeProblem(step, text) || stepRangeProblem(step, filled.answer)) continue;
      if (topPlace && r.level >= 10 && !r.allEasy) {
        const bounds = stepBounds(step);
        const largest = Math.max(0, ...printedNumbersOf(text), ...printedNumbersOf(filled.answer));
        if (bounds && bounds.max >= 10 && largest < bounds.min + (bounds.max - bounds.min) / 2) continue;
      }
      if (takeAwayProblem(text, Number(filled.answer))) continue;
      let answer = filled.answer;
      let labels: [string, string][] | null = null;
      if (/'name'/.test(t.answer)) {
        const who = people.find((n) => new RegExp(`\\b${n}\\b`).test(text));
        if (!who || !/\b(?:a|the) friend\b/.test(text) || (answer !== "name" && answer !== "friend")) break;
        labels = [["name", who], ["friend", "the friend"]];
        answer = answer === "name" ? who : "the friend";
      }
      const at = labels ? { kind: "choice" as const, choices: labels.map(([, word]) => word) }
        : seq && r.place !== "spot-the-error" && r.place !== "solve-it-two-ways" ? { kind: "sequence" as const } : kindAt(r.place, answer, text);
      if (!at) break; if (r.place === "solve-it-two-ways" && TWO_WAYS_LEVELS.has(r.level) && !twoWaysMethods({ text, templateId: `${step.skill}#${step.number}.${index}`, operation: null, level: r.level })) continue;
      if (r.place === "warm-up" && (at.kind !== "box" || !NUMERIC.test(answer))) break;
      if (r.place === "challenge" && at.kind === "choice" && /str\(/.test(t.answer) && /['"](?:yes|no)['"]/.test(t.answer)) continue;
      if (at.kind === "choice") text = text.replace(/\b(?:Write|Say)\s+(true or false|yes or no)\b/gi, "Circle $1");
      const slots: TemplateSource["slots"] = [];
      let ok = true;
      for (const [name, ref] of Object.entries(t.slots)) {
        const value = templateScalar(filled.values[name]);
        if (!value) { ok = false; break; }
        slots.push({ name, value, domain: storedDomain(slotDomain(step, ref)) });
      }
      const values = step.values ? step.values.map((v) => (typeof v === "number" ? (Number.isInteger(v) ? { int: String(v) } : { dec: String(v) }) : { text: v })) as TemplateScalar[] : null;
      if (!ok) break;
      const source: TemplateSource = { answer: t.answer, check: t.check || null, derived: Object.entries(t.derived ?? {}), slots, values, ...(labels ? { labels } : {}) };
      const shown = at.kind === "spot" ? String(plausibleWrong(Number(filled.answer), stepBounds(step))) : undefined;
      const level = (d: TemplateDifficulty) => ["easy", "medium", "hard"].indexOf(d);
      const ref: StepTemplateRef = {
        skill: step.skill, step: step.number, index, format: t.format, difficulty: t.difficulty, kind: at.kind, source, answer,
        declaration: { source: "template", reference: { unit: r.curriculum.skill(step.skill)!.unit, skill: step.skill, step: step.number } },
        ...("choices" in at && at.choices ? { choices: at.choices } : {}), ...(shown !== undefined ? { shown } : {}),
        ...(at.kind === "sequence" && seq ? { terms: seq.terms, seqStep: seq.step } : {}),
        frame: sentenceFrame(text, people), drill: !HAS_SENTENCE.test(t.text),
        rank: stepRank(r.curriculum, step.skill, step.number) ?? 0, bounds: stepBounds(step),
        hardest: level(t.difficulty) >= Math.max(...printable.map((x) => level(x.t.difficulty))),
        challengeTemplates: reserved.length, reserved: reserved.some((x) => x.index === index),
      };
      const found = { ref, text, numbers: printedNumbersOf(text) };
      if (r.place !== "challenge" && !topPlace && r.place !== "warm-up") return found;
      if (!fills.some((f) => f.text === found.text && f.ref.answer === found.ref.answer)) fills.push(found);
    }
    if (fills.length) {
      const size = (f: (typeof fills)[number]) => Math.max(0, ...f.numbers, ...printedNumbersOf(f.ref.answer));
      if (r.place === "warm-up") {
        fills.sort((a, b) => size(a) - size(b));
        const anchor = r.day <= 3 ? 0.15 : r.day <= 6 ? 0.5 : 0.85;
        const target = Math.floor((fills.length - 1) * anchor);
        const round = Math.floor(r.attempt / Math.max(1, order.length));
        const offset = round === 0 ? 0 : (round % 2 === 1 ? 1 : -1) * Math.ceil(round / 2);
        const pick = Math.max(0, Math.min(fills.length - 1, target + offset));
        return fills[pick];
      }
      fills.sort((a, b) => size(b) - size(a));
      const k = topPlace ? Math.floor(r.attempt / Math.max(1, order.length)) % Math.min(3, fills.length) : Math.floor(r.attempt / Math.max(1, order.length));
      return fills[Math.min(fills.length - 1, k)];
    }
  }
  return null;
}

export function stepAiItem(slot: string, ref: StepTemplateRef, text: string): AiItem {
  return {
    slot, skill: ref.skill, difficulty: ref.difficulty === "easy" ? 1 : ref.difficulty === "medium" ? 2 : 3 as 1 | 2 | 3, text,
    format: ref.kind === "mixed" ? "tick-and-number" : ref.kind === "story" ? "show-work" : ref.kind === "spot" ? "spot-the-error" : ref.kind === "two-ways" ? "two-ways" : "write-number",
    operation: null, wrongAnswers: [], easier: null, shownWrong: null, figure: null, numbers: [], places: null, direction: null, sequence: null,
    pattern: null, relation: null, figureShows: null, name: null, thing: null,
  } as AiItem;
}

const standardOf = (skill: string) => BC_SKILL_MAP.standards.find((s) => s.skills.some((k) => k.id === skill))?.code ?? null;

export function stepItem(ref: StepTemplateRef): Item {
  const answer = templateAnswerValue(ref.answer);
  const box = (id: string, label: string | null): AnswerRegion => ({ id, kind: "box", label, answer: answer as never });
  const check = (region: string): ItemCheck => ({ kind: "template", region, source: ref.source });
  const base = { scorable: true, parentChecked: false, error: null };
  switch (ref.kind) {
    case "mixed": {
      const sign = mixedTemplateSign({ format: ref.format, answer: ref.source.answer, derived: Object.fromEntries(ref.source.derived) });
      return {
        ...base, format: "tick-and-number",
        regions: [
          { id: "operation", kind: "choice", mark: "tick", label: "Tick the operation", choices: ref.choices ?? ["+", "−", "×", "÷"], answer: sign ?? "" },
          box("answer", "Write the answer"), { id: "work", kind: "work", label: "Show your work" },
        ],
        checks: [check("answer"), { kind: "template-choice", region: "operation", source: { ...ref.source, answer: `'${sign ?? ""}'` } }],
      };
    }
    case "story":
      return { ...base, format: "show-work", regions: [box("answer", null), { id: "work", kind: "work", label: "Show your work" }], checks: [check("answer")] };
    case "two-ways":
      return { ...base, format: "two-ways", regions: [{ id: "method-1", kind: "work", label: "Method 1" }, { id: "method-2", kind: "work", label: "Method 2" }, box("answer", null)], checks: [check("answer")] };
    case "spot":
      return {
        ...base, format: "spot-the-error",
        regions: [{ id: "right", kind: "choice", mark: "tick", label: "Is it right?", choices: ["Yes", "No"], answer: ref.shown === ref.answer ? "Yes" : "No" }, box("fix", "Fix it")],
        checks: [{ kind: "template-shown", region: "right", source: ref.source, shown: ref.shown! }, check("fix")],
      };
    case "choice":
      return { ...base, format: "circle", regions: [{ id: "answer", kind: "choice", mark: "circle", label: null, choices: ref.choices!, answer: ref.answer }], checks: [{ kind: "template-choice", region: "answer", source: ref.source }] };
    case "box":
      return { ...base, format: answer.type === "text" ? "write-words" : "write-number", regions: [box("answer", null)], checks: [check("answer")] };
    case "sequence": {
      let k = 0;
      const values = ref.answer.split(", ").map(Number);
      const regions: AnswerRegion[] = [];
      const terms = ref.terms!.map((t) => {
        if (t !== null) return { type: "number" as const, value: t };
        const id = `b${++k}`;
        regions.push({ id, kind: "box", label: null, answer: { type: "number", value: values[k - 1] } });
        return { region: id };
      });
      return { ...base, format: "boxes", regions, checks: [{ kind: "sequence", terms, step: { type: "number", value: ref.seqStep! } } as ItemCheck] };
    }
  }
}

export function stepTemplateOf(p: QuestionPackage): { skill: string; step: number; index: number; format: string } | null {
  const m = /^([^#\s]+)#(\d+)\.(\d+):([a-z-]+)$/.exec(p.templateId ?? "");
  return m && p.ref.source === "workbook" ? { skill: m[1], step: Number(m[2]), index: Number(m[3]) - 1, format: m[4] } : null;
}

export function buildStepItem(ref: StepTemplateRef, text: string, place: SlotPlace, textSource: "code" | "ai"): BuiltQuestion {
  const standard = standardOf(ref.skill);
  if (!standard) return { package: null, stepIds: [], check: { status: "failed", reason: `the skill ${ref.skill} is not in the BC skill map` } };
  const pkg: QuestionPackage = {
    id: place.id,
    ref: { source: "workbook", workbookId: place.workbookId, page: place.page, question: place.question },
    templateId: `${ref.skill}#${ref.step}.${ref.index + 1}:${ref.format}`,
    textSource,
    text,
    item: stepItem(ref),
    answer: null, operation: null, steps: [],
    skill: { standard, skills: [ref.skill] },
    level: place.level,
    difficulty: ref.difficulty === "easy" ? 1 : ref.difficulty === "medium" ? 2 : 3,
    wrongAnswers: [], easierExample: null,
  };
  const checked = checkQuestionPackage(pkg);
  if (checked.status === "failed" || checked.status === "unsupported") return { package: null, stepIds: [], check: { status: "failed", reason: checked.reason } };
  return { package: pkg, stepIds: [], stepDeclaration: ref.declaration, itemStep: ref.declaration?.reference ?? null, check: checked.status === "checked" ? { status: "checked" } : { status: "not-checked", reason: checked.reason } };
}

export function stepStoryProblem(text: unknown, numbers: readonly number[], ref: StepTemplateRef, level: number): string | null {
  if (typeof text !== "string" || !text.trim()) return "the writer gave no question text";
  const read = printedNumbersOf(text).sort((a, b) => a - b), given = [...numbers].sort((a, b) => a - b);
  if (JSON.stringify(read) !== JSON.stringify(given)) return `the text must use exactly the code-picked numbers: ${given.join(", ")}`;
  if (level >= 4 && BANNED_FROM_U4.test(text)) return "the writer changed the task to drawing or tracing";
  if (BANNED.test(text) || /\b(?:in all|altogether|left over)\b/i.test(text)) return "the story uses rejected wording";
  if (!/\?\s*$/.test(text.trim()) && ref.kind === "story") return "a story ends with its question";
  return null;
}
