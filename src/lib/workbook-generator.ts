import {
  type FitProblem, type BookPageType, type StoredQuestion as GeneratedQuestion, type PageFit,
  type StoredPage as GeneratedPage, type StoredWorkbook as GeneratedWorkbook, type CallAsk,
  type StoredCall,
} from "./stored-workbook";
export {
  type FitProblem, BOOK_PAGE_TYPES, type BookPageType, type StoredQuestion as GeneratedQuestion,
  type PageFit, type StoredPage as GeneratedPage, type LeftOut, type StoredWorkbook as GeneratedWorkbook,
  STORED_DRAFT_VERSION as GENERATED_DRAFT_VERSION, READABLE_DRAFT_VERSIONS, type CallAsk, type StoredCall,
} from "./stored-workbook";
import { reviewMasteryStep } from "./workbook-review-level";
import { questionWorkSpace } from "./workbook-work-space";
import { answerInstruction, isWarmUpPage, practiceInstruction } from "./workbook-page-instructions";
import type { EditCall } from "@/lib/workbook-edit-calls";
import { choiceInstruction, choicePageInstruction, choiceAddOn } from "@/lib/workbook-layout-check";
import { BC_SKILL_MAP } from "@/lib/assessment";
import { withTimeLimit, type AiClient } from "@/lib/ai-client";
import { WorkbookAiUnavailable } from "@/lib/workbook-ai-unavailable";
import { checkQuestionPackage, type QuestionPackage } from "@/lib/question-package";
import { isQrToken, isUuid } from "@/lib/workbook-content";
import type { Curriculum } from "@/lib/workbook-curriculum";
import { buildQuestion, isCodeWorded, ITEMS_SCHEMA, kindProblem, relationWordings, selectedItemStep, type BuiltQuestion, type QuestionCheck, type SlotWording } from "@/lib/workbook-generator-items";
import { attachWorkbookMayaOperations, withWorkbookMayaOperation, printedWorkbookQuestion } from "@/lib/workbook-maya-operation";
import { isOneMoreLessSkill } from "@/lib/number-words";
import { solveCheck, solveReason, toSolve, type SolveLog, type Solver, type SolveVerdict } from "@/lib/workbook-solve-check";
import { gateMark, gateNeedsRewrite, type QuestionGateMark, type QuestionGateRun, type StoredQuestionGate } from "@/lib/workbook-run-gates";
import { canonical, digestOf } from "@/lib/workbook-digest";
import { BOYS, fillFrame, frameDoes, framePair, framesFor, GIRLS, PEOPLE, THINGS, quantityStoryProblem, storyProblem, type Action, type WordingKind } from "@/lib/workbook-wording";
import {
  bookPageContent, dayPageContent, layoutDayPage, mistakesFor, rangeProblem, samAnswer, skillSigns, levelSigns, samFix, samProblem, skillRange, slotRanges, templateMethod, PANEL_SLOTS, SLOT_FORMATS, STRICT_SLOTS,
  type DayLayout, type NumberRange,
} from "@/lib/workbook-book";
import { floorOmission, leaveOffFailed, pageFitOf } from "@/lib/workbook-print-rules";
import { pageId, type Omission, type PageContent, type SlotName } from "@/lib/workbook-page";
import { planIntros, withIntros, withPlanned, writtenTwoWaysProblem } from "@/lib/workbook-taught";
import { dayDifficulty, type PlannedPage, type PlannedPart, type WorkbookPlan } from "@/lib/workbook-plan";
import { estimatedDayMinutes, generatedDayTime, scheduledItemProblem } from "@/lib/workbook-feedback-check";
import { workbookEditItem } from "@/lib/workbook-edit-item";
import type { DraftPage } from "@/lib/workbook-render";
import { textRoom, slotMax, pagePlan } from "@/lib/workbook-template";
import { checkWholeBook, workbookQuality, pageMinimum, questionMinutes, typeKey, type BookQuality } from "@/lib/workbook-quality";
import { extraPracticeRepeats, twoWaysCountsAsStory } from "@/lib/workbook-early-levels";
import { approvedQuestionTypes, buildPlannedItem, planItem, itemExamples, itemNumber, ITEM_EXAMPLES, STORY_EXPLAIN, type ItemPlan } from "@/lib/workbook-item-plan";
import { isNumberStory } from "@/lib/workbook-code-story";
import { cardFrame, cardFrameProblem, cardNumbers, type CardFrameUse, largestNumber, operationStory, printedForm, sentenceFrameOf, stemOf, storyKind, storyFrame, taskIdentity, taskType, wordedTask } from "@/lib/workbook-task-identity";
import { COMPACT_STORY_FRAMES } from "@/lib/workbook-story-bank";
import { childSamMistakes, difficultyDay, daySchedule, INTEREST_SHARE, interestEligible, interestShareProblems, interestWords, printsInterest, shortStories, SHORT_STORY_WORDS, storyThings, styleKinds, templateSpotShown, warmUpFact, warmUpShareProblems, warmUpSkill, type WarmUpFact } from "@/lib/workbook-personal-items";
import { isTwoStep, routingTemplates } from "@/lib/workbook-curriculum/house-templates";
import { buildStepItem, mixedTemplateSign, NO_TEMPLATE_PLACES, STEP_STORY_PLACES, stepAiItem, stepBounds, stepOf, stepRank, stepTemplateItem, stepTemplateOf, sumTemplate, templateProblem } from "@/lib/workbook-step-items";
import { easiestWarmUpSlot, warmUpAllowedSteps, warmUpMaxChars, warmUpSlotTarget } from "@/lib/workbook-warm-up";
import { factItem } from "@/lib/workbook-warm-up-fact";

function needsOwnPractice(input: GenerateInput, w: PageWork, slot: Slot): boolean {
  const youngLikelihood = input.plan.level === 4 && !!slot.part.step && /likelihood/.test(slot.part.step.skill);
  if ((input.plan.level < 10 && !youngLikelihood) || w.page.extraPractice || !["practice", "practice-2"].includes(w.page.type)) return false;
  const counted = (s: Slot) => !["remember-these", "spot-the-error", "solve-it-two-ways", "warm-up", "how-do-you-know"].includes(s.place ?? "");
  if (!slot.part.step || !counted(slot)) return false;
  const practice = w.slots.filter(counted);
  const own = practice.filter(s => s.id !== slot.id && s.contract && (!s.part.step || !s.contract.template
    || s.contract.template.skill === s.part.step.skill && s.contract.template.step === s.part.step.step)).length;
  return own < (youngLikelihood ? 4 : Math.min(3, Math.ceil(practice.length / 2)));
}

function slotStep(input: GenerateInput, slot: Slot, attempt: number, level: number, day = 0, ownPractice = false): { skill: string; step: number } | null {
  const part = slot.part;
  if (part.step) {
    if (ownPractice) return { skill: part.step.skill, step: part.step.step };
    if (slot.place === "solve-it-two-ways") {
      const sums = (x: { skill: string; step: number }) => routingTemplates(stepOf(input.curriculum, x.skill, x.step)).some(t => sumTemplate(t) && !templateProblem(t, level));
      const own = { skill: part.step.skill, step: part.step.step };
      if (!sums(own)) {
        const rank = stepRank(input.curriculum, own.skill, own.step) ?? 0;
        const prior = earlierSteps(input, slot, day, level, true)
          .filter(x => (stepRank(input.curriculum, x.skill, x.step) ?? Infinity) < rank && sums(x))
          .sort((a, b) => (stepRank(input.curriculum, b.skill, b.step) ?? 0) - (stepRank(input.curriculum, a.skill, a.step) ?? 0));
        if (prior.length) return prior[Math.floor(attempt / 6) % prior.length];
      }
    }
    const stories = storySteps(input, slot, day, level);
    if (stories.length) return stories[Math.floor(attempt / 6) % stories.length];
    const ordinal = Number(slot.id.split(".")[1]) || 1;
    if (!slot.refillOwnStep && (slot.place === "on-your-own" && ordinal >= 6 || slot.place === "practice-row" && ordinal >= 8) && attempt < LATE_ATTEMPT) {
      const earlier = earlierSteps(input, slot, day, level);
      if (earlier.length) return earlier[(ordinal + Math.floor(attempt / 12)) % earlier.length];
    }
    if (attempt >= LATE_ATTEMPT && slot.place !== "challenge") {
      const taught = earlierSteps(input, slot, day, level, true);
      if (taught.length) return taught[((Number(slot.id.split(".")[1]) || 1) - 1 + Math.floor((attempt - LATE_ATTEMPT) / 6)) % taught.length];
    }
    return { skill: part.step.skill, step: part.step.step };
  }
  const own = part.reviewSteps;
  if (!own?.length) return null;
  const late = attempt >= LATE_ATTEMPT ? [...(input.plan.days.find((d) => d.day === day)?.pages ?? []).flatMap((p) => p.parts.flatMap((x) => x.reviewSteps ?? [])), ...taughtSteps(input, day, level)] : [];
  const list = [...new Map([...own, ...late].map((x) => [`${x.skill}#${x.step}`, x])).values()];
  const ordinal = (Number(slot.id.split(".")[1]) || 1) - 1;
  const checks = (part.weakChecks ?? []).flatMap((c) => Array.from({ length: c.items }, (_, i) => c.skills[i % c.skills.length]));
  if (ordinal < checks.length && attempt < 12) {
    const x = own.find((r) => r.skill === checks[ordinal]);
    const step = x && stepOf(input.curriculum, x.skill, x.step);
    if (x && step?.templates?.some((t) => !templateProblem(t, level))) return { skill: x.skill, step: step.number };
  }
  for (let k = 0; k < list.length; k++) {
    const x = list[(ordinal + Math.floor(attempt / 6) + k) % list.length];
    const step = stepOf(input.curriculum, x.skill, slot.place === "mixed-set" ? reviewMasteryStep(input.curriculum, level, x.skill) ?? x.step : x.step);
    if (step?.templates?.some((t) => !templateProblem(t, level) && (slot.place !== "mixed-set" || mixedTemplateSign(t)))) return { skill: x.skill, step: step.number };
  }
  return null;
}

function templateContractFor(input: GenerateInput, w: PageWork, slot: Slot, attempt: number): ItemPlan | null | undefined {
  if (input.itemPolicy !== "approved-v1" || !input.curriculum.contexts) return undefined;
  if (slot.place && NO_TEMPLATE_PLACES.has(slot.place) && slot.place !== "how-do-you-know") return undefined;
  const warmUp = slot.place === "warm-up";
  const { ordinal: warmUpOrdinal, target: warmUpTarget } = warmUp ? warmUpSlotTarget(input.curriculum, input.plan, w.day, w.slots, slot, attempt) : { ordinal: 0, target: null };
  const selected = warmUp ? (warmUpTarget && { skill: warmUpTarget.skill, step: warmUpTarget.step }) : slotStep(input, slot, attempt, input.plan.level, w.day, needsOwnPractice(input, w, slot));
  const own = selected && slot.part.step?.skill === selected.skill && slot.part.step.step === selected.step;
  const at = selected && slot.place !== "warm-up" && !own ? { ...selected, step: reviewMasteryStep(input.curriculum, input.plan.level, selected.skill) ?? selected.step } : selected;
  if (!at) return undefined;
  const step = stepOf(input.curriculum, at.skill, at.step);
  if (!step?.templates?.length) return undefined;
  const level = input.plan.level;
  const bounds = stepBounds(step) ?? { min: 0, max: 0 };
  const dayRange = { min: bounds.min, max: bounds.max, pictures: false, help: "none" as const };
  if (slot.place === "how-do-you-know") {
    const item = stepAiItem(slot.id, { skill: at.skill, step: at.step, index: 0, format: "explain", difficulty: "medium", kind: "box", source: { answer: "0", check: null, derived: [], slots: [], values: null }, answer: "", frame: "", drill: false, rank: 0, bounds: null, hardest: false }, "How can you check the first story on this page?");
    return { type: "template", source: "explain", item: { ...item, format: "written-reason" }, numbers: [], dayRange };
  }
  const ordinal = warmUp ? warmUpOrdinal : (Number(slot.id.split(".")[1]) || 1) - 1;
  const frameStep = !warmUp && /ten-frame/i.test(`${step.name} ${step.representation}`) && approvedQuestionTypes(at.skill).includes("count") && level >= 4;
  if (frameStep && attempt < 8 && ordinal % 3 === 2 && slot.place && !STEP_STORY_PLACES.has(slot.place) && !["spot-the-error", "solve-it-two-ways"].includes(slot.place)) {
    const count = step.numbers?.count;
    if (count && !Array.isArray(count)) {
      const r = count as { min: number; max: number };
      const planned = planItem({ skill: at.skill, slot: slot.id, level, day: w.day, ordinal: w.number * 31 + ordinal + 1, attempt, range: { min: r.min, max: r.max, pictures: false, help: "none" } });
      if (planned?.type === "count" && planned.numbers[0] >= r.min && planned.numbers[0] <= r.max) return planned;
    }
  }
  const panel = /^e\d+$/.test(slot.id);
  const used = new Map<number, number>();
  if (!panel) for (const s of w.slots) if (s !== slot && s.contract?.template && s.contract.template.skill === at.skill && s.contract.template.step === at.step) used.set(s.contract.template.index, (used.get(s.contract.template.index) ?? 0) + 1);
  const drill = slot.place ? roomOf(input, slot.place, w.day) : null;
  const card = slot.place === "show-what-you-know" || slot.place === "level-test";
  const room = warmUp ? warmUpMaxChars(level)
    : drill && slot.place !== "spot-the-error" ? (card ? drill.perLine * 3 : Math.round(Math.max(drill.characters * 2, drill.perLine * 3) * (attempt >= 128 && LONGER_PLACES.has(slot.place!) ? 1.6 : 1))) : undefined;
  const fill = stepTemplateItem({
    curriculum: input.curriculum, skill: at.skill, step: at.step, place: panel ? "worked-example" : slot.place, level, day: warmUp ? w.day : difficultyDay(input.plan, w.day),
    seed: hashOf(`${input.workbookId}:${w.number}:${slot.id}`) % 1_000_000_007, attempt, ordinal, usedOnPage: used, room, avoid: input.book?.child || null,
    ...(warmUpTarget?.maxDifficulty ? { maxDifficulty: warmUpTarget.maxDifficulty } : {}),
    ...(warmUpTarget?.noColumnWork ? { noColumnWork: true } : {}),
    ...(slot.interest ? { interests: interestWords(input.plan) } : {}),
  });
  if (!fill) return null;
  const filled = { ...fill };
  if (filled.ref.kind === "mixed") filled.ref = { ...filled.ref, choices: levelSigns(input.curriculum, level) };
  if (slot.place === "spot-the-error" && filled.ref.kind === "spot" && slot.personalSpot) {
    const shown = templateSpotShown(input.curriculum, input.plan, at.skill, at.step, filled.text);
    if (shown !== null && String(shown) !== filled.ref.answer) filled.ref = { ...filled.ref, shown: String(shown) };
  }
  if (panel && !/likelihood/.test(at.skill) && filled.ref.kind !== "sequence" && !templateMethod(filled.ref.source, filled.text, filled.ref)) return null;
  const story = filled.ref.kind === "story" && filled.ref.format === "story" && !panel;
  return {
    type: "template", source: story ? "story" : "code", item: stepAiItem(slot.id, filled.ref, filled.text), numbers: filled.numbers, dayRange, template: filled.ref,
    ...(story && slot.place ? (() => { const r = roomOf(input, slot.place!, w.day); return r ? { textBudget: { ...r, perLine: Math.floor(r.perLine * .9) } } : {}; })() : {}),
  };
}

const LATE_ATTEMPT = 320;

function earlierSteps(input: GenerateInput, slot: Slot, day: number, level: number, all = false): { skill: string; step: number }[] {
  const at = slot.part.step;
  if (!at) return [];
  const reviewed = (input.plan.days.find((d) => d.day === day)?.pages ?? []).flatMap((p) => p.parts.flatMap((x) => x.reviewSteps ?? []));
  const seen = new Set<string>([`${at.skill}#${at.step}`]);
  return [...taughtSteps(input, day, level), ...reviewed].flatMap((x) => {
    const step = stepOf(input.curriculum, x.skill, x.step);
    const k = `${x.skill}#${step?.number}`;
    if (!step || seen.has(k) || !step.templates?.some((t) => !templateProblem(t, level))) return [];
    seen.add(k);
    return [{ skill: x.skill, step: step.number }];
  }).sort((a, b) => (stepRank(input.curriculum, b.skill, b.step) ?? 0) - (stepRank(input.curriculum, a.skill, a.step) ?? 0)).slice(0, all ? undefined : 4);
}

function taughtSteps(input: GenerateInput, day: number, level: number): { skill: string; step: number }[] {
  return input.plan.newSteps.filter((x) => x.day <= day).reverse().flatMap((x) => {
    const step = stepOf(input.curriculum, x.skill, x.step);
    return step?.templates?.some((t) => !templateProblem(t, level)) ? [{ skill: x.skill, step: step.number }] : [];
  });
}

const storyFallbacks = new WeakMap<Curriculum, Map<string, { skill: string; step: number }[]>>();

function storySteps(input: GenerateInput, slot: Slot, day: number, level: number): { skill: string; step: number }[] {
  const at = slot.part.step;
  if (!at || slot.place !== "word-problems") return [];
  const sums = (skill: string, n: number | null) => routingTemplates(stepOf(input.curriculum, skill, n)).some((t) => t.format === "story" && !isTwoStep(t) && sumTemplate(t, true) && !/\b1 (?:more|less|fewer)\b/.test(t.text) && !templateProblem(t, level));
  if (!sums(at.skill, at.step)) {
    let cached = storyFallbacks.get(input.curriculum);
    if (!cached) { cached = new Map(); storyFallbacks.set(input.curriculum, cached); }
    const key = `${at.skill}#${at.step}:${level}`;
    const saved = cached.get(key);
    if (saved?.length) return saved;
    const rank = stepRank(input.curriculum, at.skill, at.step) ?? 0;
    const prior = input.curriculum.levels.flatMap(l => input.curriculum.levelSkills(l.id) ?? [])
      .flatMap(s => (input.curriculum.skillSteps(s.id) ?? []).map(st => ({ skill: s.id, step: st.number })))
      .filter(x => (stepRank(input.curriculum, x.skill, x.step) ?? Infinity) < rank && sums(x.skill, x.step)
        && (level < 16 || (stepBounds(stepOf(input.curriculum, x.skill, x.step)!)?.max ?? 0) >= 100))
      .sort((a, b) => (stepRank(input.curriculum, b.skill, b.step) ?? 0) - (stepRank(input.curriculum, a.skill, a.step) ?? 0));
    cached.set(key, prior);
    if (prior.length) return prior;
  }
  const seen = new Set<string>([`${at.skill}#${at.step}`]);
  const own = sums(at.skill, at.step) ? [{ skill: at.skill, step: at.step }] : [];
  const reviewed = (input.plan.days.find((d) => d.day === day)?.pages ?? []).flatMap((p) => p.parts.flatMap((x) => x.reviewSteps ?? []));
  const usable = (x: { skill: string; step: number | null }) => {
    const step = stepOf(input.curriculum, x.skill, x.step);
    const k = `${x.skill}#${step?.number}`;
    if (!step || seen.has(k) || !sums(x.skill, step.number) || (stepRank(input.curriculum, x.skill, step.number) ?? Infinity) > (stepRank(input.curriculum, at.skill, at.step) ?? 0)) return [];
    seen.add(k);
    return [{ skill: x.skill, step: step.number }];
  };
  const book = [...input.plan.newSteps].filter((x) => x.day <= day).sort((a, b) => b.day - a.day).flatMap(usable);
  const more = reviewed.flatMap(usable).sort((a, b) => (stepRank(input.curriculum, b.skill, b.step) ?? 0) - (stepRank(input.curriculum, a.skill, a.step) ?? 0));
  return [...own, ...book, ...more];
}

function notAStory(input: GenerateInput, slot: Slot, c: ItemPlan, p: QuestionPackage, pageType?: string): boolean {
  const storyPlace = STEP_STORY_PLACES.has(slot.place ?? "warm-up") && slot.place !== "challenge" || slot.place === "solve-it-two-ways" && pageType === "word-problems";
  if (storyPlace && !printedForm(p).startsWith("context:") && stepHasStory(input, c)) return true;
  return pageType === "word-problems" && storyPlace && !operationStory(p, c.template?.source?.answer);
}

function cardFrameTaken(input: GenerateInput, work: PageWork[], slot: Slot, p: QuestionPackage): boolean {
  if (slot.place !== "challenge" && slot.place !== "show-what-you-know") return false;
  const f = cardFrame(p);
  if (!f) return false;
  const here = work.find((w) => w.slots.includes(slot));
  const uses = work.flatMap((w) => w.slots.flatMap((s) => {
    if (s === slot || (s.place !== "challenge" && s.place !== "show-what-you-know") || !s.contract) return [];
    const q = contractPackage(input, w, s.contract);
    return q && cardFrame(q) === f ? [{ day: w.day, challenge: s.place === "challenge", numbers: cardNumbers(q) }] : [];
  }));
  return !!cardFrameProblem(uses, { day: here?.day ?? null, challenge: slot.place === "challenge", numbers: cardNumbers(p) });
}

const workableExample = (pkg: QuestionPackage): boolean => !!pkg.operation || !!pkg.item?.checks.some((c) => c.kind === "count" || c.kind === "sequence" || c.kind === "order" || c.kind === "relation" || c.kind === "template" || c.kind === "template-choice");

function templateWords(input: GenerateInput, c: ItemPlan): string {
  const t = c.template!;
  return stepOf(input.curriculum, t.skill, t.step)?.templates?.[t.index]?.text ?? `${t.skill}#${t.step}.${t.index}`;
}

function losesStoryKind(input: GenerateInput, w: PageWork, slot: Slot, p: QuestionPackage): boolean {
  if (w.page.type !== "word-problems" || !["word-problems", "solve-it-two-ways"].includes(slot.place ?? "")) return false;
  const kinds = (s: Slot) => { const q = s.contract ? contractPackage(input, w, s.contract) : null; return q ? storyKind(q.text) : null; };
  const others = w.slots.filter((s) => s !== slot && ["word-problems", "solve-it-two-ways"].includes(s.place ?? "")).map(kinds).filter(Boolean);
  const was = kinds(slot), now = storyKind(p.text);
  return now !== was && !!was && !others.includes(was) && (now === null || others.includes(now));
}

function stepHasStory(input: GenerateInput, c: ItemPlan): boolean {
  if (!c.template) return false;
  return routingTemplates(stepOf(input.curriculum, c.template.skill, c.template.step)).some((t) => t.format === "story" && !isTwoStep(t) && !templateProblem(t, input.plan.level));
}

function templateTwice(w: PageWork, slot: Slot, c: ItemPlan, except?: Slot): boolean {
  const t = c.template;
  if (!t || slot.place === "warm-up" || slot.place === "challenge" && (t.challengeTemplates ?? 3) < 3) return false;
  return w.slots.filter((s) => s !== except && s !== slot && !NUMBER_PLACES.has(s.place ?? "") && s.contract?.template && s.contract.template.skill === t.skill && s.contract.template.step === t.step && s.contract.template.index === t.index).length >= (slot.place === "challenge" ? 1 : 2);
}

const BIG_STORY_LEVEL = 16;

function tooEasyStory(input: GenerateInput, slot: Slot, c: ItemPlan, p: QuestionPackage): boolean {
  if (input.plan.level < BIG_STORY_LEVEL || !c.template || !slot.place || !STEP_STORY_PLACES.has(slot.place)) return false;
  if (slot.part.step && c.template.skill === slot.part.step.skill && c.template.step === slot.part.step.step) return false;
  return largestNumber(p) < 100;
}

function slotSteps(input: GenerateInput, slot: Slot, day = 0): { steps?: string[]; bounds?: { min: number; max: number } } {
  if (slot.place === "warm-up" && day > 0) {
    const steps = warmUpAllowedSteps(input.curriculum, input.plan, day, slot.part.skills);
    return steps.length ? { steps } : {};
  }
  if (slot.part.step) {
    const stories = storySteps(input, slot, day, input.plan.level).map((x) => `${x.skill}#${x.step}`);
    const reviewing = slot.place !== "challenge" ? earlierSteps(input, slot, day, input.plan.level, true).map((x) => `${x.skill}#${x.step}`)
      : [];
    const steps = [...new Set([`${slot.part.step.skill}#${slot.part.step.step}`, ...stories, ...reviewing].map(key => { const [skill, n] = key.split("#"); return `${skill}#${skill === slot.part.step!.skill && Number(n) === slot.part.step!.step ? n : reviewMasteryStep(input.curriculum, input.plan.level, skill) ?? n}`; }))];
    const all = steps.flatMap((k) => { const [skill, n] = k.split("#"); const st = stepOf(input.curriculum, skill, Number(n)); const b = st ? stepBounds(st) : null; return b ? [b] : []; });
    return { steps, ...(all.length ? { bounds: { min: Math.min(...all.map((b) => b.min)), max: Math.max(...all.map((b) => b.max)) } } : {}) };
  }
  if (!slot.part.reviewSteps?.length) return {};
  const late = [...(input.plan.days.find((d) => d.day === day)?.pages ?? []).flatMap((p) => p.parts.flatMap((x) => x.reviewSteps ?? [])), ...taughtSteps(input, day, input.plan.level)];
  return { steps: [...new Set([...slot.part.reviewSteps, ...late].flatMap((x) => { const at = stepOf(input.curriculum, x.skill, reviewMasteryStep(input.curriculum, input.plan.level, x.skill) ?? x.step); return at ? [`${x.skill}#${at.number}`] : []; }))] };
}

const LONGER_PLACES: ReadonlySet<string> = new Set(["practice-row", "remember-these", "on-your-own", "finish-these", "now-you"]);

const itemSize = (c: ItemPlan) => Math.max(0, ...[c.item.text, c.template?.answer ?? ""].flatMap(x => x.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number));

function reachesChallenge(work: PageWork[], day: number, c: ItemPlan): boolean {
  const t = c.template;
  if (!t) return false;
  const sizes = work.filter(p => p.day === day).flatMap(p => p.slots.filter(s => s.place === "challenge" && s.contract?.template
    && s.contract.template.skill === t.skill && s.contract.template.step === t.step && s.contract.template.index === t.index).map(s => itemSize(s.contract!)));
  return sizes.length > 0 && itemSize(c) >= Math.min(...sizes);
}

function explainFirstStory(w: PageWork, work: PageWork[] = []): void {
  const explain = w.slots.find((s) => s.place === "how-do-you-know" && s.contract?.type === "template" && s.contract.source === "explain");
  if (!explain?.contract) return;
  const asked = w.slots.filter((s) => s.place !== "how-do-you-know");
  const first = asked.findIndex((s) => !!s.place && STEP_STORY_PLACES.has(s.place) && s.contract?.template && s.contract.template.kind !== "choice");
  if (first < 0) return;
  const taken = new Set(work.filter((p) => p !== w).flatMap((p) => p.slots.flatMap((s) => s.place === "how-do-you-know" && s.contract ? [s.contract.item.text] : [])));
  const n = first + 1;
  const ways = [`How did you work out question ${n}?`, `How can you check your answer to question ${n}?`, `Explain how you worked out question ${n}.`];
  const text = ways.find((x) => !taken.has(x)) ?? ways[w.number % ways.length];
  explain.contract = { ...explain.contract, item: { ...explain.contract.item, text }, numbers: (text.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number) };
}

const NUMBER_PLACES: ReadonlySet<string> = new Set(["spot-the-error", "solve-it-two-ways"]);

const FLUENCY_PLACES: ReadonlySet<SlotName> = new Set<SlotName>(["warm-up", "in-your-head"]);

const isStepItem = (p: QuestionPackage) => !!stepTemplateOf(p);
const levelRange = (p: QuestionPackage, input: GenerateInput) => (isStepItem(p) ? null : rangeProblem(p, input.curriculum, input.plan.level));

function contractFor(input: GenerateInput, w: PageWork, slot: Slot, attempt = 0, skillOverride?: string): ItemPlan | null {
  if (slot.existing) return null;
  if (!skillOverride && attempt === 0 && slot.contract !== undefined) return slot.contract;
  if (!skillOverride) {
    const template = templateContractFor(input, w, slot, attempt);
    if (template) return template;
    if (slot.place === "mixed-set" && input.itemPolicy === "approved-v1" && input.curriculum.contexts) return null;
    if (template === null && input.plan.level >= 10 && ["show-what-you-know", "level-test"].includes(slot.place ?? "")) return null;
    if (template === null && attempt > 0 && templateContractFor(input, w, slot, 0)) return null;
  }
  const challengeSkills = input.plan.days.find(d => d.day === w.day)?.pages.flatMap(p => p.parts.filter(p => p.unit === "A").flatMap(p => p.skills)) ?? [];
  const skill = skillOverride ?? (slot.place === "challenge" ? challengeSkills.find(s => /^1\.1-(?:count|read-write|number-line)/.test(s))
    : slot.aim && attempt === 0 && FLUENCY_PLACES.has(slot.place ?? "warm-up") ? slot.aim.skill
    : slot.part.skills[(((Number(slot.id.split(".")[1]) || 1) - 1) + attempt) % slot.part.skills.length]);
  if (!skill) return null;
  if (!approvedQuestionTypes(skill).length) return null;
  if (["mixed-set","spot-the-error","solve-it-two-ways"].includes(slot.place ?? "") && approvedQuestionTypes(skill).every(t=>["places","order","count","relation","likelihood"].includes(t))) {
    if(skillOverride) return null;
    for(const other of slot.part.skills.filter(s=>s!==skill)) {
      const alternative=contractFor(input,w,slot,attempt,other);
      if(alternative) return alternative;
    }
    return null;
  }
  const max = skillRange(input.curriculum, input.plan.level, skill).max;
  const sday = difficultyDay(input.plan, w.day);
  const schedule = { ...dayDifficulty(input.plan.level, sday), helpLevel: daySchedule(input.plan, w.day).helpLevel };
  const cap = Math.min(schedule.numberRange.max, Math.max(5, Math.ceil(max * schedule.rangeFraction)));
  const pictures = schedule.helpLevel === "pictures" || schedule.helpLevel === "new-ideas-only" && ["worked-example", "now-you", "try-first"].includes(slot.place ?? "");
  const format = slot.place === "spot-the-error" ? "spot-the-error" : slot.place === "solve-it-two-ways" ? "two-ways" : slot.place === "mixed-set" ? "tick-and-number" : "write-number";
  const room = slot.place ? roomOf(input, slot.place, w.day) : null;
  const own = slot.part.step && slot.part.step.skill === skill ? stepOf(input.curriculum, skill, slot.part.step.step) : null;
  const bounds = own ? stepBounds(own) : null;
  const top = Math.min(max, cap, bounds?.max ?? Infinity);
  const low = Math.max(slot.place === "challenge" ? cap : sday >= 8 ? Math.floor(cap * 0.7) : 1, bounds?.min ?? 1);
  const planned = planItem({ skill, slot: slot.id, level: input.plan.level, day: sday, ordinal: w.number * 31 + (Number(slot.id.split(".")[1]) || 1),
    range: { min: Math.min(low, top), max: top, pictures, help: schedule.helpLevel === "pictures" ? "full" : schedule.helpLevel === "new-ideas-only" ? "partial" : "none" },
    story: !!slot.place && (STORY_CHECK_PLACES.has(slot.place) || attempt >= 300 && ["remember-these", "unit-b-practice", "on-your-own", "now-you"].includes(slot.place)), explain: slot.place === "how-do-you-know", challenge: slot.place === "challenge", format, attempt, compact: ["practice-row", "warm-up", "finish-these", "on-your-own"].includes(slot.place ?? "") || shortStories(input.plan, w.day) && !!slot.place && STORY_CHECK_PLACES.has(slot.place),
    ...(room && (STORY_CHECK_PLACES.has(slot.place!) || slot.place === "challenge") ? { textBudget: { ...room, perLine: Math.floor(room.perLine * .9) } } : {}) });
  if (!planned && !skillOverride && slot.place !== "challenge") for (const other of slot.part.skills.filter(s => s !== skill)) {
    const candidate = contractFor(input, w, slot, attempt, other);
    if (candidate) return candidate;
  }
  if (!planned) return null;
  if (input.itemPolicy === "approved-v1" && !["warm-up", "in-your-head"].includes(slot.place ?? "")
    && reviewMasteryStep(input.curriculum, input.plan.level, planned.item.skill) !== null) return null;
  return slot.interest ? withInterestNoun(input, w, slot, planned, attempt) : planned;
}

function withInterestNoun(input: GenerateInput, w: PageWork, slot: Slot, c: ItemPlan, attempt: number): ItemPlan {
  const old = c.item.thing;
  const things = interestWords(input.plan).things;
  if (c.source !== "story" || c.template || !old || !things.length || c.numbers.some((n) => n >= 1000)) return c;
  const thing = things[(hashOf(`${w.number}:${slot.id}`) + attempt) % things.length];
  const escaped = old.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const text = c.item.text.replace(new RegExp(`\\b${escaped}\\b`, "g"), thing);
  const singular = old.replace(/(?:es|s)$/, "");
  if (text === c.item.text || singular && new RegExp(`\\b${singular.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text)) return c;
  return { ...c, item: { ...c.item, text, thing } };
}

function capacityInterest(input: GenerateInput, work: PageWork[], except?: Slot): boolean {
  if (!interestWords(input.plan).things.length) return false;
  const eligible = work.flatMap(w => w.slots.flatMap(s => s !== except && s.contract && interestEligible(input.curriculum, s.contract) ? [s.contract] : []));
  return eligible.filter(c => printsInterest(input.plan, c.item.text)).length < INTEREST_SHARE.target * (eligible.length + 1);
}
const NEW_IDEA_PICTURES: ReadonlySet<string> = new Set(["worked-example", "now-you", "try-first"]);
function dayProblem(input: GenerateInput, p: QuestionPackage, day: number, place: string): string | null {
  const sday = difficultyDay(input.plan, day);
  const help = daySchedule(input.plan, day).helpLevel;
  if (!input.plan.personal?.hasAssessment || sday === day && help === dayDifficulty(input.plan.level, day).helpLevel) return scheduledItemProblem(p, input.curriculum, day, place);
  const pictures = help === "pictures" || help === "new-ideas-only" && NEW_IDEA_PICTURES.has(place);
  if (!p.item?.figure || !pictures) return scheduledItemProblem(p, input.curriculum, sday, place);
  return scheduledItemProblem({ ...p, item: { ...p.item, figure: null } }, input.curriculum, sday, place);
}

function samPrefer(input: GenerateInput, slot: Slot): import("@/lib/workbook-book").SamMistake[] {
  return slot.personalSpot ? childSamMistakes(input.plan) : [];
}

function personalMistakes<T extends { name: string }>(input: GenerateInput, mistakes: T[]): T[] {
  const own = childSamMistakes(input.plan);
  const rank = (m: T) => { const i = own.indexOf(m.name as never); return i < 0 ? own.length : i; };
  return own.length ? [...mistakes].sort((a, b) => rank(a) - rank(b)) : mistakes;
}

export function personalBookIssues(input: Pick<GenerateInput, "curriculum" | "plan">, pages: readonly GeneratedPage[]): BookQuality["issues"] {
  return [...warmUpShareProblems(input.curriculum, input.plan, pages), ...interestShareProblems(input.curriculum, input.plan, pages)]
    .map((x) => ({ page: x.page, kind: "variety" as const, reason: x.reason }));
}

export function withPersonalIssues(input: Pick<GenerateInput, "curriculum" | "plan">, pages: readonly GeneratedPage[], quality: BookQuality): BookQuality {
  const personal = personalBookIssues(input, pages);
  return personal.length ? { ...quality, ready: false, issues: [...quality.issues, ...personal] } : quality;
}

const wordsIn = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;
const unapprovedBuild = (): BuiltQuestion => ({ package: null, stepIds: [], check: { status: "failed", reason: "this skill has no approved question type; add and review its item builder" } });

export type { QuestionCheck } from "@/lib/workbook-generator-items";

export type FitResult = { ok: true } | { ok: false; problems: FitProblem[] };

const roomFit = (fit: FitResult): FitResult => {
  if (fit.ok) return fit;
  const problems = fit.problems.filter((p) => p.kind !== "layout");
  return problems.length ? { ok: false, problems } : { ok: true };
};
const lacksOnlyFullness = (fit: FitResult) => { const room = roomFit(fit); return !room.ok && room.problems.every((p) => p.kind === "fullness"); };

export interface FitBook {
  id: string;
  childId: string;
  number: number;
  levels: number[];
  profileBuild: string | null;
}

export interface FitCheck {
  fits(page: DraftPage, book: FitBook): Promise<FitResult>;
  trials?(): FitTrials;
}

export interface FitTrials {
  fits(page: DraftPage, book: FitBook): Promise<FitResult>;
  fitsInked(page: DraftPage, book: FitBook): Promise<FitResult>;
  close(): Promise<void>;
}

export type DraftSave = { status: "saved"; draftId: string } | { status: "refused"; reason: string };

export interface WorkbookDraftStore {
  save(draft: GeneratedWorkbook): Promise<DraftSave>;
  draft(id: string): Promise<GeneratedWorkbook | null>;
}

export function draftProblem(d: GeneratedWorkbook): string | null {
  if (!isUuid(d.id)) return "the draft id is not a UUID";
  if (!isUuid(d.childId)) return "the child id is not a UUID";
  if (!Number.isInteger(d.number) || d.number < 1 || d.number > 1000) return "the workbook number is not from 1 to 1000";
  if (d.levels.length === 0 || !d.levels.every((l) => Number.isInteger(l) && l >= 1 && l <= 30)) return "the levels are not U1 to U30";
  if (d.pages.length === 0 || d.pages.length % 4 !== 0) return "the page count is not a multiple of 4";
  const tokens = new Set<string>();
  const ids = new Set<string>();
  for (const [i, p] of d.pages.entries()) {
    if (p.number !== i + 1) return `page ${i + 1} is numbered ${p.number}`;
    if (!isQrToken(p.qrToken) || tokens.has(p.qrToken)) return `page ${p.number}: the QR token is not valid or is used twice`;
    tokens.add(p.qrToken);
    for (const [j, q] of p.questions.entries()) {
      const at = `page ${p.number}, question ${j + 1}`;
      if (q.number !== j + 1) return `${at} is numbered ${q.number}`;
      if (q.check.status !== "failed" && !q.package) return `${at} has no package but is not marked failed`;
      if (q.check.status !== "checked" && !q.check.reason) return `${at} is ${q.check.status} with no reason`;
      if (q.package) {
        const ref = q.package.ref;
        if (ref.source !== "workbook" || ref.workbookId !== d.id || ref.page !== p.number || ref.question !== q.number) return `${at}: the package names another place`;
        if (ids.has(q.package.id)) return `${at}: the question id is used twice`;
        ids.add(q.package.id);
      }
    }
  }
  return null;
}

export interface GenerateInput {
  workbookId: string;
  childId: string;
  number: number;
  profileBuild: string | null;
  plan: WorkbookPlan;
  schoolGrade?: number;
  curriculum: Curriculum;
  book?: { child: string };
  itemPolicy?: "approved-v1";
}

export interface PageStore {
  load(): Promise<GeneratedPage[]>;
  save(page: GeneratedPage): Promise<void>;
}

export interface AttemptLedger {
  readonly max: number;
  load(): Promise<Map<string, number>>;
  use(page: number, slots: string[]): Promise<{ refused: string[] }>;
}

export interface CallStore {
  load(pages: number[]): Promise<{ page: number; seq: number; call: StoredCall }[]>;
  save(page: number, seq: number, call: StoredCall): Promise<void>;
  solves(pages: number[]): Promise<Map<string, SolveVerdict>>;
  saveSolve(key: string, log: SolveLog): Promise<void>;
}

export const solveKey = (page: number, seq: number, id: string) => `${page}:${seq}:${id}`;

export class ResumeMismatch extends Error {}

export class WriterPersistenceError extends Error {}

export interface GenerateDeps {
  editCall?: EditCall;
  ai: AiClient;
  fit: FitCheck;
  store: WorkbookDraftStore;
  qrToken(): string;
  timeLimitMs?: number;
  progress?(done: number, total: number): void;
  concurrency?: number;
  solver: Solver;
  solveTimeLimitMs?: number;
  onSolve?(log: SolveLog): void;
  questionGates?: QuestionGateRun;
  now?(): number;
  pages?: PageStore;
  attempts?: AttemptLedger;
  calls?: CallStore;
  stop?(): boolean;
  sample?: { coverToken: string; pages: readonly number[] };
}

export type GenerateResult =
  | { status: "stored"; draft: GeneratedWorkbook }
  | { status: "paused"; done: number; total: number }
  | { status: "refused"; reason: string };

const TIME_LIMIT_MS = 180_000;
const SOLVE_TIME_LIMIT_MS = 60_000;

interface Slot {
  id: string;
  part: PlannedPart;
  place: SlotName | null;
  layoutSlot: number;
  contract?: ItemPlan | null;
  existing?: boolean;
  refits?: number;
  swaps?: number;
  refillOwnStep?: boolean;
  interest?: boolean;
  fact?: WarmUpFact;
  personalSpot?: boolean;
  aim?: { skill: string; kind: QuestionKind; orElse: QuestionKind[] };
  planned?: {
    use: number[] | null; spare: number[] | null; name: string | null; say?: string | null; spareSay?: string | null;
    thing?: string; names?: string[]; things?: string[];
    does?: PlannedDoes | null; spareDoes?: PlannedDoes | null;
  };
}

interface PlannedDoes {
  operation: { kind: "add" | "subtract" | "missing-addend"; operands: [number, number] };
  figure: "ten-frame" | "dots" | null;
  figureShows: "part" | "total" | null;
}

export const QUESTION_KINDS = ["story", "picture", "fact", "missing-part", "sequence", "order", "relation", "pattern", "draw"] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];

const KIND_WORDS: Record<QuestionKind, string> = {
  story: "a short story with a person and things, asking for a number (write-number with an operation)",
  picture: "the child reads a picture (figure dots or ten-frame): a count, or a sum the picture shows",
  fact: "a bare fact with no story: '6 + 3 = ?', 'What is 1 more than 6?'",
  "missing-part": "a missing part (missing-addend): '4 and what make 9?', 'How far is 7 from 10?'",
  sequence: "the sequence format: missing numbers in a count",
  order: "the order format: 2 to 4 numbers to put in order",
  relation: "the relation format: the child circles one of two choices code writes (less than 5 or not; close to 0 or 10; equal or not; which has more)",
  pattern: "the pattern format",
  draw: "the draw format: the child draws, a parent checks",
};

export function kindsOf(text: string): QuestionKind[] {
  const t = text.toLowerCase();
  if (/less than \d|benchmark|close to/.test(t)) return ["relation", "picture", "missing-part", "relation", "story"];
  if (/\bequal\b|balance/.test(t)) return ["relation", "missing-part", "story", "relation", "picture"];
  if (/compare|which has more|greater|which group has more/.test(t)) return ["relation", "picture", "order", "story"];
  if (/\border\b/.test(t)) return ["order", "sequence", "relation"];
  if (/1 more|2 more|more and \d|less than a quantity/.test(t)) return ["fact", "story", "picture", "sequence"];
  if (/before or just after|sequence|count forward|count on|count back|skip-count|count to/.test(t)) return ["sequence", "fact", "picture"];
  if (/make 5|make 10|part|decompose|ways to make|partners/.test(t)) return ["missing-part", "picture", "story", "fact"];
  if (/pattern/.test(t)) return ["pattern", "draw"];
  if (/how many|count|subitize|frame|numeral|graph/.test(t)) return ["picture", "story", "draw", "fact"];
  if (/add|take|subtract|change|purchase|total|sum|double|fact/.test(t)) return ["story", "picture", "fact", "missing-part"];
  return ["draw", "story"];
}

const FIXED_KIND_PLACES: ReadonlySet<SlotName> = new Set<SlotName>([
  "warm-up", "spot-the-error", "solve-it-two-ways", "mixed-set", "how-do-you-know", "fix-it", "challenge", "math-in-the-world", "in-your-head", "try-first",
]);

const slotsOf = (page: PlannedPage): Slot[] =>
  page.parts.flatMap((part, i) => Array.from({ length: part.items }, (_, j) => ({ id: `${i + 1}.${j + 1}`, part, place: null, layoutSlot: -1 })));

function layoutSlots(page: PlannedPage, layout: DayLayout): Slot[] {
  const seen = new Map<number, number>();
  return layout.slots.flatMap((x, k) => Array.from({ length: x.items }, () => {
    const n = (seen.get(x.part) ?? 0) + 1;
    seen.set(x.part, n);
    return { id: `${x.part + 1}.${n}`, part: page.parts[x.part], place: x.slot, layoutSlot: k };
  }));
}

const PARENT_SEQUENCE_MOST = 5;
const NUMBERED_KINDS: ReadonlySet<QuestionKind> = new Set<QuestionKind>(["story", "picture", "fact", "missing-part", "relation"]);
const PLANNED_MAX = 20;

const hashOf = (key: string) => {
  let h = 2166136261;
  for (const c of key) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return h;
};

function numberChoices(skill: string, text: string, kind: QuestionKind | "spot", r: NumberRange): number[][] | null {
  if (r.max > PLANNED_MAX || r.max < 2 || r.fractions || r.decimals || r.negatives) return null;
  const t = text.toLowerCase();
  const pairs: number[][] = [];
  if (kind === "relation") {
    const benchmark = /less than \d|benchmark|close to/.test(t);
    for (let a = 0; a <= r.max; a++) for (let b = 1; b <= r.max; b++) if (a !== b && !(benchmark && (a === 5 || 2 * a === r.max))) pairs.push([a, b]);
  } else {
    const step = /two-more-less|2 more/.test(`${skill} ${t}`) ? 2 : isOneMoreLessSkill(skill) || /1 more/.test(t) ? 1 : null;
    if (step && kind !== "missing-part") for (let a = 1; a + step <= r.max; a++) pairs.push([a, step]);
    else for (let a = 1; a < r.max; a++) for (let b = 1; a + b <= r.max; b++) pairs.push([a, b]);
  }
  return pairs.length ? pairs.sort((x, y) => hashOf(`${skill}:${x}`) - hashOf(`${skill}:${y}`)) : null;
}

const group = (kind: QuestionKind | "spot") => (kind === "spot" ? "fact" : kind);

const SEQUENCE_FRAMES = [
  "Fill in the missing numbers.", "What numbers are missing?", "Count up. Fill in the boxes.", "Write the numbers that go in the gaps.",
  "Count on. Which numbers are missing?", "Find the missing numbers in the count.", "Count on. Write the numbers you skip.",
];

function planBook(input: GenerateInput, work: PageWork[]) {
  const { curriculum, plan } = input;
  const child = input.book?.child.toLowerCase();
  const people = PEOPLE.filter((n) => n.toLowerCase() !== child);
  const turns = new Map<string, number>();
  const used = new Map<string, number>();
  const frameUse = new Map<string, number>();
  const said = new Set<string>();
  const bookActs = new Map<Action, number>();
  const shapeUse = new Map<string, number>();
  const spotPairs = new Set<string>();
  const things = [...storyThings(plan)];
  let person = 0;
  let thing = 0;
  for (const w of work) {
    const inPart = new Map<PlannedPart, number>();
    const pageKinds = new Set<string>();
    const pagePairs = new Set<string>();
    const pageFrames = new Set<string>();
    const slotActs = new Map<number, Map<Action, number>>();
    const pageShapes = new Set<string>();
    const pageNumbers = new Map<number, number>();
    let pageStyled = false;
    const pageFacts = new Set<string>();
    for (const slot of w.slots) {
      const k = inPart.get(slot.part) ?? 0;
      inPart.set(slot.part, k + 1);
      if (!slot.place || slot.part.skills.length === 0) continue;
      let numbered: { skill: string; kind: QuestionKind | "spot" } | null = null;
      const fact = FLUENCY_PLACES.has(slot.place) ? warmUpSkill(curriculum, plan, w.day, slot.part.skills, k, slot.place) : null;
      if (fact) slot.aim = { skill: fact, kind: "fact", orElse: [] };
      const chosen = fact && slot.place === "warm-up" ? warmUpFact(curriculum, plan, fact, hashOf(`${w.day}:${w.page.number}:${slot.id}`) % 997, pageFacts, w.day) : null;
      if (chosen) { slot.fact = chosen; pageFacts.add(chosen.text); }
      if (slot.place === "spot-the-error") {
        const skill = [...slot.part.skills].sort((a, b) => skillRange(curriculum, plan.level, b).max - skillRange(curriculum, plan.level, a).max)[0];
        numbered = { skill, kind: "spot" };
      } else if (!FIXED_KIND_PLACES.has(slot.place)) {
        const skill = slot.part.skills[k % slot.part.skills.length];
        const storyPlace = slot.place === "picture-stories" || slot.place === "word-problems";
        const storyKind = (x: string) => x === "story" || x === "picture" || x === "missing-part";
        let kinds = kindsOf(curriculum.skill(skill)?.text ?? skill).filter((x) => storyPlace ? storyKind(x) : true);
        const laterStory = !storyPlace && w.slots.slice(w.slots.indexOf(slot) + 1).some((x) => (x.place === "picture-stories" || x.place === "word-problems") && x.part.skills.includes(skill));
        if (laterStory && kinds.some((x) => !storyKind(x))) kinds = kinds.filter((x) => !storyKind(x));
        if (kinds.length > 0) {
          const n = turns.get(skill) ?? 0;
          const step = kinds.findIndex((_, j) => !pageKinds.has(`${skill}|${kinds[(n + j) % kinds.length]}`));
          const styled = pageStyled ? null : styleKinds(plan, kinds, true)[0];
          const kind = styled && styled !== kinds[0] && !pageKinds.has(`${skill}|${styled}`) ? styled : kinds[(n + Math.max(0, step)) % kinds.length];
          if (styled && kind === styled && styled !== kinds[0]) pageStyled = true;
          turns.set(skill, n + Math.max(0, step) + 1);
          pageKinds.add(`${skill}|${kind}`);
          slot.aim = { skill, kind, orElse: [...new Set(kinds)].filter((x) => x !== kind) };
          if (NUMBERED_KINDS.has(kind)) numbered = { skill, kind };
        }
      }
      let pair: number[] | null = null;
      let spare: number[] | null = null;
      if (numbered) {
        const choices = numberChoices(numbered.skill, curriculum.skill(numbered.skill)?.text ?? numbered.skill, numbered.kind, skillRange(curriculum, plan.level, numbered.skill));
        const bond = (p: number[]) => [...p].sort((a, b) => a - b).join(",");
        const seen = (p: number[]) => [p[0], p[1], p[0] + p[1]].reduce((n, x) => n + (pageNumbers.get(x) ?? 0) ** 2, 0);
        const ranked = (choices ?? []).filter((p) => !pagePairs.has(bond(p)))
          .map((p, j) => ({ p, j, n: used.get(`${group(numbered.kind)}|${p}`) ?? 0, s: seen(p) }))
          .sort((a, b) => a.s - b.s || a.n - b.n || a.j - b.j);
        if (numbered.kind === "spot" && ranked.some((x) => !spotPairs.has(`${x.p}`))) ranked.splice(0, ranked.length, ...ranked.filter((x) => !spotPairs.has(`${x.p}`)));
        if (numbered.kind === "spot" && ranked.some((x) => x.n === 0)) ranked.splice(0, ranked.length, ...ranked.filter((x) => x.n === 0));
        pair = ranked[0]?.p ?? null;
        if (pair && numbered.kind === "spot") spotPairs.add(`${pair}`);
        spare = ranked.find((x) => pair && bond(x.p) !== bond(pair))?.p ?? null;
        if (pair) {
          used.set(`${group(numbered.kind)}|${pair}`, (used.get(`${group(numbered.kind)}|${pair}`) ?? 0) + 1);
          pagePairs.add(bond(pair));
          if (spare) pagePairs.add(bond(spare));
        }
      }
      const name = slot.place === "spot-the-error" ? null : people[person++ % people.length];
      const thingHere = name ? things[thing++ % things.length] : null;
      const practice = PRACTICE_PLACES.has(slot.place);
      const withinShapes = (text: string) => practice || !shapeOf(text) || (shapeUse.get(shapeOf(text)) ?? 0) < SHAPE_MOST;
      const countShape = (text: string) => { if (!practice && shapeOf(text)) shapeUse.set(shapeOf(text), (shapeUse.get(shapeOf(text)) ?? 0) + 1); };
      let say: string | null = null;
      let spareSay: string | null = null;
      let does: PlannedDoes | null = null;
      let spareDoes: PlannedDoes | null = null;
      if (numbered && numbered.kind !== "spot" && numbered.kind !== "relation" && name) {
        const range = skillRange(curriculum, plan.level, numbered.skill);
        const room = roomOf(input, slot.place, w.day)?.characters ?? Infinity;
        const text = curriculum.skill(numbered.skill)?.text ?? numbered.skill;
        const step = /two-more-less|2 more/.test(`${numbered.skill} ${text}`) || isOneMoreLessSkill(numbered.skill) || /1 more/.test(text.toLowerCase());
        const acts = slotActs.get(slot.layoutSlot) ?? new Map<Action, number>();
        slotActs.set(slot.layoutSlot, acts);
        const bond = (p: number[]) => [...p].sort((x, y) => x - y).join(",");
        const cap = Math.max(1, Math.ceil(w.slots.filter((x) => x.layoutSlot === slot.layoutSlot).length / 3));
        const own = numbered.kind as QuestionKind;
        const storyPlace = slot.place === "picture-stories" || slot.place === "word-problems";
        const shortDay = shortStories(plan, w.day);
        const kindsHere = [own, ...(storyPlace ? (slot.aim?.orElse ?? []).filter((k) => k === "story" || k === "picture" || k === "missing-part") : [])];
        const pick = (pairNow: number[] | null, thingNow: string, not: number[] | null = null, limit = true) => {
          if (!pairNow) return null;
          const frames = kindsHere.flatMap((k, o) => framesFor(k, step, range.subtraction).map((f) => ({ f, k, o })))
            .filter((x) => !storyPlace || x.f.f.includes("{name}"));
          const fills = frames.map((x, j) => ({ ...x, j, n: frameUse.get(x.f.f) ?? 0, a: acts.get(x.f.act) ?? 0 }))
            .filter((x) => !pageFrames.has(x.f.f))
            .sort((a, b) => Number(a.a >= cap) - Number(b.a >= cap) || a.o - b.o || a.a - b.a || (bookActs.get(a.f.act) ?? 0) - (bookActs.get(b.f.act) ?? 0)
              || a.n - b.n || hashOf(`${slot.id}:${w.number}:${a.j}`) - hashOf(`${slot.id}:${w.number}:${b.j}`))
            .flatMap((x) => {
              const numbers = framePair(x.f, pairNow);
              if (!numbers || numbers[0] + numbers[1] > range.max) return [];
              if (bond(numbers) !== bond(pairNow) && (pagePairs.has(bond(numbers)) || (not && bond(numbers) === bond(not)))) return [];
              return [{ frame: x.f, kind: x.k, numbers, said: fillFrame(x.f.f, { a: numbers[0], b: numbers[1], t: numbers[0] + numbers[1] }, name, thingNow) }];
            })
            .filter((x) => x.said.length <= room && !said.has(x.said) && !pageShapes.has(shapeOf(x.said)) && (!limit || withinShapes(x.said)))
            .filter((x, _, all) => !shortDay || all.every((y) => wordsIn(y.said) > SHORT_STORY_WORDS) || wordsIn(x.said) <= SHORT_STORY_WORDS);
          if (!limit) return fills.sort((a, b) => (shapeUse.get(shapeOf(a.said)) ?? 0) - (shapeUse.get(shapeOf(b.said)) ?? 0))[0] ?? null;
          return fills[0] ?? null;
        };
        const chosen = pick(pair, thingHere!) ?? pick(pair, thingHere!, null, false);
        if (chosen) {
          say = chosen.said;
          if (slot.aim && chosen.kind !== slot.aim.kind) slot.aim = { ...slot.aim, kind: chosen.kind, orElse: [slot.aim.kind, ...slot.aim.orElse.filter((k) => k !== chosen.kind)] };
          does = frameDoes(chosen.frame, chosen.numbers);
          frameUse.set(chosen.frame.f, (frameUse.get(chosen.frame.f) ?? 0) + 1);
          acts.set(chosen.frame.act, (acts.get(chosen.frame.act) ?? 0) + 1);
          bookActs.set(chosen.frame.act, (bookActs.get(chosen.frame.act) ?? 0) + 1);
          pageFrames.add(chosen.frame.f);
          pageShapes.add(shapeOf(chosen.said));
          countShape(chosen.said);
          said.add(chosen.said);
          if (pair && chosen.numbers.join() !== pair.join()) {
            pair = chosen.numbers;
            pagePairs.add(bond(pair));
          }
        }
        const other = pick(spare, things[(thing + 7) % things.length], pair) ?? pick(spare, things[(thing + 7) % things.length], pair, false);
        if (other) {
          spare = other.numbers;
          spareSay = other.said;
          spareDoes = frameDoes(other.frame, other.numbers);
          said.add(other.said);
        }
      }
      if (slot.aim?.kind === "sequence") {
        const room = roomOf(input, slot.place, w.day)?.characters ?? Infinity;
        const frame = SEQUENCE_FRAMES.map((f, j) => ({ f, j, n: frameUse.get(f) ?? 0 })).filter((x) => !pageFrames.has(x.f) && x.f.length <= room && withinShapes(x.f)).sort((a, b) => a.n - b.n || a.j - b.j)[0]?.f;
        if (frame) {
          say = frame;
          frameUse.set(frame, (frameUse.get(frame) ?? 0) + 1);
          pageFrames.add(frame);
          countShape(frame);
        }
      }
      if (pair && numbered?.kind !== "spot") for (const x of [pair[0], pair[1], pair[0] + pair[1]]) pageNumbers.set(x, (pageNumbers.get(x) ?? 0) + 1);
      const offered = <T,>(xs: T[], at: number) => [0, 1, 2].map((k) => xs[(at + k * 5) % xs.length]);
      slot.planned = {
        use: pair, spare, name, say, spareSay, does, spareDoes,
        ...(name && thingHere ? { thing: thingHere, names: offered(people, people.indexOf(name)), things: offered(things, things.indexOf(thingHere)) } : {}),
      };
    }
  }
}

function withoutSam(p: QuestionPackage, planned: string | null): QuestionPackage {
  const json = JSON.stringify(p);
  if (!/\bSam\b/.test(json)) return p;
  const text = `${p.text} ${p.easierExample?.text ?? ""}`;
  const free = (names: string[]) => names.find((n) => !new RegExp(`\\b${n}\\b`).test(json));
  const he = /\b(he|him|his)\b/i.test(text);
  const she = /\b(she|her|hers)\b/i.test(text);
  const fits = (n: string | null) => n && !new RegExp(`\\b${n}\\b`).test(json) && (he ? BOYS.includes(n) : she ? GIRLS.includes(n) : true);
  const name = fits(planned) ? planned! : (he ? free(BOYS) : she ? free(GIRLS) : free(PEOPLE)) ?? "Ben";
  return JSON.parse(json.replace(/\bSam\b/g, name)) as QuestionPackage;
}

function shortSequence(raw: unknown, level: number): unknown {
  if (level > 3 || typeof raw !== "object" || raw === null) return raw;
  const r = raw as { text?: unknown; sequence?: { start?: { type?: string; value?: number }; step?: { type?: string; value?: number }; terms?: unknown; blanks?: unknown } | null };
  const s = r.sequence;
  if (!s || typeof r.text !== "string" || /\d/.test(r.text) || typeof s.terms !== "number" || s.terms <= PARENT_SEQUENCE_MOST || !Array.isArray(s.blanks)) return raw;
  if (s.start?.type !== "number" || s.step?.type !== "number" || typeof s.start.value !== "number" || typeof s.step.value !== "number") return raw;
  const blanks = s.blanks.filter((b): b is number => Number.isInteger(b));
  let best: { at: number; n: number } | null = null;
  for (let at = 0; at + PARENT_SEQUENCE_MOST <= s.terms; at++) {
    const n = blanks.filter((b) => b >= at && b < at + PARENT_SEQUENCE_MOST).length;
    if (n >= 1 && n < PARENT_SEQUENCE_MOST && (!best || n > best.n)) best = { at, n };
  }
  if (!best) return raw;
  const { at } = best;
  return {
    ...r,
    sequence: {
      ...s, start: { ...s.start, value: s.start.value + at * s.step.value }, terms: PARENT_SEQUENCE_MOST,
      blanks: blanks.filter((b) => b >= at && b < at + PARENT_SEQUENCE_MOST).map((b) => b - at),
    },
  };
}

const SYSTEM = [
  "You write the questions of one page of a printed math workbook for a child in British Columbia, Canada.",
  "Fill every slot listed, one item per slot, with the slot's id. Use only the skills the slot names.",
  "A slot may name its place on the page (now-you, word-problems, mixed-set, ...) and the formats that place takes: use one of those formats.",
  "A slot may give its numbers: for each skill, the range of that skill's own level. Every number of an item on that skill is at most its max: the numbers in its text, the operation's numbers, the answer, every wrong answer, the easier example's numbers and answer, and every number in its sequence, places, comparison, choices and picture. None is negative unless its negatives is true, none is a fraction (1/2) unless its fractions is true, none is a decimal unless its decimals is true, and none is a percent unless its percents is true; no subtraction sign (-) unless its subtraction is true, no × (nor x as a times sign, nor '3 groups of 2', 'lots of' or 'rows of' unless the skill is about groups or skip-counting) unless its multiplication is true, no ÷ unless its division is true, and no < or > unless its comparison is true; a:b is a clock time (3:30) only when its time is true, and anywhere else a ratio, so off a time skill write a time as 3 o'clock; coin values and amounts with cents only when its money is true. So a review of an earlier skill uses that skill's small numbers.",
  "Write every number in digits. Never write numbers as words: 12, not twelve; -3, not minus three; 0.5, not zero point five; 1/2, not half; 50%, not fifty percent; 3:30, not half past three. The only number words allowed are order words (first, second, third), 'which one', 'each one', 'this one', 'that one', 'the one', place names (the tens digit, the ones place, 3 tens), ten-frame and five-frame, 'one more' and 'one less' on a skill about them, and the quarter coin on a money skill.",
  "The question text and the easier example's text use only plain ASCII letters and digits, spaces, the punctuation . , ? ! ' \" - : ( ) $ ¢ % / and the signs + = × ÷ < >. Write minus as -, never as a special character; never use ½, ⅓, superscripts or other special characters, and only plain ASCII names. Each number takes one of these forms, with no space inside: 345, 12,500, 0.5, 1/2, 50%, 3:30 (a clock time, on a time skill), 3:4 (a ratio), $4.75, 25¢, and -3 for a negative number.",
  "On the spot-the-error place, the question text is the sum only, such as '5 + 2 = ?' (Sam's work is printed above it). Pick one mistake from the slot's mistakes: write a sum it can happen on (its 'when'), give Sam's wrong answer as exactly what that mistake makes, put the mistake's name as that wrong answer's cause, and set its step as the mistake's 'step' says. Code writes Sam's steps.",
  "You write content only: the question text, the operation's numbers, expected wrong answers with their causes, an easier example of the same operation, and an item format from the list. The page's layout, fonts, sizes and positions are fixed by the template; never describe them.",
  "Never write the answer or the worked steps: code computes them from the operation. Give the operation as data: its kind and operands (numbers, fractions, amounts with units, clock times), or for evaluate and solve the expression.",
  "Each wrong answer is a mistake a child makes, with a short cause id (a misconception id such as O3 when the input names one, else a short word such as 'operation'), a plain description, and the worked step where it happens: a column's place ('ones', 'tens', 'hundreds') or null when it is not one step.",
  "The easier example is the same operation kind with smaller numbers or fewer steps, and a different answer (never the question's answer, never the question with its numbers swapped). With as many digits, sort both sets of numbers from least to greatest: each number of the easier example is no larger than the question's at its place, and one is smaller. For 4 + 3: 2 + 3 or 1 + 2, never 5 + 1 or 4 + 3. For 2 + 1 it is 1 + 1.",
  "Formats with an operation: write-number (one answer box); show-work (answer box and work box: stories, challenges); two-ways (Solve it two ways: Method 1 and Method 2); tick-and-number (Mixed set: tick the operation, write the answer; +, −, × or ÷ only); spot-the-error (Sam's wrong work shows one of your wrong answers: give its index in shownWrong); number-line (hop on a number line, then write where you land: + or − of whole numbers).",
  "Formats with no operation (set operation, easier and wrongAnswers to null and empty; code computes every answer): places (one number in numbers; places lists the places to ask, or null for all: 'How many tens and ones?'); order (2 to 6 numbers in numbers, direction up or down); compare (two numbers in numbers: tick or circle <, > or =); sequence (sequence: the first number, the step, how many terms and which terms from 0 are blanks: missing numbers, skip-counting); count (the picture's counts in numbers, with a figure: 'How many dots?'); pattern (pattern: the core that repeats, how many shapes are shown, and which one from 0 is the blank: 'What comes next?').",
  "Formats a parent checks: written-reason (How do you know?); draw (Draw 6 dots; make a set). No operation, no figure.",
  "Pictures: figure names a picture kind (dots, ten-frame, number-line, base-ten, array) or null. Code draws it from the operation (dots for 3 + 4 are 3 and 4 dots; an array for 3 × 4) or from numbers (count: dots take each group, a ten-frame each part, base-ten the hundreds, tens and ones, an array the rows and columns); you never draw, size or place it. Picture stories below U10 should have dots or a ten-frame with small whole numbers.",
  "Keep to the part's kind: practice builds from easy to harder in small changes; Fix it uses new numbers on the skills listed, never a question named in 'avoid'; Friday 5, mini-tests and the level test have no hints.",
  "Stories and every quantity-of-things question on practice and review pages, at every level, use plain story language; bare number sentences and pure equations stay as equations; code checks it and a story that breaks a rule is written again: (1) every story has a person, the slot's planned name, and real things: 'Gus has 2 plums.', never bare counts such as '2 plums' or '9 dots'; (2) one action per sentence: 'He finds 5 more.'; (3) the question names the counted thing again and says 'now' or asks plainly: 'How many plums does Gus have now?', never 'in all', 'altogether', 'total' or 'left over'; (4) things only do what they really can: '9 frogs. 7 hop away.' is fine, '9 dots. 7 hop off.' is wrong; (5) keep the math words the curriculum teaches (ten-frame, take away, equal groups, and so on): simplify only the everyday words; (6) a take-away takes the things away from the person with a verb that removes them (gives away, sells, eats, loses, uses, spends, takes out): 'Max puts 17 in a jar. How many does he have now?' is wrong, because he still has them; ask 'How many are not in the jar?' instead.",
  "Copy: short plain sentences a child can read; Canadian English (Mom, metre, litre, colour); money in Canadian dollars and cents; never a school grade, a brand name, or a prompt to scan or call anyone; no last names.",
  "Room: a slot may give its room: the most characters its question text has room for on the printed page (characters), in lines of about perLine characters. Count the characters of the text, spaces included, and stay within it: the page has no room for more, and nothing is shrunk to fit. Say it in short sentences: 'Gus has 2 plums. He finds 5 more. How many plums does Gus have now?', not a long story. On a card (lines 2 or 3), writing lines (written-reason) or a tall picture (number-line, base-ten) take the place of a line: then write one line at most. A ten-frame on a card is taller than its answer box: with a ten-frame, write one line. A written-reason card's lines take as much room as 2 lines of text, so a page of cards has at most 2 written-reason items. For another question with no number answer (Equal? Which has more?), use draw ('Draw 3 dots and 3 dots. Circle the bigger group.'): a parent checks it and it takes the room of an answer box. A write-number item always needs an operation.",
  "Vary: every page is written alone, and other days practise the same skills. So no two questions of a page are the same, and each slot gives a vary number: make it one of the item's numbers (its first number, its total or its count) when the rules allow, so the pages of different days differ.",
  "Pictures must show what the text says. A dots picture of a subtraction crosses out the dots taken away: use it only for take-away, never to compare two groups (how many more red than blue? has no picture). A missing part's picture shows only the part given. There is no five-frame picture: a five-frame question has no picture.",
  "Aim: a slot may give its aim: a skill and a kind of question code chose for it (what the kind means is in means). Write that kind of question on that skill. Only when that kind cannot ask that skill, use the first kind of orElse that can, or another of the slot's skills.",
  "Relation format: give numbers (one number, or two) and relation: kind less-than (to: [the benchmark], as 'Is 7 less than 5?'), closer (to: [two benchmarks], as 'Is 8 close to 0 or 10?', never halfway), equal (two numbers: 'Equal or not?'), more or fewer (two numbers and labels: one short word for each, as cats and dogs: 'Who has more?'). Code writes the choices the child circles and the answer; the text never says the answer. No < or > signs.",
  "A picture of a missing part shows the part given or the total: say which in figureShows ('Mia has 3 dots. How many more dots make 8?' shows the part, 3; 'Mia has 8 dots. 5 are blue. How many dots are not blue?' shows the total, 8). Any number the text says the picture shows ('8 dots', 'Ten-frame: 8') is what code draws.",
  "One question per item: the text never holds a worked fact or a second task ('5 and 0 more is 5. Show 6.' is not a question). A draw item says what to draw and never asks how many, which number or who; ask which has more with a relation item.",
  "Used up: the request may list usedUp, shapes of question the book already asks 3 times: each an example and its words (the question's lowercase words in order, without numbers, names or other capitalised words). Outside practice, write no question whose lowercase words are exactly one of them: use other words or another kind of question, not only other numbers or names.",
  "Planned: a slot may give planned numbers and a name, chosen by code across the whole book so its questions differ. Build the item on the numbers [a, b]: a sum is a + b; a take-away starts at a + b and takes b away; a missing part has the part a and the total a + b; a picture shows a and b (or a + b in all); 1 more than a is a + 1; a relation uses a (and b); Sam's sum in Spot the error is a + b (or a + b take away b). Keep to them unless a rule of the slot forbids it; then change as little as you can. A person in the question is the planned name. Never name anyone Sam outside Spot the error: Sam is the child whose work Spot the error shows. Planned say is the wording code chose for the slot, with those numbers, that name and a thing to count, so the book's questions do not all sound alike: write the question text as say, word for word, unless a rule of the slot forbids it (then change as few words as you can). Its operation, picture, wrong answers and easier example are of that text: 'Mia has 3 shells. How many more shells make 8?' is missing-addend [3, 8]; 'Mia has 3 counters. She adds 4. How many counters now?' is add 3 + 4 with a ten-frame. With say, planned gives its operation (kind and operands), figure and figureShows: use exactly those. Code checks that the text names the numbers the operation works: an operation of other numbers fails.",
  "Relation format: code writes the question text from your numbers, relation kind, benchmarks and labels (your text is replaced), so get those right: they are what the child reads.",
  "Asked: a slot may list asked, the questions the book already asks on its skills. Never repeat one of them. On this page, no two questions may be the same, work the same sum, or differ only by one number when another kind of question is possible: change the kind (a story, a picture to count, a missing part, a sequence), not only a number.",
  "Examples: the request may list examples. Each is the worked example a panel (worked-example, watch-one, reminder) shows for its own skill: fill it like a slot, with its id and on that skill only, of the kind its aim gives. Give a small sum of the skill (write-number with an operation), or a count, sequence, order or relation item code can show done. It is not printed as a question, so it has no room limit.",
  "A count from one number to another ('Count from 2 to 7', 'Count back from 10 to 1') is the sequence format, starting and ending at those numbers; if the text says 'start at 2', the sequence starts at 2.",
  "On a skill about 1 more and 1 less (or 2 more and 2 less), each item asks one of them: 'What is 1 more than 7?' in one slot, 'What is 1 less than 7?' in another, each with its operation (7 + 1, 7 - 1).",
  "A missing-addend's only worked step is named count: a wrong answer's step is count or null. Every item with an operation has at least one wrong answer and an easier example. Fill every slot and every example you are asked for, each with its own id.",
  "Never give the answer in the text: 'Red 6, blue 4. How many red?' is not a question, and adding or taking away 0 only hands back a number the text gives. At U1 to U3 an order item has 2 to 4 numbers, and a sequence at most 5 (more do not fit a card's line).",
  "A missing number in a list (4, 5, ?, 7) is the sequence format, with the blanks as data: never write _ or a gap in the text.",
  "Rules: a slot may give the rules of each of its skills in plain words: the largest number, the signs and ideas not taught yet, and the formats to leave out. Follow them exactly; they are checked by code, and an item that breaks one is thrown away.",
  "The operation's answer is exactly the number the child writes in the box. A missing part is the missing-addend kind, operands [the part given, the total]: '2 and what make 5?', '3 + ? = 5', 'Mia has 3. How many more make 5?' and 'How far is 7 from 10?' are missing-addend [2, 5], [3, 5], [3, 5] and [7, 10]; code's answer is the missing part (3, 2, 2, 3). Never write them as 2 + 3 (code would print 5 as the answer). It is a number bond, not subtraction, so it is allowed before subtraction is taught; its totals go to 20.",
  "The box takes the operation's number, so a question with an operation asks for that number: never a yes-or-no question (Is 8 close to 10? Are they equal?) or a choice (close to 10 or less than 5?). Ask 'How far is 8 from 10?' instead, or use the draw format.",
  "Printed words (round 7): at U1 to U9 code writes the printed text of an item with a whole-number add, subtract, missing-addend, multiply or divide operation, from your operation and picture: your text is not printed there, so get the operation and the figure right. Set name to one of the slot's planned names and thing to one of its planned things, or null for code's choice; on any other item set both to null. Every other text you write is read by a separate checker who sees only the printed words and picture and answers them: write it so it asks exactly what the answer key answers, with every number it needs.",
  "Before you write an easier example, work out both answers: the easier example's answer is a different number from the question's answer. For a missing part, easier means a smaller missing part (fewer to count on) with a total no larger, so its answer differs: for 3 + ? = 5 (answer 2) it is 3 + ? = 4 (answer 1), never 2 + ? = 4 (answer 2 again); for 'How far is 7 from 10?' (answer 3) it is 'How far is 9 from 10?' (answer 1). So ask a missing part of 2 or more: a missing part of 1 has no easier example. Every item with an operation has an easier example; for the smallest sums take a smaller number: 1 + 1 for 2 + 1, 1 + 0 for 1 + 1.",
  "Binding item contract (#480): a slot with contract has exactly one approved type and a code-built item. Copy every field of contract.item. Change only text. Keep the exact operation, operands, skill and format. Write every given number exactly once per occurrence in contract.numbers, with no extra numbers. Write only stories or explanations. Code writes all drills and worked examples; they are never sent to you. Follow exampleBank for the type and grade band.",
].join("\n");

function rangeRules(skill: string, r: NumberRange): string {
  const whole = !r.fractions && !r.decimals && !r.negatives;
  const rules = [
    `Every number is ${whole ? `a whole number from 0 to ${r.max}` : `at most ${r.max}`}: the numbers in the text, the operation's numbers and its answer, every wrong answer, and the easier example's numbers and answer. Leave out a wrong answer that would be bigger (adding by mistake on a take-away often is).`,
  ];
  const no: string[] = [];
  if (!r.subtraction) no.push("subtraction (no subtract operation, no - sign; a missing part such as 2 + ? = 5 is the missing-addend kind, which is allowed)");
  if (!r.multiplication) no.push(r.grouping ? "multiplication (no multiply operation, no × sign)" : "multiplication (no multiply operation, no × sign, no 'groups of')");
  if (!r.division) no.push("division (no divide operation, no ÷ sign, no sharing into equal groups as an operation)");
  if (!r.comparison) no.push("comparison (no < or > anywhere, so never the compare format; to compare two numbers use the order format or ask which is more in words)");
  const ideas = ([["fractions", "fractions"], ["decimals", "decimals"], ["negatives", "negative numbers"], ["percents", "percents"], ["ratios", "ratios"]] as const)
    .filter(([k]) => !r[k]).map(([, name]) => name);
  if (ideas.length) no.push(`${ideas.slice(0, -1).join(", ")}${ideas.length > 1 ? " or " : ""}${ideas.at(-1)}`);
  if (!r.time && !r.ratios) no.push("clock times written with a colon (write 3 o'clock)");
  if (no.length) rules.push(`Not taught yet, so never use: ${no.join("; ")}.`);
  rules.push(`Numbers in digits only. Never write the word "one" (not "one by one", "one side", "one way"; write "a" or reword), except in "which one", "each one", "this one", "that one" and "the one"${isOneMoreLessSkill(skill) ? ", and \"one more\" and \"one less\"" : ""}.`);
  return rules.join(" ");
}

function skillFacts(curriculum: Curriculum, id: string, step: number | null) {
  const skill = curriculum.skill(id);
  const text = skill?.text ?? BC_SKILL_MAP.standards.flatMap((s) => s.skills).find((k) => k.id === id)?.text ?? id;
  const s = step !== null ? curriculum.skillSteps(id)?.find((x) => x.number === step) : undefined;
  return {
    id,
    text,
    step: s ? { name: s.name, rules: s.rules, example: s.example, representation: s.representation, mistakes: s.mistakes, spotTheError: s.spotTheError } : null,
  };
}

function pageRequest(input: GenerateInput, w: PageWork, slots: Slot[], note: string | null, panels: Panel[] = [], memory: BookMemory | null = null, pageTexts: string[] = [], attempt = 0) {
  const { plan, curriculum } = input;
  const { day, page } = w;
  const asked = (skills: readonly string[]) => [...new Set([...skills.flatMap((k) => memory?.texts.get(k) ?? []).slice(-40), ...pageTexts])];
  const parts = page.parts.map((part, i) => ({
    part: i + 1,
    kind: part.kind,
    items: part.items,
    hints: part.hints,
    methods: part.methods ?? null,
    faded: part.faded ?? null,
    reviews: part.reviews ?? null,
    test: part.test ?? null,
    fixIt: part.fixIt?.map((f) => ({ skill: f.skill, mistakes: f.mistakes, stuckSteps: f.stuckSteps, avoid: f.avoid.questions })) ?? null,
    skills: part.skills.map((id) => skillFacts(curriculum, id, part.step?.skill === id ? part.step.step : null)),
  }));
  return {
    ...(input.itemPolicy ? { itemPolicy: input.itemPolicy } : {}),
    level: `U${plan.level}`,
    lead: plan.lead,
    instructions: page.instructions,
    day,
    page: page.number,
    pageType: page.type,
    parts,
    slots: slots.map((s) => {
      if (input.itemPolicy === "approved-v1" && !s.existing) {
        const full = contractFor(input, w, s, attempt);
        const contract = full && full.template ? { type: full.type, source: full.source, item: full.item, numbers: full.numbers, dayRange: full.dayRange, ...(full.textBudget ? { textBudget: full.textBudget } : {}) } : full;
        return { slot: s.id, skills: contract ? [contract.item.skill] : [], contract, ...(s.place ? { room: roomOf(input, s.place, day) } : {}) };
      }
      if (!s.place) return { slot: s.id, part: s.part.kind, skills: s.part.skills };
      const numbers = slotRanges(curriculum, plan.level, s.part.skills);
      const sday = difficultyDay(plan, day);
      if (input.itemPolicy === "approved-v1" && !FLUENCY_PLACES.has(s.place)) for (const range of Object.values(numbers)) range.max = Math.min(dayDifficulty(plan.level, sday).numberRange.max, Math.max(5, Math.ceil(range.max * dayDifficulty(plan.level, sday).rangeFraction)));
      const room = roomOf(input, s.place, day);
      const max = Math.min(...Object.values(numbers).map((r) => r.max));
      return {
        slot: s.id, part: s.part.kind, skills: s.aim && FLUENCY_PLACES.has(s.place) ? [s.aim.skill, ...s.part.skills.filter((k) => k !== s.aim!.skill)] : s.part.skills, place: s.place, formats: SLOT_FORMATS[s.place] ?? null,
        ...(s.place === "spot-the-error" ? { mistakes: personalMistakes(input, mistakesFor(plan.level)) } : {}),
        numbers,
        rules: Object.fromEntries(Object.entries(numbers).map(([skill, r]) => [skill, rangeRules(skill, r)])),
        ...(room ? { room: { characters: room.characters, perLine: room.perLine, lines: room.lines } } : {}),
        ...(s.planned?.use ? {} : { vary: varyNumber(`${day}:${page.number}:${s.id}`, max) }),
        ...(memory ? { asked: asked(s.part.skills) } : {}),
        ...(s.aim ? { aim: { skill: s.aim.skill, kind: s.aim.kind, means: KIND_WORDS[s.aim.kind], orElse: s.aim.orElse } } : {}),
        ...(s.planned?.use || s.planned?.name ? {
          planned: {
            ...(s.planned.use ? { numbers: s.planned.use } : {}), ...(s.planned.name ? { name: s.planned.name } : {}), ...(s.planned.say ? { say: s.planned.say } : {}),
            ...(s.planned.names ? { names: s.planned.names, things: s.planned.things } : {}),
            ...(s.planned.say && s.planned.does ? { operation: s.planned.does.operation, figure: s.planned.does.figure, figureShows: s.planned.does.figureShows } : {}),
          },
        } : {}),
      };
    }),
    ...(memory && [...memory.shapes.values()].some((x) => x.length >= SHAPE_MOST)
      ? { usedUp: [...memory.shapes].filter(([, x]) => x.length >= SHAPE_MOST).map(([k]) => ({ example: memory.shapeText.get(k)!, words: k })) }
      : {}),
    ...(panels.length ? {
      examples: panels.map((x) => {
        const numbers = slotRanges(curriculum, plan.level, [x.skill]);
        const sday = difficultyDay(plan, day);
        if (input.itemPolicy === "approved-v1") for (const range of Object.values(numbers)) range.max = Math.min(dayDifficulty(plan.level, sday).numberRange.max, Math.max(5, Math.ceil(range.max * dayDifficulty(plan.level, sday).rangeFraction)));
        const kind = kindsOf(curriculum.skill(x.skill)?.text ?? x.skill).find((k) => k !== "draw" && k !== "story") ?? "fact";
        return { slot: x.id, panel: x.place, skills: [x.skill], numbers, rules: { [x.skill]: rangeRules(x.skill, numbers[x.skill]) }, aim: { skill: x.skill, kind, means: KIND_WORDS[kind] } };
      }),
    } : {}),
    exampleBank: slots.flatMap(s => {
      const c = input.itemPolicy === "approved-v1" ? contractFor(input, w, s, attempt) : null;
      if (c?.template) return [{ band: plan.level <= 9 ? "K-2" : plan.level <= 18 ? "3-5" : "6-9", type: `step:${c.template.format}`, items: (stepOf(curriculum, c.template.skill, c.template.step)?.practice ?? []).map(x => x.problem) }];
      if (c?.type === "template") return [{ band: plan.level <= 9 ? "K-2" : plan.level <= 18 ? "3-5" : "6-9", type: "explain", items: [...ITEM_EXAMPLES.early.explain] }];
      return c ? [itemExamples(c.type, plan.level, c.source)] : s.existing ? [{ ...itemExamples("add", plan.level, "story"), type: "existing", skills: s.part.skills }] : [];
    }),
    ...(slots.some(s=>s.existing) || panels.length && input.itemPolicy === "approved-v1" ? { existingWriter: true } : {}),
    note,
  };
}

function varyNumber(key: string, max: number): number {
  let h = 2166136261;
  for (const c of key) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return 1 + (h % Math.max(1, Math.min(max, 1000)));
}

function roomOf(input: GenerateInput, place: SlotName, day: number) {
  return textRoom(place, input.plan.level, input.plan.days.find((d) => d.day === day)?.pages.length ?? 8, input.itemPolicy === "approved-v1");
}

const APPROVED_SYSTEM = [
  "You write only stories and explain-how questions for a printed math workbook in British Columbia.",
  "For every requested slot, copy contract.item with the same slot ID. Change only text. Never change the format, skill, operation, operands, figure or easier example. Code writes every drill and worked example.",
  "Use exactly the digits in contract.numbers in the question text, including repeated occurrences. Add no numbers and omit none. Do not write numbers as words. The operation and its operands are fixed data, not a choice.",
  "Use exampleBank for each question type and grade band. A story must use a named person and real things. Ask about the same things in the question. Use short sentences with one action each. Say now when it helps. Never use in all, altogether, all together, total or left over.",
  "Use plain, simple Canadian English. Keep taught math words. Never ask for tracing, an abstract drawing, a scan, a call or a school grade. Never write the answer or a worked solution.",
  "An explain item must ask how or why about the given math. It is parent-checked. A story must ask for exactly the answer computed by the given operation. For add combine the two operands; subtract takes the second from the first; missing-addend asks what to add to the first to reach the second; multiply asks for equal groups; divide shares equally.",
  "Keep every quantity plausible for a child's life: a large count of groups is packs bought, rows of seats, days or trips, never containers one person fills; a large count of things is people, pages, seats, kilometres or dollars, not leaves or beads.",
  "A story's last sentence is its question and ends with a question mark. Keep every count the question asks for (\"the next 3 numbers\"): never ask for numbers without saying how many.",
  "Stay within room.characters. When contract.textBudget is present, also keep its line count, characters per line and total characters. Code checks word wrapping before accepting the text. Every printed word outside text is code's. A note gives the reason a prior answer failed. Correct only that reason and keep the fixed contract.",
].join("\n");

async function callAi(deps: GenerateDeps, name: string, request: unknown, ids: string[] = []): Promise<{ items: Map<string, unknown>; error: string | null }> {
  const ask = async () => {
    const policy = request as { itemPolicy?: string; existingWriter?: boolean };
    const system = policy.itemPolicy === "approved-v1" ? policy.existingWriter ? `${SYSTEM}\nFor slots with a contract, copy contract.item and change only text. Keep its exact numbers, operation, skill and format. Meet contract.textBudget. Slots without a contract use the existing skill rules, formats, number limits and room. Code-declared coin givens cannot come from your output.` : APPROVED_SYSTEM : SYSTEM;
    const prompt = { name, system, content: [{ type: "text" as const, text: JSON.stringify(request) }], schema: ITEMS_SCHEMA, effort: "medium" as const };
    const dispatch = () => withTimeLimit(deps.timeLimitMs ?? TIME_LIMIT_MS, signal => deps.ai.json(prompt, signal));
    const response = deps.editCall ? await deps.editCall("write", "", prompt, dispatch) : await dispatch();
    return response;
  };
  const read = (out: unknown, into: Map<string, unknown>) => {
    const list = (out as { items?: unknown } | null)?.items;
    if (!Array.isArray(list)) return;
    for (const item of list) {
      const slot = (item as { slot?: unknown } | null)?.slot;
      if (typeof slot === "string" && !into.has(slot)) into.set(slot, item);
    }
  };
  try {
    let resent = false;
    const out = await ask().catch((error) => { if (error instanceof WriterPersistenceError || error instanceof WorkbookAiUnavailable) throw error; resent = true; return ask(); });
    const items = new Map<string, unknown>();
    read(out, items);
    if (!resent && ids.some((id) => !items.has(id))) read(await ask().catch((error) => { if (error instanceof WriterPersistenceError || error instanceof WorkbookAiUnavailable) throw error; return null; }), items);
    return { items, error: null };
  } catch (e) {
    if (e instanceof WriterPersistenceError || e instanceof WorkbookAiUnavailable) throw e;
    return { items: new Map(), error: e instanceof Error ? e.message : String(e) };
  }
}

interface Panel {
  id: string;
  layoutSlot: number;
  place: SlotName;
  skill: string;
  attempt?: number;
}

const panelSlot = (w: PageWork, p: Panel): Slot => ({ id: p.id, part: { ...w.page.parts[0], skills: [p.skill] }, place: p.place, layoutSlot: p.layoutSlot });

function panelTasks(input: GenerateInput, w: PageWork): string[] {
  return w.panels.flatMap((p) => { const c = contractFor(input, w, panelSlot(w, p), p.attempt ?? 0); const pkg = c ? contractPackage(input, w, c) : null; return pkg ? [taskIdentity(pkg)] : []; });
}

interface BookMemory {
  texts: Map<string, string[]>;
  keys: Map<string, number>;
  shapes: Map<string, number[]>;
  shapeText: Map<string, string>;
  codeShapes: Map<string, number>;
}

export const shapeOf = (text: string) => text.split(/\s+/).map((w) => w.replace(/[^A-Za-z]/g, "")).filter((w) => w && !/^[A-Z]/.test(w)).join(" ").toLowerCase();
const PRACTICE_PLACES: ReadonlySet<SlotName> = new Set<SlotName>(["warm-up", "finish-these", "on-your-own", "practice-row", "unit-b-practice", "now-you"]);
const SHAPE_MOST = 3;

const plainText = (t: string) => t.toLowerCase().replace(/[^a-z0-9+=?×÷−-]+/g, " ").trim();
const dupKey = (p: QuestionPackage) => `${plainText(p.text)}|${p.operation ? "" : JSON.stringify([p.item?.checks ?? [], p.item?.figure ?? null])}`;
const opKey = (p: QuestionPackage) => (p.operation ? JSON.stringify(p.operation) : null);
const numbersIn = (t: string) => plainText(t).match(/\d+/g) ?? [];
const REVIEW_PLACES: ReadonlySet<SlotName> = new Set<SlotName>(["remember-these", "already-know-it", "friday-5", "show-what-you-know", "picture-stories", "mini-test", "unit-check"]);

function duplicateProblem(p: QuestionPackage, place: SlotName | null, memory: BookMemory | null, siblings: { number: number; package: QuestionPackage }[], page?: number, extra = false): string | null {
  const key = dupKey(p);
  const family = !!stepTemplateOf(p) && (p.item?.format === "spot-the-error" || p.item?.format === "two-ways");
  const at = place === "warm-up" ? undefined : family ? memory?.keys.get(`task:${taskIdentity(p)}`) : memory?.keys.get(key) ?? (byTask(p) ? memory?.keys.get(`task:${taskIdentity(p)}`) : undefined);
  const spaced = at !== undefined && page !== undefined && extra && extraPracticeRepeats(p.level, true, at, page);
  if (at !== undefined && !spaced) return `it repeats a question already asked on page ${at} ("${p.text}"): write a different question`;
  const shape = shapeOf(p.text);
  const own = isRelation(p) || isCodeWorded(p);
  const onPages = place && !PRACTICE_PLACES.has(place) && place !== "how-do-you-know" && shape && !own ? memory?.shapes.get(shape) ?? [] : [];
  if (onPages.length >= SHAPE_MOST) return `the book already asks this kind of question ${onPages.length} times (pages ${[...new Set(onPages)].join(", ")}): ask another kind of question`;
  for (const s of siblings) {
    if (dupKey(s.package) === key) return `it is the same as question ${s.number} on this page ("${s.package.text}")`;
    if (p.textSource !== "code" && plainText(s.package.text) === plainText(p.text)) return `its text is the same as question ${s.number}'s on this page ("${s.package.text}"): word it another way`;
    const op = opKey(p);
    if (op && op === opKey(s.package)) return `it works the same sum as question ${s.number} on this page ("${s.package.text}")`;
    if (place !== "warm-up" && byTask(p) && byTask(s.package) && taskIdentity(s.package) === taskIdentity(p)) return `it asks the same task as question ${s.number} on this page ("${s.package.text}")`;
    const [a, b] = [numbersIn(p.text), numbersIn(s.package.text)];
    if (p.textSource !== "code" && place && REVIEW_PLACES.has(place) && a.length > 0 && a.length === b.length && plainText(p.text).replace(/\d+/g, "#") === plainText(s.package.text).replace(/\d+/g, "#")
      && a.filter((x, i) => x !== b[i]).length <= 1) return `it differs from question ${s.number} on this page ("${s.package.text}") only by one number: ask another kind of question`;
    if (place && !PRACTICE_PLACES.has(place) && shape && !own && shape === shapeOf(s.package.text)) return `it asks the same kind of question as question ${s.number} on this page ("${s.package.text}") with other numbers or names: ask another kind of question`;
  }
  return null;
}

const byTask = (p: QuestionPackage) => isCodeWorded(p) || !sentenceFrameOf(p);

const isRelation = (p: QuestionPackage) => (p.item?.checks ?? []).some((c) => c.kind === "relation");

const cloneMemory = (m: BookMemory): BookMemory => ({
  texts: new Map(m.texts), keys: new Map(m.keys), shapes: new Map(m.shapes), shapeText: new Map(m.shapeText), codeShapes: new Map(m.codeShapes),
});

function remember(memory: BookMemory, page: number, questions: GeneratedQuestion[]) {
  for (const q of questions) {
    if (!q.package) continue;
    const family = !!stepTemplateOf(q.package) && (q.package.item?.format === "spot-the-error" || q.package.item?.format === "two-ways");
    if (!family && !memory.keys.has(dupKey(q.package))) memory.keys.set(dupKey(q.package), page);
    if (q.place !== "warm-up" && (byTask(q.package) || stepTemplateOf(q.package)) && !memory.keys.has(`task:${taskIdentity(q.package)}`)) memory.keys.set(`task:${taskIdentity(q.package)}`, page);
    const shape = shapeOf(q.package.text);
    if (shape && q.place && !PRACTICE_PLACES.has(q.place) && q.check.status !== "failed" && isCodeWorded(q.package)) memory.codeShapes.set(shape, (memory.codeShapes.get(shape) ?? 0) + 1);
    else if (shape && q.place && !PRACTICE_PLACES.has(q.place) && q.check.status !== "failed" && !isRelation(q.package)) {
      memory.shapes.set(shape, [...(memory.shapes.get(shape) ?? []), page]);
      if (!memory.shapeText.has(shape)) memory.shapeText.set(shape, q.package.text);
    }
    for (const k of q.package.skill.skills) memory.texts.set(k, [...(memory.texts.get(k) ?? []), q.package.text]);
  }
}

interface PageWork {
  number: number;
  day: number;
  page: PlannedPage;
  slots: Slot[];
  layout: DayLayout | null;
  panels: Panel[];
  tries: Tries;
  calls: { next: number; kept: Map<number, StoredCall> };
  solves: Map<string, SolveVerdict>;
}

interface Tries {
  used: Map<string, number>;
  max: number;
}

const EXHAUSTED: QuestionCheck = { status: "failed", reason: "it used its AI attempts in an earlier try that stopped before its page was stored" };
const exhaustedBuild = (): BuiltQuestion => ({ check: EXHAUSTED, package: null, stepIds: [] });
const triesOf = (w: PageWork, id: string) => Math.min(3, Math.max(1, w.tries.used.get(id) ?? 1)) as GeneratedQuestion["attempts"];
const hasTry = (w: PageWork, id: string) => (w.tries.used.get(id) ?? 0) < w.tries.max;

const askText = (a: CallAsk | undefined) => (a ? `${a.name} of ${[...a.slots, ...a.panels].join(", ") || "nothing"}` : "a call of an older shape");
const sameAsk = (a: CallAsk | undefined, b: CallAsk) =>
  !!a && a.name === b.name && JSON.stringify(a.slots) === JSON.stringify(b.slots) && JSON.stringify(a.panels) === JSON.stringify(b.panels);

const shorterRoom = (room: number | undefined, shorter: boolean) => (room !== undefined && shorter ? Math.floor((room * 2) / 3) : room);

async function writeSlots(input: GenerateInput, deps: GenerateDeps, w: PageWork, which: number[], note: string | null, name: string, panels: Panel[] = [], memory: BookMemory | null = null, pageTexts: string[] = [], o: { wordLater?: boolean; skipSolve?: boolean } = {}) {
  const seq = w.calls.next++;
  const ask: CallAsk = { name, slots: which.map((i) => w.slots[i].id), panels: panels.map((x) => x.id) };
  const kept = w.calls.kept.get(seq);
  if (kept) {
    if (!sameAsk(kept.ask, ask) || kept.built.length !== which.length || kept.examples.length !== panels.length) {
      throw new ResumeMismatch(`page ${w.number}: its kept call ${seq} is ${askText(kept.ask)}, and the plan now asks ${askText(ask)}`);
    }
    for (const [id, n] of Object.entries(kept.tries)) w.tries.used.set(id, n);
    await solveChecks(input, deps, w, seq, ask, kept.built, kept.examples);
    return { built: kept.built, examples: kept.examples, refused: new Set(kept.refused) };
  }
  const attempt = input.itemPolicy === "approved-v1" ? 0 : name === "workbook_page_redo" ? 1 : 0;
  const contracts = new Map(which.map(i => [w.slots[i].id, input.itemPolicy === "approved-v1" ? contractFor(input, w, w.slots[i], attempt) : null]));
  const local = new Map<string, unknown>();
  if (input.itemPolicy === "approved-v1") {
    for (const [id, c] of contracts) if (c?.source === "code" || c?.source === "story" || c?.type === "template" && c.source === "explain") local.set(id, c.item);
    for (const p of panels) {
      const c = contractFor(input, w, panelSlot(w, p), p.attempt ?? 0);
      contracts.set(p.id, c);
      if (c) local.set(p.id, c.item);
    }
  }
  const facts = new Map(which.flatMap((i) => { const f = w.slots[i].fact; return f && w.slots[i].existing ? [[w.slots[i].id, f] as const] : []; }));
  for (const [id, f] of facts) local.set(id, factItem(id, f));
  const existing = new Set([...which.filter(i=>w.slots[i].existing).map(i=>w.slots[i].id), ...panels.filter(p=>!contracts.get(p.id)).map(p=>p.id)]);
  const ids = [...ask.slots, ...ask.panels].filter(id => !facts.has(id) && (input.itemPolicy !== "approved-v1" || existing.has(id) || contracts.get(id)?.source === "explain" && contracts.get(id)?.type !== "template"));
  const open = ids.filter((id) => hasTry(w, id));
  const denied = open.length > 0 && deps.attempts ? (await deps.attempts.use(w.number, open)).refused : [];
  const refused = new Set([...ids.filter((id) => !open.includes(id)), ...denied]);
  for (const id of open) w.tries.used.set(id, denied.includes(id) ? w.tries.max : (w.tries.used.get(id) ?? 0) + 1);
  const asked = which.map((i) => w.slots[i]).filter((x) => !refused.has(x.id) && !facts.has(x.id) && (input.itemPolicy !== "approved-v1" || x.existing || contracts.get(x.id)?.source === "explain" && contracts.get(x.id)?.type !== "template"));
  const askedPanels = panels.filter((x) => !refused.has(x.id) && (input.itemPolicy !== "approved-v1" || existing.has(x.id)));
  const out = asked.length + askedPanels.length > 0
    ? await callAi(deps, name, pageRequest(input, w, asked, note, askedPanels, memory, pageTexts, attempt), [...asked.map((x) => x.id), ...askedPanels.map((x) => x.id)])
    : { items: new Map<string, unknown>(), error: null };
  for (const [id, raw] of local) out.items.set(id, raw);
  const missing = (id: string) => (out.items.size ? ` (it answered slots ${[...out.items.keys()].join(", ")}, not ${id})` : " (its answer held no items)");
  const examples = panels.map((x) => {
    if (refused.has(x.id)) return exhaustedBuild();
    const c = contracts.get(x.id);
    const builder = input.itemPolicy === "approved-v1" && !existing.has(x.id) ? (raw: unknown, place: Parameters<typeof buildQuestion>[1]) => c ? buildPlannedItem(c, raw, place) : unapprovedBuild() : buildQuestion;
    const b = builder(shortSequence(out.items.get(x.id), input.plan.level), {
      id: `${input.workbookId}:d${w.day}p${w.page.number}${x.id}`, workbookId: input.workbookId, page: w.number, question: 1, level: input.plan.level, skills: [x.skill],
      signs: skillSigns(input.curriculum, input.plan.level, x.skill),
    });
    if (out.error && !out.items.has(x.id) && (input.itemPolicy !== "approved-v1" || c)) b.check = { status: "failed", reason: `the AI gave no answer: ${out.error}` };
    if (b.package) b.package = withoutSam(b.package, null);
    const pkg = b.package;
    if (b.check.status !== "failed" && pkg && !workableExample(pkg)) {
      b.check = { status: "failed", reason: "a panel's worked example is a sum, a count, a sequence, an order or a relation code can work out" };
    }
    if (b.check.status !== "failed" && pkg) {
      const problem = levelRange(pkg, input) ?? (input.itemPolicy === "approved-v1" ? dayProblem(input, pkg, w.day, x.place) : null);
      if (problem) b.check = { status: "failed", reason: problem };
    }
    return b;
  });
  const built = which.map((i) => {
    const slot = w.slots[i];
    if (refused.has(slot.id)) return exhaustedBuild();
    const c = contracts.get(slot.id);
    const builder = input.itemPolicy === "approved-v1" && !slot.existing ? (raw: unknown, place: Parameters<typeof buildQuestion>[1]) => c ? buildPlannedItem(c, raw, place) : unapprovedBuild() : buildQuestion;
    const b = builder(shortSequence(out.items.get(slot.id), input.plan.level), {
      id: `${input.workbookId}:d${w.day}p${w.page.number}s${slot.id}`,
      workbookId: input.workbookId, page: w.number, question: i + 1, level: input.plan.level, skills: c ? [...new Set([c.item.skill, ...slot.part.skills])] : slot.fact ? [...new Set([slot.fact.skill, ...slot.part.skills])] : slot.part.skills,
      signs: skillSigns(input.curriculum, input.plan.level, c ? c.item.skill : slot.part.skills[0]),
      ...(slot.place ? { room: shorterRoom(roomOf(input, slot.place, w.day)?.characters, name === "workbook_page_shorter") } : {}), variant: w.number + i,
      ...(slot.fact ? { preserveText: true } : slotWording(input, slot) ? { wording: slotWording(input, slot) } : {}),
      ...(slot.place && STORY_CHECK_PLACES.has(slot.place) ? { story: true } : {}),
    });
    if (b.package && slot.place && slot.place !== "spot-the-error") b.package = withoutSam(b.package, slot.planned?.name ?? null);
    if (b.package && facts.has(slot.id)) b.package.textSource = "code";
    if (out.error && !out.items.has(slot.id) && (input.itemPolicy !== "approved-v1" || c)) b.check = { status: "failed", reason: `the AI gave no answer: ${out.error}` };
    else if (input.itemPolicy !== "approved-v1" && !out.items.has(slot.id) && b.check.status === "failed") b.check = { status: "failed", reason: `${b.check.reason}${missing(slot.id)}` };
    const format = b.package?.item?.format;
    if ((input.itemPolicy !== "approved-v1" || slot.existing) && slot.place && STRICT_SLOTS.includes(slot.place) && format && !SLOT_FORMATS[slot.place]?.includes(format)) {
      b.check = { status: "failed", reason: `the ${slot.place} place takes the ${SLOT_FORMATS[slot.place]!.join(" or ")} format, not ${format}` };
    }
    if (slot.place === "spot-the-error" && b.package?.item?.format === "spot-the-error" && b.check.status !== "failed" && b.package && !isStepItem(b.package)) {
      let problem = samProblem(b.package, input.plan.level);
      const own = samPrefer(input, slot);
      const mine = own.length ? samFix(b.package, input.plan.level, 0, (p) => own.includes(p.wrongAnswers[0]?.cause as never)
        && checkQuestionPackage(p).status === "checked" && !samProblem(p, input.plan.level) && !levelRange(p, input), own) : null;
      if (mine) {
        b.package = mine;
        problem = null;
      }
      if (problem) {
        const fixed = samFix(b.package, input.plan.level, varyNumber(`${w.day}:${w.page.number}:${slot.id}`, 100), (p) =>
          checkQuestionPackage(p).status === "checked" && !samProblem(p, input.plan.level) && !levelRange(p, input));
        if (fixed) {
          b.package = fixed;
          problem = null;
        }
      }
      if (problem) b.check = { status: "failed", reason: problem };
    }
    if (slot.place && b.check.status !== "failed" && b.package) {
      const problem = levelRange(b.package, input) ?? (input.itemPolicy === "approved-v1" ? dayProblem(input, b.package, w.day, slot.place ?? "") : null) ?? writtenTwoWaysProblem(input.plan.level, slot.place, b.package);
      if (problem) b.check = { status: "failed", reason: problem };
    }
    return b;
  });
  if (!o.wordLater) chooseWordings(input, w, which, built, memory, pageTexts);
  if ((open.length > 0 || input.itemPolicy === "approved-v1") && deps.calls) {
    await deps.calls.save(w.number, seq, { ask, built, examples, refused: [...refused], tries: Object.fromEntries(open.map((id) => [id, w.tries.used.get(id)!])) });
  }
  if (!o.skipSolve) await solveChecks(input, deps, w, seq, ask, built, examples);
  return { built, examples, refused };
}

const gateMarks = new WeakMap<BuiltQuestion, QuestionGateMark>();

async function solveChecks(input: GenerateInput, deps: GenerateDeps, w: PageWork, seq: number, ask: CallAsk, built: BuiltQuestion[], examples: BuiltQuestion[]) {
  const items = [...built.map((b, k) => ({ b, id: ask.slots[k] })), ...examples.map((b, k) => ({ b, id: ask.panels[k] }))];
  const settled = await Promise.allSettled(items.map(async ({ b, id }) => {
    if (b.check.status === "failed" || !b.package) return;
    const key = solveKey(w.number, seq, id);
    const pkg = b.package;
    const [solveResult, gateResult] = await Promise.allSettled([
      (async () => {
        let kept = w.solves.get(key);
        if (!kept) {
          const log = await solveCheck(deps.solver, pkg, deps.solveTimeLimitMs ?? SOLVE_TIME_LIMIT_MS, deps.now);
          if (!log) return null;
          deps.onSolve?.(log);
          await deps.calls?.saveSolve(key, log);
          kept = log.verdict;
        }
        return kept;
      })(),
      askGate(input, deps, w, id, key, pkg),
    ]);
    if (solveResult.status === "rejected") throw solveResult.reason;
    if (gateResult.status === "rejected") throw gateResult.reason;
    const verdict = solveResult.value;
    const gate = gateResult.value;
    const reasons: string[] = [];
    if (verdict && verdict.status !== "agreed") {
      const c = w.slots.find((x) => x.id === id)?.contract;
      if (c?.template && pkg.textSource === "ai") {
        const back = buildStepItem(c.template, c.item.text, { id: pkg.id, workbookId: pkg.ref.source === "workbook" ? pkg.ref.workbookId : "", page: pkg.ref.source === "workbook" ? pkg.ref.page : 0, question: pkg.ref.source === "workbook" ? pkg.ref.question : 1, level: pkg.level, skills: pkg.skill.skills }, "code");
        if (back.package && back.check.status !== "failed") { b.package = back.package; b.check = back.check; return; }
      }
      reasons.push(solveReason(verdict));
    }
    if (gate && gateNeedsRewrite(ask.name, gate)) reasons.push(gate.reason ?? gateReasonText(gate));
    else if (gate) {
      const mark = gateMark(gate);
      if (mark) gateMarks.set(b, mark);
    }
    if (reasons.length) b.check = { status: "failed", reason: reasons.join(" ") };
  }));
  const failure = settled.find((x) => x.status === "rejected");
  if (failure) throw (failure as PromiseRejectedResult).reason;
}

const gateReasonText = (row: { reason: string | null }) => row.reason ?? "A quality gate flagged this question.";

async function askGate(input: GenerateInput, deps: GenerateDeps, w: PageWork, id: string, key: string, pkg: QuestionPackage): Promise<StoredQuestionGate | null> {
  const run = deps.questionGates;
  if (!run) return null;
  const printed = toSolve(pkg).questions.find((q) => q.id === "question");
  if (!printed) return null;
  const slot = w.slots.find((s) => s.id === id);
  const things = interestWords(input.plan).things;
  const named = slot?.contract?.item.thing;
  const interest = slot?.interest ? (named && things.includes(named) ? named : things[0] ?? null) : null;
  return run.ask(key, { question: printed, grade: input.schoolGrade ?? 0, interest }, AbortSignal.timeout(20_000));
}

function chooseWordings(input: GenerateInput, w: PageWork, which: number[], built: BuiltQuestion[], memory: BookMemory | null, pageTexts: string[]) {
  const formOf = (x: string) => shapeOf(x) || plainText(x).replace(/\d+/g, "#");
  const taken = new Set(pageTexts.map(formOf));
  built.forEach((b, k) => {
    if (!b.package) return;
    const place = w.slots[which[k]].place;
    const room = (place ? roomOf(input, place, w.day)?.characters : null) ?? Infinity;
    const onPage = (x: string) => taken.has(formOf(x));
    if (b.wordings && b.check.status !== "failed") {
      const practice = !place || PRACTICE_PLACES.has(place);
      const used = (x: string) => (practice ? 0 : memory?.codeShapes.get(shapeOf(x)) ?? 0);
      const printed = (x: string) => !!memory && place !== "warm-up" && memory.keys.has(dupKey({ ...b.package!, text: x }));
      const unused = b.wordings.filter((x) => !onPage(x) && !printed(x));
      const fitting = unused.filter((x) => x.length <= room);
      const fresh = fitting.length ? fitting : unused.sort((x, y) => x.length - y.length).slice(0, 1);
      const best = fresh.find((x) => used(x) < SHAPE_MOST) ?? [...fresh].sort((x, y) => used(x) - used(y))[0];
      if (best && best !== b.package.text) b.package = { ...b.package, text: best };
    } else {
      const wordings = relationWordings(b.package);
      if (wordings.length > 0 && onPage(b.package.text)) {
        const free = wordings.find((x) => !onPage(x) && x.length <= room);
        if (free) b.package = { ...b.package, text: free };
      }
    }
    taken.add(formOf(b.package.text));
  });
}

type PageCall = Awaited<ReturnType<typeof writeSlots>>;

const pageCall = (input: GenerateInput, deps: GenerateDeps, w: PageWork, memory: BookMemory | null) =>
  writeSlots(input, deps, w, w.slots.map((_, i) => i), null, PAGE_CALL, w.panels, memory, [], { wordLater: true });

const PAGE_CALL = "workbook_page";
const LATER_CALLS: readonly string[] = ["workbook_page_redo", "workbook_page_shorter"];

const BARE_PLACES: ReadonlySet<SlotName> = new Set<SlotName>(["warm-up", "in-your-head", "practice-row", "finish-these", "on-your-own", "unit-b-practice", "solve-it-two-ways"]);
const STORY_PLACES: ReadonlySet<SlotName> = new Set<SlotName>(["word-problems", "picture-stories", "challenge", "math-in-the-world", "mixed-set"]);
const WORDING_KINDS: readonly string[] = ["story", "picture", "fact", "missing-part"];
const STORY_CHECK_PLACES: ReadonlySet<SlotName> = new Set<SlotName>(["word-problems", "picture-stories", "mixed-set"]);

function slotWording(input: GenerateInput, slot: Slot): SlotWording | undefined {
  const p = slot.planned;
  if (!p?.name || !p.thing) return undefined;
  const skill = slot.aim?.skill ?? slot.part.skills[0];
  const text = input.curriculum.skill(skill)?.text ?? skill;
  const step = /two-more-less|2 more/.test(`${skill} ${text}`) || isOneMoreLessSkill(skill) || /1 more/.test(text.toLowerCase());
  const aimed = slot.aim ? [slot.aim.kind, ...slot.aim.orElse].filter((k) => WORDING_KINDS.includes(k)) as WordingKind[] : [];
  const kinds: WordingKind[] = slot.place && BARE_PLACES.has(slot.place) ? ["fact", "missing-part"]
    : slot.place && STORY_PLACES.has(slot.place) ? ["story", "picture", "missing-part"]
      : aimed.length ? aimed : ["story", "picture", "missing-part", "fact"];
  return {
    name: p.name, thing: p.thing, names: p.names ?? [p.name], things: p.things ?? [p.thing], kinds, step,
    subtraction: skillRange(input.curriculum, input.plan.level, skill).subtraction,
    planned: p.say && p.does ? { say: p.say, operation: p.does.operation, figure: p.does.figure } : null,
  };
}

function withPlannedWording(input: GenerateInput, b: BuiltQuestion, slot: Slot): BuiltQuestion | null {
  if (b.package?.textSource) return null;
  const say = slot.planned?.say;
  const does = slot.planned?.does;
  const p = b.package;
  if (!say || !does || !p?.operation || p.text === say) return null;
  if (p.operation.kind !== does.operation.kind || JSON.stringify(p.operation.operands) !== JSON.stringify(does.operation.operands)) return null;
  if (does.figure && p.item?.figure?.kind !== does.figure) return null;
  const pkg: QuestionPackage = { ...p, text: say };
  const check = checkQuestionPackage(pkg);
  const facts = { thing: slot.planned?.thing ?? null };
  const story = slot.place && STORY_CHECK_PLACES.has(slot.place) ? storyProblem(say, facts) : quantityStoryProblem(say, facts);
  if (check.status === "failed" || kindProblem(pkg, {}) || story || levelRange(pkg, input)) return null;
  return { ...b, package: pkg, check: check.status === "checked" ? { status: "checked" } : { status: "not-checked", reason: check.reason } };
}

function rewordRepeat(input: GenerateInput, b: BuiltQuestion, slot: Slot, memory: BookMemory | null, others: { number: number; package: QuestionPackage }[]): BuiltQuestion {
  if (b.check.status !== "failed" || !NEEDS_NEW.test(b.check.reason)) return b;
  const again = withPlannedWording(input, b, slot);
  if (!again) return b;
  markRepeat(again, slot.place, memory, others);
  return again.check.status === "failed" ? b : again;
}

const generated = (w: PageWork, i: number, b: BuiltQuestion, attempts: GeneratedQuestion["attempts"]): GeneratedQuestion => {
  const fact = w.slots[i].fact;
  const declared = fact?.declaration ?? b.stepDeclaration;
  const itemStep = selectedItemStep(b.package, declared?.reference);
  return {
    number: i + 1, slot: w.slots[i].id, part: w.slots[i].part.kind, ...(w.slots[i].place ? { place: w.slots[i].place! } : {}), check: b.check, attempts, package: b.package,
    ...(w.slots[i].contract ? { itemPlan: structuredClone(w.slots[i].contract!) } : {}),
    itemStep, ...(itemStep && declared ? { stepDeclaration: structuredClone(declared) } : {}),
    itemStepReason: itemStep ? null : fact ? "The G1 family builder did not declare a curriculum step." : b.itemStepReason ?? "No step-specific builder declared this item.",
    ...(w.slots[i].existing ? { existing: true } : {}),
    ...(!w.slots[i].contract && b.package && b.wordings?.includes(b.package.text) ? { codeText: b.package.text } : {}),
    ...(gateMarks.get(b) ? { gate: gateMarks.get(b) } : {}),
  };
};

function hintFor(reason: string): string | null {
  if (/is too big for this question/.test(reason)) return "Every number counts: the text, the operation and its answer, each wrong answer and the easier example. Leave out a wrong answer past the limit.";
  if (/easier example has the question's answer/.test(reason)) return "Work out both answers first: the easier example's answer must be a different number. For a missing part, make it 1 smaller (3 + ? = 4 for 3 + ? = 5), and ask a missing part of 2 or more.";
  if (/is a number in words/.test(reason)) return "Write numbers in digits, and do not use the word \"one\": write \"a\" or reword.";
  if (/this question uses no /.test(reason)) return "Keep to the slot's rules: only an operation kind and a format they allow.";
  if (/easier example is not smaller/.test(reason)) return "Sort both sets of numbers from least to greatest: each easier number is no larger than the question's at its place, and one is smaller (for 4 + 3: 1 + 2 or 2 + 3).";
  if (/needs an operation code can compute/.test(reason)) return "A question with no number answer is a draw item (a parent checks it); else give the operation.";
  if (/has no easier example/.test(reason)) return "Give an easier example of the same kind: a smaller missing part (3 + ? = 4 for 3 + ? = 5), or smaller numbers (1 + 1 for 2 + 1).";
  if (/but its answer is the operation's number/.test(reason)) return "Ask for the number the operation gives, or make it a draw item.";
  if (/repeats a question|same as question|text is the same as question|same sum as question|only by one number|same kind of question|this kind of question/.test(reason)) return "Write a different question: another kind (a story, a picture to count, a missing part, a sequence) or other numbers, never one in the slot's asked list.";
  if (/is a count: write it as the sequence format|the sequence goes from|the sequence starts at/.test(reason)) return "Make it a sequence item whose first and last numbers are the ones the text says.";
  if (/gives its own answer|adding or taking away 0/.test(reason)) return "Ask for a number the child works out; the text gives only what the child needs.";
  if (/the solve check/.test(reason)) return "A reader who sees only the printed text and picture must work out exactly the answer code computes from your data: name every number it works, ask for what it gives, and say nothing that points to another operation.";
  if (/quality gate/.test(reason)) return "Give the question exactly one right answer. Do not leave a second answer that also works.";
  return null;
}

const NEEDS_NEW = /repeats a question|same as question|same task as question|text is the same as question|same sum as question|only by one number|same kind of question|this kind of question|gives its own answer/;

function failNote(id: string, b: BuiltQuestion, slot?: Slot): string {
  const reason = (b.check as { reason: string }).reason;
  const steps = b.stepIds.length ? ` Its operation's worked steps are named: ${b.stepIds.join(", ")}.` : "";
  const hint = hintFor(reason);
  const again = slot && NEEDS_NEW.test(reason);
  const next = again && slot.aim && !/gives its own answer/.test(reason) ? slot.aim.orElse[0] : undefined;
  const kind = next ? ` Write it as a ${next} question: ${KIND_WORDS[next]}.` : "";
  const numbers = again && slot.planned?.spare
    ? ` Use the numbers ${slot.planned.spare.join(" and ")} (its planned numbers now)${slot.planned.spareSay ? `, worded as "${slot.planned.spareSay}"` : ""}.` : "";
  return `Slot ${id} failed the check: ${reason}.${steps}${hint ? ` ${hint}` : ""}${kind}${numbers} Write it again.`;
}

function redoSlot(slot: Slot, reason: string): Slot {
  if (!NEEDS_NEW.test(reason)) return slot;
  const next = slot.aim && !/gives its own answer/.test(reason) ? slot.aim.orElse[0] : undefined;
  return {
    ...slot,
    ...(slot.aim && next ? { aim: { ...slot.aim, kind: next, orElse: slot.aim.orElse.filter((k) => k !== next) } } : {}),
    ...(slot.planned?.spare ? { planned: { ...slot.planned, use: slot.planned.spare, spare: null, say: slot.planned.spareSay ?? null, spareSay: null, does: slot.planned.spareDoes ?? null, spareDoes: null } } : {}),
  };
}

function overRoom(input: GenerateInput, w: PageWork, i: number, b: BuiltQuestion): { length: number; note: string } | null {
  const place = w.slots[i].place;
  const room = place ? roomOf(input, place, w.day) : null;
  if (!room || b.check.status === "failed" || !b.package || isCodeWorded(b.package)) return null;
  if (input.itemPolicy === "approved-v1" && w.page.capacityChecked && w.slots[i].contract?.template) return null;
  const id = w.slots[i].id;
  const n = b.package.text.length;
  if (n > room.characters) {
    return { length: n, note: `Slot ${id} is sound but too long for its place: its text has ${n} characters and its room is ${room.characters}. Write the same kind of question again, on the same skill, in at most ${room.characters} characters (short sentences: 'Mia has 5 cars. She gets 3 more. How many cars now?').` };
  }
  const terms = (b.package.item?.checks ?? []).flatMap((c) => (c.kind === "sequence" ? [c.terms.length] : []))[0] ?? 0;
  if (input.plan.level <= 3 && terms > PARENT_SEQUENCE_MOST) {
    return { length: n, note: `Slot ${id} is sound but too long for its card: its sequence has ${terms} numbers and a card's line holds ${PARENT_SEQUENCE_MOST}. Write it again with at most ${PARENT_SEQUENCE_MOST} numbers (count from 3 to 7, not from 1 to 10).` };
  }
  return null;
}

function markRepeat(b: BuiltQuestion, place: SlotName | null, memory: BookMemory | null, others: { number: number; package: QuestionPackage }[], page?: number, extra = false) {
  if (b.check.status === "failed" || !b.package || !memory) return;
  if (place === "how-do-you-know" && STORY_EXPLAIN.test(b.package.text)) return;
  const problem = duplicateProblem(b.package, place, memory, others, page, extra);
  if (problem) b.check = { status: "failed", reason: problem };
}

const siblingsOf = (built: BuiltQuestion[], upTo: number, except = -1) =>
  built.flatMap((b, j) => (j < upTo && j !== except && b.check.status !== "failed" && b.package ? [{ number: j + 1, package: b.package }] : []));

async function firstPass(input: GenerateInput, deps: GenerateDeps, w: PageWork, memory: BookMemory | null, first: PageCall): Promise<{ questions: GeneratedQuestion[]; examples: (QuestionPackage | null)[] }> {
  const all = w.slots.map((_, i) => i);
  const built = first.built;
  chooseWordings(input, w, all, built, memory, []);
  built.forEach((b, i) => {
    markRepeat(b, w.slots[i].place, memory, siblingsOf(built, i), w.number, !!w.page.extraPractice);
    built[i] = rewordRepeat(input, b, w.slots[i], memory, siblingsOf(built, i));
  });
  const examples = first.examples;
  const questions = all.map((i) => generated(w, i, built[i], triesOf(w, w.slots[i].id)));
  const failed = all.filter((i) => built[i].check.status === "failed" && hasTry(w, w.slots[i].id));
  const long = input.book ? all.flatMap((i) => {
    const over = hasTry(w, w.slots[i].id) ? overRoom(input, w, i, built[i]) : null;
    return over ? [{ i, ...over }] : [];
  }) : [];
  const failedPanels = w.panels.flatMap((x, k) => (examples[k].check.status === "failed" && hasTry(w, x.id) ? [k] : []));
  if (failed.length > 0 || failedPanels.length > 0 || long.length > 0) {
    const note = [
      ...failed.map((i) => failNote(w.slots[i].id, built[i], w.slots[i])),
      ...long.map((x) => x.note),
      ...failedPanels.map((k) => failNote(w.panels[k].id, examples[k])),
    ].join("\n");
    const which = [...failed, ...long.map((x) => x.i)].sort((a, b) => a - b);
    const kept = built.flatMap((b) => (b.check.status !== "failed" && b.package ? [b.package.text] : []));
    const redoWork: PageWork = { ...w, slots: w.slots.map((x, i) => (failed.includes(i) ? redoSlot(x, (built[i].check as { reason: string }).reason) : x)) };
    const redo = await writeSlots(input, deps, redoWork, which, note, "workbook_page_redo", failedPanels.map((k) => w.panels[k]), memory, memory ? kept : []);
    which.forEach((i, k) => {
      if (redo.refused.has(w.slots[i].id)) {
        questions[i] = generated(w, i, built[i], triesOf(w, w.slots[i].id));
        return;
      }
      let fresh = redo.built[k];
      markRepeat(fresh, w.slots[i].place, memory, siblingsOf(built, built.length, i), w.number, !!w.page.extraPractice);
      fresh = rewordRepeat(input, fresh, redoWork.slots[i], memory, siblingsOf(built, built.length, i));
      const wasLong = long.find((x) => x.i === i);
      if (wasLong && (fresh.check.status === "failed" || !fresh.package || !!overRoom(input, w, i, fresh) && fresh.package.text.length >= wasLong.length)) {
        questions[i] = generated(w, i, built[i], triesOf(w, w.slots[i].id));
        return;
      }
      built[i] = fresh;
      questions[i] = generated(w, i, built[i], triesOf(w, w.slots[i].id));
    });
    failedPanels.forEach((k, j) => { if (!redo.refused.has(w.panels[k].id)) examples[k] = redo.examples[j]; });
  }
  return { questions, examples: examples.map((e) => (e.check.status === "failed" ? null : e.package)) };
}

const sound = (q: GeneratedQuestion) => q.check.status !== "failed";
const textLength = (q: GeneratedQuestion) => q.package?.text.length ?? Infinity;

function shorterNote(input: GenerateInput, w: PageWork, questions: GeneratedQuestion[], problems: FitProblem[]): string {
  const lengths = questions.flatMap((q, i) => {
    const place = w.slots[i].place;
    const room = place ? roomOf(input, place, w.day) : null;
    return q.package ? [`slot ${q.slot}: ${q.package.text.length} characters${room ? ` (room ${room.characters})` : ""}${q.package.item?.format === "written-reason" ? ", with writing lines" : ""}`] : [];
  });
  return [
    `The page did not fit its template: ${problems.map((p) => (p.question ? `question ${p.question}: ` : "") + p.reason).join("; ")}.`,
    "Write every slot again, shorter, so the page fits: keep each question's text well within its room (fewer characters than its room if you can), with no writing lines (written-reason) or tall picture on a card, and the same skill and rules.",
    `Now: ${lengths.join("; ")}.`,
  ].join(" ");
}

async function shorterRewrite(input: GenerateInput, deps: GenerateDeps, w: PageWork, previous: GeneratedQuestion[], note: string, memory: BookMemory | null): Promise<GeneratedQuestion[] | null> {
  const all = previous.map((_, i) => i);
  const open = all.filter((i) => hasTry(w, w.slots[i].id));
  if (open.length === 0) return null;
  const written = await writeSlots(input, deps, w, open, note, "workbook_page_shorter", [], memory);
  const built = new Map(open.flatMap((i, k) => (written.refused.has(w.slots[i].id) ? [] : [[i, written.built[k]] as const])));
  const chosen: GeneratedQuestion[] = [];
  for (const i of all) {
    const old = previous[i];
    const attempts = triesOf(w, w.slots[i].id);
    const before = chosen.flatMap((q, j) => (q.package && q.check.status !== "failed" ? [{ number: j + 1, package: q.package }] : []));
    const again = built.get(i);
    if (again) markRepeat(again, w.slots[i].place, memory, before, w.number, !!w.page.extraPractice);
    const fresh = again ? generated(w, i, again, attempts) : null;
    const keepOld = !fresh || (sound(old) !== sound(fresh) ? sound(old) : textLength(fresh) > textLength(old));
    let pick: GeneratedQuestion = keepOld || !fresh ? { ...old, attempts } : fresh;
    if (pick === fresh || !pick.package || pick.check.status === "failed" || !memory) {
      chosen.push(pick);
      continue;
    }
    const problem = duplicateProblem(pick.package, w.slots[i].place, null, before);
    if (problem) pick = { ...pick, check: { status: "failed", reason: problem } };
    chosen.push(pick);
  }
  return chosen;
}

const renumbered = (questions: GeneratedQuestion[]): GeneratedQuestion[] => questions.map((q, k) => ({
  ...q, number: k + 1, package: q.package ? { ...q.package, ref: { ...q.package.ref, question: k + 1 } } : null,
}));

function tallness(input: GenerateInput, w: PageWork, q: GeneratedQuestion): number {
  const p = q.package;
  if (!p) return 0;
  const place = w.slots.find((x) => x.id === q.slot)?.place;
  const perLine = (place ? roomOf(input, place, w.day)?.perLine : null) ?? 23;
  const drawn = p.item?.format === "draw" || (p.item?.checks ?? []).some((c) => c.kind === "sequence" || c.kind === "order" || c.kind === "relation" || c.kind === "pattern");
  return (p.item?.figure ? 2 : 0) + (drawn ? 2 : 0) + Math.max(0, Math.ceil(p.text.length / perLine) - 1);
}

function pairedTall(input: GenerateInput, w: PageWork, questions: GeneratedQuestion[]): GeneratedQuestion[] | null {
  if (input.plan.level > 3) return null;
  const layoutSlot = (q: GeneratedQuestion) => w.slots.find((x) => x.id === q.slot)?.layoutSlot ?? -1;
  const out: GeneratedQuestion[] = [];
  for (let i = 0; i < questions.length;) {
    let j = i;
    while (j < questions.length && layoutSlot(questions[j]) === layoutSlot(questions[i])) j++;
    const block = questions.slice(i, j);
    out.push(...(block.length >= 3 ? block.map((q, k) => ({ q, k, t: tallness(input, w, q) })).sort((a, b) => b.t - a.t || a.k - b.k).map((x) => x.q) : block));
    i = j;
  }
  return out.every((q, k) => q === questions[k]) ? null : renumbered(out);
}

function toLeaveOut(questions: GeneratedQuestion[], problems: FitProblem[]): { index: number; reason: string } | null {
  const removable = questions.map((q, index) => ({ q, index })).filter(({ q }) => q.place !== "spot-the-error" && q.part !== "spot-the-error");
  if (!removable.length) return null;
  const drills = removable.filter(({ q }) => q.part === "practice" || q.part === "remember-these" || q.part === "warm-up");
  const candidates = drills.length ? drills : removable;
  const named = problems.filter(p => p.question !== null && candidates.some(({ q }) => q.number === p.question));
  const last = named.reduce<FitProblem | null>((a, p) => (!a || p.question! > a.question! ? p : a), null);
  const chosen = last ? candidates.find(({ q }) => q.number === last.question)! : candidates.at(-1)!;
  return { index: chosen.index, reason: last?.reason ?? problems[0]?.reason ?? "the page does not fit" };
}

function omissionsWith(w: PageWork, leftOut: { slot: Slot }[]): Omission[] {
  const omissions = (w.layout?.omissions ?? []).map((o) => ({ ...o }));
  const why = (n: number) => `${n} question${n === 1 ? "" : "s"} left out: the page had no room for ${n === 1 ? "its" : "their"} text`;
  w.page.parts.forEach((part, index) => {
    const n = leftOut.filter((x) => x.slot.part === part).length;
    if (n === 0) return;
    const had = omissions.find((o) => o.part === index);
    if (had) {
      had.placed = Math.max(0, had.placed - n);
      had.reason = `${had.reason}; ${why(n)}`;
    } else {
      const placed = w.slots.filter((x) => x.part === part && x.place !== "how-do-you-know").length;
      omissions.push({ part: index, kind: part.kind, requested: placed, placed: Math.max(0, placed - n), reason: why(n) });
    }
  });
  return omissions.sort((a, b) => a.part - b.part);
}

function contentOf(input: GenerateInput, w: PageWork, questions: GeneratedQuestion[], examples: (QuestionPackage | null)[] = []): PageContent | null {
  if (!input.book || !w.layout) return null;
  const layoutSlot = (q: GeneratedQuestion) => w.slots.find((x) => x.id === q.slot)!.layoutSlot;
  const keep = w.layout.slots.flatMap((x, k) => (PANEL_SLOTS.includes(x.slot) || questions.some((q) => layoutSlot(q) === k) ? [k] : []));
  const content = withPlanned(dayPageContent({
    curriculum: input.curriculum, plan: input.plan, day: w.day, page: w.page, layout: { ...w.layout, slots: keep.map((k) => w.layout!.slots[k]) },
    child: input.book.child, workbook: input.number,
    questions: questions.map((q) => ({
      number: q.number, slot: keep.indexOf(layoutSlot(q)), package: q.package, ...(q.check.status === "failed" ? { failed: q.check.reason } : {}),
    })),
    examples: w.panels.flatMap((x, k) => (examples[k] ? [{ slot: keep.indexOf(x.layoutSlot), package: examples[k]! }] : [])),
  }), w, keep);
  if (input.itemPolicy === "approved-v1" && content.kind === "day") {
    content.blocks.forEach((block, index) => {
      const part = w.page.parts[w.layout!.slots[keep[index]]?.part];
      if (block.slot === "reminder" && !part?.skills.every(skill=>/likelihood/.test(skill))) { block.explain=undefined; block.lines=block.lines?.slice(-2); }
      if (block.slot === "spot-the-error" && block.lines) block.lines=block.lines.slice(-1);
      if (["worked-example", "watch-one", "reminder"].includes(block.slot) && part?.skills.every(skill => /likelihood/.test(skill))) {
        block.label = "Likelihood words";
        block.methods = [];
        block.figure = undefined;
        const own = w.panels.map((x, k) => (keep.indexOf(x.layoutSlot) === index ? examples[k] : null)).find(Boolean);
        const answer = own?.item?.regions.find((r) => r.kind === "choice")?.answer;
        block.lines = own && answer ? [`${own.text} Answer: [${answer}]`] : ["A stone cannot grow legs. Answer: [never]"];
        block.explain = "Never: it cannot happen. Sometimes: it may happen. Always: every time.";
        if (block.slot !== "worked-example") { block.lines.push(block.explain); block.explain = undefined; }
      }
    });
  }
  if (content.kind === "day" && w.page.compactPanel) for (const block of content.blocks) {
    if (block.slot !== "watch-one") continue;
    const line = (block.lines ?? []).find((l) => /\[[^\]]+\]/.test(l)) ?? block.lines?.[0];
    const question = block.lines?.[0];
    const lines = line ? [line] : [];
    const angleExample = examples.some(e => e?.skill.skills.includes("6.13-classify-angles") && e.text === question);
    if (line && question && question !== line && (angleExample || /\[[^\]\d]*[a-z][^\]\d]*\]/i.test(line))) lines.unshift(question);
    Object.assign(block, { slot: "reminder", label: "Remember", lines, methods: [], explain: undefined, figure: undefined });
  }
  if (content.kind === "day") {
    content.extraGap = w.page.extraGap ?? 0;
    content.consistentLayout = input.itemPolicy === "approved-v1";
    content.fillingComplete = w.page.fillingComplete;
    if (w.page.timeLimited) content.timeLimited = true;
    if (w.page.atMaximum) content.atMaximum = true;
    const circleLine = choiceInstruction(questions);
    if (["practice", "practice-2", "remember-these", "remember-these-mixed-set", "new-idea"].includes(w.page.type)) {
      const parts = practiceInstruction(questions, input.plan.level, circleLine);
      if (parts.length) content.subtitle = parts.join(" ");
    } else if (choiceAddOn(questions) && !isWarmUpPage(content) && !/\bcircle\b/i.test(content.subtitle ?? "")) content.subtitle = `${content.subtitle ? `${content.subtitle.replace(/\s*$/, "")} ` : ""}${choiceAddOn(questions)}`;
    if (w.page.extraPractice) Object.assign(content, { extraPractice: true, title: "Extra practice", subtitle: `Answer questions from this workbook.${choiceAddOn(questions) ? ` ${choiceAddOn(questions)}` : ""}` });
  }
  if (content.kind === "day" && !isWarmUpPage(content) && questions.some(q => q.package && (questionWorkSpace(q.package, q.place) > 0 || q.package.item?.regions.some(r => r.kind === "work")))) {
    content.subtitle = choicePageInstruction(questions) ?? answerInstruction(questions);
  }
  return content;
}

const fitPage = (w: PageWork, qrToken: string, questions: GeneratedQuestion[], content: PageContent | null): DraftPage => ({
  number: w.number,
  dayLabel: `Day ${w.day}`,
  type: w.page.type,
  qrToken,
  questions: questions.filter((q) => q.package).map((q) => ({ number: q.number, package: q.package! })),
  ...(content ? { content } : {}),
});

export async function runWorkbookPool<T>(items: T[], limit: number, run: (item: T) => Promise<void>, stop: () => boolean): Promise<void> {
  let next = 0;
  let failure: { error: unknown } | null = null;
  const worker = async () => {
    while (!failure && next < items.length && !stop()) {
      try {
        await run(items[next++]);
      } catch (error) {
        failure ??= { error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  if (failure) throw (failure as { error: unknown }).error;
}

export function workbookCapacityPlan(curriculum: Curriculum, plan: WorkbookPlan): WorkbookPlan {
  const taught = new Set<string>();
  return { ...plan, days: plan.days.map(day => ({ ...day, pages: day.pages.map(page => {
    page = { ...page, parts: page.parts.map(p => {
      const part = p.kind === "remember-these" && taught.size ? { ...p, skills: [...new Set([...p.skills, ...taught])] } : p;
      return { ...part, ...(part.reviewSteps ? { reviewSteps: part.reviewSteps.map(r => ({ ...r, step: reviewMasteryStep(curriculum, plan.level, r.skill) ?? r.step })) } : {}) };
    }) };
    if (page.capacity) return page;
    const layout = layoutDayPage(curriculum, plan, day.day, page);
    const friday = page.parts.findIndex(p => p.kind === "friday-5");
    if (friday >= 0) {
      const at = layout.slots.find(s => s.slot === "friday-5");
      if (at) at.items = 5; else layout.slots.push({ slot: "friday-5", part: friday, items: 5 });
    }
    if(page.type === "unit-b") for(const s of layout.slots) if(s.slot === "worked-example") s.slot="reminder";
    const reduced = plan.level >= 19;
    const target = (n: number) => reduced ? Math.ceil(n * .75) : n;
    const has = (name: SlotName) => layout.slots.some(s => s.slot === name);
    for (const s of layout.slots) {
      if(page.type === "remember-these" && s.slot === "picture-stories") s.slot="unit-b-practice";
      if (s.slot === "remember-these") s.items = ["word-problems","challenge","unit-b","new-idea"].includes(page.type) ? 0 : target(friday >= 0 ? 4 : has("mixed-set") ? 4 : 8);
      if (s.slot === "now-you") {
        const step = page.parts[s.part].step;
        s.items = target(page.type === "new-idea" && step?.skill === "3.1-estimate-quantity" && [2, 3].includes(step.step) ? 4 : 3);
      }
      if (s.slot === "finish-these") s.items = target(2);
      if (s.slot === "on-your-own") s.items = target(6);
      if (s.slot === "practice-row") s.items = target(8);
      if (s.slot === "word-problems") s.items = target(3);
      if (s.slot === "unit-b-practice" && page.type !== "remember-these") s.items = target(6);
      if (s.slot === "mixed-set") s.items = target(4);
      if (s.slot === "spot-the-error" && page.parts[s.part]?.skills.every(skill => /likelihood/.test(skill))) { s.slot = "unit-b-practice"; s.items = 1; }
      if (s.slot === "challenge") s.items = target(3);
      if (s.slot === "show-what-you-know") s.items = target(6);
    }
    const rows = layout.slots.filter(s => s.slot === "practice-row");
    if (rows.length > 1) rows.forEach((s, k) => { s.items = Math.floor(target(8) / rows.length) + (k < target(8) % rows.length ? 1 : 0); });
    if (page.type === "unit-b") {
      const practice=layout.slots.find(s=>s.slot==="unit-b-practice");
      if(practice) practice.items=Math.max(1,target(6)-layout.slots.filter(s=>s!==practice && !PANEL_SLOTS.includes(s.slot)).reduce((n,s)=>n+s.items,0));
    }
    if (page.type === "remember-these" && friday < 0) {
      const other=layout.slots.filter(s=>s.slot!=="remember-these" && !PANEL_SLOTS.includes(s.slot)).reduce((n,s)=>n+s.items,0);
      const reviews=layout.slots.filter(s=>s.slot==="remember-these");
      if(reviews.length) { reviews[0].items=target(Math.max(4,8-other)); for(const s of reviews.slice(1)) s.items=0; }
    }
    if (page.type === "new-idea" && !layout.slots.some(s=>s.slot==="now-you")) {
      const part=page.parts.findIndex(p=>p.kind==="new-idea");
      if(part>=0) layout.slots.push({slot:"now-you",part,items:3});
    }
    for(const p of page.parts) if(p.step && p.unit === "A") for(const skill of p.skills) taught.add(skill);
    const parts = page.parts.map((part, i) => ({ ...part, items: layout.slots.filter(s => s.part === i && s.slot !== "how-do-you-know").reduce((n,s) => n + s.items, 0) + (part.kind === "practice" ? part.faded?.watch ?? 0 : 0) }));
    const likelihood = layout.slots.filter(s => s.slot !== "challenge" && !PANEL_SLOTS.includes(s.slot) && parts[s.part].skills.every(skill => /likelihood/.test(skill)));
    if (likelihood.reduce((n,s) => n+s.items,0) >= 3) {
      const review = day.pages.flatMap(p => p.parts).find(p => p.unit === "A" && p.skills.length);
      if (review) {
        let room = Math.floor(likelihood.reduce((n,s)=>n+s.items,0)/2);
        const budget = room;
        for (const s of likelihood) { s.items = Math.min(s.items, room); room -= s.items; }
        const items = budget - room;
        parts.push({ ...review, kind: "remember-these", unit: null, step: null, items, faded: undefined, methods: undefined, hints: true });
        layout.slots.push({ slot: "remember-these", part: parts.length - 1, items });
        for (const s of likelihood) parts[s.part].items = layout.slots.filter(x => x.part === s.part).reduce((n,x) => n+x.items,0);
      }
    }
    return { ...page, parts, capacity: layout.slots };
  }) })) };
}

function layOut(input: GenerateInput) {
  if (input.itemPolicy === "approved-v1") input = { ...input, plan: workbookCapacityPlan(input.curriculum, input.plan) };
  const work: PageWork[] = [];
  let number = 2;
  for (const day of input.plan.days) {
    for (const page of day.pages) {
      const layout = input.book ? layoutDayPage(input.curriculum, input.plan, day.day, page) : null;
      const panels = (layout?.slots ?? []).flatMap((x, k): Panel[] => {
        const part = page.parts[x.part];
        const skill = part?.step?.skill ?? part?.skills[0];
        return PANEL_SLOTS.includes(x.slot) && skill ? [{ id: `e${k + 1}`, layoutSlot: k, place: x.slot, skill }] : [];
      });
      work.push({
        number: ++number, day: day.day, page, layout, slots: layout ? layoutSlots(page, layout) : slotsOf(page), panels,
        tries: { used: new Map(), max: Infinity }, calls: { next: 0, kept: new Map() }, solves: new Map(),
      });
    }
  }
  if (input.itemPolicy === "approved-v1" && input.book) {
    const count = Math.ceil((number + 1) / 4) * 4 - number;
    const last = input.plan.days.at(-1)!;
    const main = [...new Set(input.plan.days.flatMap(d => d.pages.flatMap(p => p.parts.filter(p => p.step && p.unit === "A").flatMap(p => p.skills))))];
    const practised=[...new Set(input.plan.days.flatMap(d=>d.pages.flatMap(p=>p.parts.flatMap(p=>p.skills))))];
    const covered=main.filter(s=>approvedQuestionTypes(s).length);
    const taught=[...new Set([...covered,...practised.filter(s=>approvedQuestionTypes(s).length)])];
    const extras = input.plan.extraPractice ?? Array.from({ length: count }, (_, i): PlannedPage => ({
      ...last.pages[0], number: last.pages.length + i + 1, type: "remember-these", extraPractice: true,
      parts: [{ kind: "remember-these", unit: null, step: null, skills: taught.length ? taught : last.pages[0].parts[0].skills, items: input.plan.level >= 19 ? 6 : 8, hints: false,
        ...(input.plan.newSteps.length ? { reviewSteps: input.plan.newSteps.map(s => ({ skill: s.skill, step: s.step })) } : {}) }],
      capacity: [{ slot: "remember-these", part: 0, items: input.plan.level >= 19 ? 6 : 8 }],
    }));
    for (const page of extras) {
      const layout = layoutDayPage(input.curriculum, input.plan, last.day, page);
      work.push({ number: ++number, day: last.day, page, layout, slots: layoutSlots(page, layout), panels: [],
        tries: { used: new Map(), max: Infinity }, calls: { next: 0, kept: new Map() }, solves: new Map() });
    }
  }
  if (input.book) planBook(input, work);
  if (input.itemPolicy === "approved-v1") {
    const used = new Map<string, number>(), frames = new Set<string>();
    const usedAt = new Map<string, number>();
    const byDay = <T,>() => { const m = new Map<number, Map<string, T>>(); return (day: number) => { if (!m.has(day)) m.set(day, new Map()); return m.get(day)!; }; };
    const framesOf = byDay<number>();
    const challengeOf = byDay<number>();
    const reservedOf = byDay<number>();
    const templatesOf = byDay<number>();
    const sizeOf = itemSize;
    const truthOf = (c: ItemPlan): string | null => {
      if (c.template?.format !== "true-false") return null;
      const answer = c.template.answer.toLowerCase();
      return ["true", "yes"].includes(answer) ? "true" : ["false", "no"].includes(answer) ? "false" : null;
    };
    const first = (w: PageWork) => w.page.type === "challenge" || input.plan.level === 4 && w.page.type === "show-what-you-know" ? 0 : w.page.type === "word-problems" ? 1
      : input.plan.level === 4 && w.page.type === "new-idea" ? 2 : 3;
    const planning = work.map((w, i) => ({ w, i })).sort((a, b) => first(a.w) - first(b.w) || (first(a.w) === 0 ? b.i - a.i : a.i - b.i)).map(x => x.w);
    for (const w of work) for (const panel of w.panels) {
      const saved = w.page.panelAttempts?.[panel.id];
      if (saved !== undefined) {
        panel.attempt = saved;
        const c = contractFor(input, w, panelSlot(w, panel), saved);
        const pkg = c ? contractPackage(input, w, c) : null;
        if (pkg) used.set(taskIdentity(pkg), 2);
        continue;
      }
      for (let attempt = 0; attempt < 64; attempt++) {
        const c = contractFor(input, w, panelSlot(w, panel), attempt);
        const pkg = c ? contractPackage(input, w, c) : null;
        if (!pkg) { if (attempt === 0) break; continue; }
        if (!workableExample(pkg) && attempt < 63) continue;
        const key = taskIdentity(pkg);
        if (used.has(key)) continue;
        panel.attempt = attempt;
        used.set(key, 2);
        break;
      }
    }
    const cardFrames = new Map<string, CardFrameUse[]>();
    const cardUse = (w: PageWork, slot: Slot, p: QuestionPackage): CardFrameUse => ({ day: w.day, challenge: slot.place === "challenge", numbers: cardNumbers(p) });
    const cardPlace = (slot: Slot) => slot.place === "challenge" || slot.place === "show-what-you-know";
    const interesting = interestWords(input.plan).things.length > 0;
    const personalSpots = childSamMistakes(input.plan).length > 0;
    const spotTaken = new Set<number>();
    const interest = { eligible: 0, named: 0 };
    const storyShare = input.plan.personal?.hasAssessment ? input.plan.personal.adjustments.storyShare : null;
    for (const w of planning) {
      let pageStoryCount = 0;
      const storyCap = storyShare === null ? Infinity : Math.max(1, Math.floor(storyShare * w.slots.filter((x) => x.place && x.place !== "warm-up" && !STORY_CHECK_PLACES.has(x.place)).length));
      const pageOps = new Set<string>();
      const pageTexts = new Set<string>();
      const pageStems = new Map<string, number>();
      const pageKinds = new Set<string>();
      const pageStories = new Set<string>();
      const pageStoryKinds = new Set<string>();
      const pageTypes = new Map<string, number>();
      const partTypes = new Map<string, number>();
      const truthCounts = new Map<string, number>();
      const pageTemplates = new Map<string, number>();
      const templateKey = (c: ItemPlan) => c.template ? `${c.template.skill}#${c.template.step}.${c.template.index}` : null;
      const kindKey = (c: ItemPlan) => templateKey(c);
      const pageForms = new Set<string>(), pageFrames = new Set<string>();
      const dayFrames = framesOf(w.day), dayChallenge = challengeOf(w.day), dayReserved = reservedOf(w.day), dayTemplates = templatesOf(w.day);
      const order = [...w.slots.keys()].sort((a, b) => Number(!NUMBER_PLACES.has(w.slots[a].place ?? "")) - Number(!NUMBER_PLACES.has(w.slots[b].place ?? "")) || a - b);
      for (const [index, slot] of order.map((i, k) => [k, w.slots[i]] as const)) {
        const skill = slot.aim && FLUENCY_PLACES.has(slot.place ?? "warm-up") ? slot.aim.skill : slot.part.skills[((Number(slot.id.split(".")[1]) || 1) - 1) % slot.part.skills.length];
        const challengeSkill = input.plan.days.find(d=>d.day===w.day)?.pages.flatMap(p=>p.parts.filter(p=>p.unit==="A").flatMap(p=>p.skills)).find(s=>/^1\.1-(?:count|read-write|number-line)/.test(s));
        if (slot.fact && !w.page.existingSlots) { slot.existing = true; slot.contract = null; continue; }
        if (slot.place === "spot-the-error" && !w.page.extraPractice && personalSpots && !spotTaken.has(w.day)) slot.personalSpot = true;
        if (interesting && slot.place !== "warm-up") slot.interest = interest.named < INTEREST_SHARE.target * (interest.eligible + 1);
        const templated = !w.page.existingSlots && [0, 1, 2, 3, 6, 12, 128].some((k) => !!templateContractFor(input, w, { ...slot, contract: undefined }, k));
        const mixedBuilder = !!input.plan.personal?.hasAssessment && slot.place === "mixed-set" && slot.part.skills.some((s) => approvedQuestionTypes(s).some((t) => !["places", "order", "count", "relation", "likelihood"].includes(t)));
        slot.existing = w.page.existingSlots ? w.page.existingSlots.includes(slot.id) : templated || mixedBuilder ? false : slot.place === "challenge" ? !challengeSkill : !approvedQuestionTypes(skill).length;
        if (slot.existing) {
          slot.contract = null;
          if (slot.personalSpot) spotTaken.add(w.day);
          const range = skillRange(input.curriculum, input.plan.level, skill);
          const d = { ...dayDifficulty(input.plan.level, difficultyDay(input.plan, w.day)), helpLevel: daySchedule(input.plan, w.day).helpLevel };
          const cap = Math.min(d.numberRange.max, Math.max(5,Math.ceil(range.max*d.rangeFraction)));
          if (slot.planned && (slot.planned.use?.some(n=>n>cap) || (slot.planned.use?.reduce((a,b)=>a+b,0) ?? 0)>cap || d.helpLevel!=="pictures" && slot.planned.does?.figure)) slot.planned={...slot.planned,use:null,spare:null,say:null,spareSay:null,does:null,spareDoes:null};
          continue;
        }
        if (w.page.itemContracts && Object.hasOwn(w.page.itemContracts, slot.id)) {
          slot.contract = structuredClone(w.page.itemContracts[slot.id]);
          if (slot.place === "challenge" && slot.contract) slot.part = { ...slot.part, skills: [slot.contract.item.skill] };
          continue;
        }
        const left = order.slice(index).map(i => w.slots[i]).filter(x => x.place !== "warm-up" && !x.existing).length;
        const needForm = slot.place !== "warm-up" && pageForms.size < 3 && pageForms.size + left <= 3;
        let best: { c: ItemPlan; p: QuestionPackage; key: string; op: string; type: string; frame: string | null; sentence: string | null } | null = null;
        const builder = templated && slot.place !== "challenge" && slot.place !== "warm-up" ? slot.part.step?.skill ?? skill : null;
        const practicePart = slot.place === "remember-these" ? w.slots.find((s) => s.part !== slot.part && s.part.step && ["on-your-own", "finish-these", "practice-row"].includes(s.place ?? ""))?.part : undefined;
        const passes: { strict: boolean; override?: string; borrow?: boolean }[] = [{ strict: true }, ...(builder && needForm ? [{ strict: true, override: builder }] : []), { strict: false }, ...(builder ? [{ strict: false, override: builder }] : []), ...(practicePart ? [{ strict: false, borrow: true }] : [])];
        for (const { strict, override, borrow } of passes) {
          if (borrow && practicePart) slot.part = practicePart;
          for (let candidate = 0; candidate < (strict ? 512 : 1024) && !best; candidate++) {
            if (borrow && candidate >= 512) break;
            const c = contractFor(input, w, slot, borrow ? LATE_ATTEMPT + candidate : candidate, override);
            if (!c) continue;
            const frame = !c.template && (c.source === "story" || c.type === "likelihood") ? storyFrame(c.item.text) : null;
            if (frame && frames.has(frame)) continue;
            const built = buildPlannedItem(c, c.item, { id: "capacity", workbookId: input.workbookId, page: w.number, question: 1, level: input.plan.level, skills: [c.item.skill] });
            const p = built.package;
            if (!p || built.check.status === "failed" || dayProblem(input, p, w.day,slot.place ?? "")) continue;
            if (strict && candidate < 256 && slot.place && STORY_CHECK_PLACES.has(slot.place) && shortStories(input.plan, w.day) && wordsIn(p.text) > SHORT_STORY_WORDS) continue;
            if (strict && candidate < 64 && slot.interest && interestEligible(input.curriculum, c) && !printsInterest(input.plan, p.text)) continue;
            if (strict && slot.place && !STORY_CHECK_PLACES.has(slot.place) && !STEP_STORY_PLACES.has(slot.place) && isNumberStory(p.text) && pageStoryCount >= storyCap) continue;
            const key = slot.place === "warm-up" ? JSON.stringify(["warm-up", c.item.text, c.item.operation]) : taskIdentity(p);
            const op = c.item.operation ? JSON.stringify(c.item.operation) : key;
            const type = c.template ? printedForm(p) : ["word-problems","challenge"].includes(w.page.type) && c.source === "story" ? storyFrame(c.item.text) : p ? taskType(p) : c.type;
            const fewChallenge = w.page.type === "challenge" && slot.place === "challenge" && (c.template?.challengeTemplates ?? 3) < 3;
            if (w.slots.length >= 3 && !fewChallenge && slot.place !== "warm-up" && (pageTypes.get(type) ?? 0) >= Math.ceil(w.slots.length / 2)) continue;
            const partSlots = w.slots.filter((x) => x.part === slot.part && x.place !== "warm-up").length;
            if (partSlots >= 4 && !fewChallenge && (partTypes.get(`${slot.layoutSlot}|${type}`) ?? 0) >= Math.ceil(partSlots / 2)) continue;
            const truth = truthOf(c);
            if (strict && truth && ["true", "false"].includes(truth) && (truthCounts.get(truth) ?? 0) > (truthCounts.get(truth === "true" ? "false" : "true") ?? 0)) continue;
            const tk = templateKey(c);
            const kk = kindKey(c);
            const topReview = slot.place === "show-what-you-know" || slot.place === "level-test";
            if (kk && slot.place !== "challenge" && !topReview && dayChallenge.has(kk) && sizeOf(c) >= dayChallenge.get(kk)!) continue;
            if (tk && c.template?.reserved && slot.place !== "challenge" && !topReview && (dayReserved.get(tk) ?? 0) >= 3) continue;
            const ownTemplate = !!c.template && !!slot.part.step && c.template.skill === slot.part.step.skill && c.template.step === slot.part.step.step;
            if (tk && strict && slot.place !== "challenge" && slot.place !== "warm-up" && (dayTemplates.get(tk) ?? 0) >= (ownTemplate ? 8 : 4)) continue;
            if (tk && slot.place === "challenge" && (c.template?.challengeTemplates ?? 3) >= 3 && (pageTemplates.get(tk) ?? 0) >= 1) continue;
            if (tooEasyStory(input, slot, c, p)) continue;
            if (strict && slot.place === "challenge" && w.page.type === "challenge" && (pageKinds.has(printedForm(p).split(":")[0]) || candidate >= 256)) continue;
            if (notAStory(input, slot, c, p, w.page.type)) continue;
            if (cardPlace(slot) && cardFrame(p) && cardFrameProblem(cardFrames.get(cardFrame(p)!) ?? [], cardUse(w, slot, p))) continue;
            if (slot.place === "challenge" && w.page.type === "challenge" && c.template && slot.part.step && `${c.template.skill}#${c.template.step}` !== `${slot.part.step.skill}#${slot.part.step.step}`) continue;
            if (tk && slot.place !== "challenge" && slot.place !== "warm-up" && (pageTemplates.get(tk) ?? 0) >= 2) continue;
            const storyKey = c.template ? templateWords(input, c) : null;
            if (storyKey && strict && slot.place && STEP_STORY_PLACES.has(slot.place) && slot.place !== "challenge" && pageStories.has(storyKey)) continue;
            const kind = slot.place === "word-problems" || slot.place === "solve-it-two-ways" && w.page.type === "word-problems" ? storyKind(p.text) : null;
            if (kind && pageStoryKinds.has(kind) && (strict || candidate < 768)) continue;
            const limit = slot.place === "warm-up" || c.source === "explain" ? Infinity : 1;
            const spaced = (used.get(key) ?? 0) === 1 && extraPracticeRepeats(input.plan.level, !!w.page.extraPractice, usedAt.get(key) ?? w.number, w.number);
            if ((used.get(key) ?? 0) >= limit && !spaced || pageOps.has(op) || pageTexts.has(p.text)) continue;
            const sentence = slot.place === "warm-up" || c.source === "explain" ? null : sentenceFrameOf(p);
            if (sentence && (pageFrames.has(sentence) || (dayFrames.get(sentence) ?? 0) >= 2)) continue;
            const stem = slot.place === "warm-up" || c.source === "explain" || NUMBER_PLACES.has(slot.place ?? "") ? null : stemOf(p);
            if (stem && (pageStems.get(stem) ?? 0) >= 2) continue;
            if (strict && needForm && !fewChallenge && pageForms.has(printedForm(p))) continue;
                      best = { c, p, key, op, type, frame, sentence };
          }
          if (best) break;
        }
        if (best) {
          if (slot.place && !STORY_CHECK_PLACES.has(slot.place) && !STEP_STORY_PLACES.has(slot.place) && isNumberStory(best.p.text)) pageStoryCount++;
          if (interesting && interestEligible(input.curriculum, best.c)) { interest.eligible++; if (printsInterest(input.plan, best.p.text)) interest.named++; }
          const truth = truthOf(best.c);
          if (truth) {
            truthCounts.set(truth, (truthCounts.get(truth) ?? 0) + 1);
          }
          used.set(best.key, (used.get(best.key) ?? 0) + 1); if (!usedAt.has(best.key)) usedAt.set(best.key, w.number); pageOps.add(best.op); pageTexts.add(best.p.text);
          if (cardPlace(slot) && cardFrame(best.p)) cardFrames.set(cardFrame(best.p)!, [...(cardFrames.get(cardFrame(best.p)!) ?? []), cardUse(w, slot, best.p)]);
          if (slot.place === "challenge") pageKinds.add(printedForm(best.p).split(":")[0]);
          if (best.c.template && slot.place && STEP_STORY_PLACES.has(slot.place)) pageStories.add(templateWords(input, best.c));
          if ((slot.place === "word-problems" || slot.place === "solve-it-two-ways" && w.page.type === "word-problems") && storyKind(best.p.text)) pageStoryKinds.add(storyKind(best.p.text)!);
          const bestStem = slot.place === "warm-up" || best.c.source === "explain" || NUMBER_PLACES.has(slot.place ?? "") ? null : stemOf(best.p);
          if (bestStem) pageStems.set(bestStem, (pageStems.get(bestStem) ?? 0) + 1); pageTypes.set(best.type, (pageTypes.get(best.type) ?? 0) + 1); partTypes.set(`${slot.layoutSlot}|${best.type}`, (partTypes.get(`${slot.layoutSlot}|${best.type}`) ?? 0) + 1);
          const tk = templateKey(best.c);
          if (tk && !NUMBER_PLACES.has(slot.place ?? "")) pageTemplates.set(tk, (pageTemplates.get(tk) ?? 0) + 1);
          if (tk && slot.place !== "challenge" && slot.place !== "warm-up") dayTemplates.set(tk, (dayTemplates.get(tk) ?? 0) + 1);
          const kk = kindKey(best.c);
          if (tk && best.c.template?.reserved && slot.place !== "challenge") dayReserved.set(tk, (dayReserved.get(tk) ?? 0) + 1);
          if (kk && slot.place === "challenge") dayChallenge.set(kk, Math.min(dayChallenge.get(kk) ?? Infinity, sizeOf(best.c)));
          if (best.frame) frames.add(best.frame);
          if (slot.place !== "warm-up") pageForms.add(printedForm(best.p));
          if (best.sentence && !pageFrames.has(best.sentence)) { pageFrames.add(best.sentence); dayFrames.set(best.sentence, (dayFrames.get(best.sentence) ?? 0) + 1); }
        }
        if (!best && mixedBuilder) { slot.existing = true; slot.contract = null; continue; }
        if (slot.personalSpot) {
          const t = best?.c.template;
          const pkg = best && !t ? contractPackage(input, w, best.c) : null;
          const shows = t ? t.kind === "spot" && t.shown !== undefined && templateSpotShown(input.curriculum, input.plan, t.skill, t.step, best!.c.item.text) === Number(t.shown)
            : !!pkg?.operation && childSamMistakes(input.plan).some((m) => samAnswer(pkg.operation!, m) !== null);
          if (shows) spotTaken.add(w.day);
          else slot.personalSpot = false;
        }
        slot.contract = best?.c ?? null;
        if (best && slot.place === "challenge") slot.part = { ...slot.part, skills: [best.c.item.skill] };
      }
    }
  }
  const backCover = number + 1;
  return { work, backCover, total: input.itemPolicy === "approved-v1" && input.book ? number : Math.ceil(backCover / 4) * 4 };
}

export function bookOutline(input: GenerateInput): string {
  const { work, total } = layOut(input.book ? { ...input, book: { child: "" } } : input);
  // External (PostgreSQL jsonb): does not preserve object key order, so canonicalize before hashing or comparing.
  return digestOf(canonical({
    number: input.number, level: input.plan.level, total, laidOut: !!input.book, ...(input.itemPolicy === "approved-v1" ? { itemPipeline: { version: 6, examples: ITEM_EXAMPLES, compactExamples: COMPACT_STORY_FRAMES } } : {}),
    pages: work.map((w) => pageOutline(input, w)),
  }));
}

function pageOutline(input: GenerateInput, w: PageWork) {
  return {
    number: w.number, day: w.day, page: w.page.number, type: w.page.type, layout: w.layout, panels: w.panels,
    slots: w.slots.map((x) => ({
      id: x.id, part: x.part.kind, skills: x.part.skills, place: x.place, layoutSlot: x.layoutSlot, aim: x.aim ?? null,
      room: x.place ? roomOf(input, x.place, w.day) ?? null : null, planned: x.planned ?? null, ...(input.itemPolicy === "approved-v1" ? { contract: contractFor(input, w, x), existing: !!x.existing } : {}),
    })),
  };
}

export interface FirstPages {
  lesson: number;
  practice: [number, number];
}

const FIRST_PRACTICE: ReadonlySet<string> = new Set(["practice", "practice-2"]);

export function firstPagesOf(input: GenerateInput): FirstPages | null {
  const { work } = layOut(input);
  const taught = (w: PageWork) => w.page.parts.find((p) => p.unit === "A" && p.step)?.step?.skill ?? null;
  const lesson = work.find((w) => w.page.type === "new-idea" && !w.page.extraPractice && w.slots.length > 0);
  if (!lesson) return null;
  const skill = taught(lesson);
  if (!skill) return null;
  const practice = work.filter((w) => w.day === lesson.day && w.number > lesson.number && !w.page.extraPractice && w.slots.length > 0
    && FIRST_PRACTICE.has(w.page.type) && taught(w) === skill).slice(0, 2);
  return practice.length === 2 ? { lesson: lesson.number, practice: [practice[0].number, practice[1].number] } : null;
}

export function pagesDigest(input: GenerateInput, numbers: readonly number[]): string {
  const { work } = layOut(input.book ? { ...input, book: { child: "" } } : input);
  const byNumber = new Map(work.map((w) => [w.number, w]));
  const coverOf = (type: "cover" | "how-plan") => input.book
    ? bookPageContent({ curriculum: input.curriculum, plan: input.plan, child: input.book.child, workbook: input.number, type, number: type === "cover" ? 1 : 2 })
    : null;
  const how = coverOf("how-plan");
  const cover = coverOf("cover");
  return digestOf(canonical({
    workbookId: input.workbookId, number: input.number, level: input.plan.level, itemPolicy: input.itemPolicy ?? null,
    cover: cover && cover.kind === "cover" ? { ...cover, minutes: null } : null,
    topics: how && how.kind === "how-plan" ? [...new Set(how.rows.map((r) => r.topic))].slice(0, 3) : [],
    pages: [...numbers].sort((a, b) => a - b).map((n) => {
      const w = byNumber.get(n);
      return w ? pageOutline(input, w) : null;
    }),
  }));
}

function keptPageProblem(input: GenerateInput, w: PageWork | undefined, p: GeneratedPage): string | null {
  if (!w) return `kept page ${p.number} is not a day page of the plan`;
  if (p.day !== (w.page.extraPractice ? null : w.day) || p.pageOfDay !== (w.page.extraPractice ? null : w.page.number) || p.type !== w.page.type) {
    return `kept page ${p.number} is day ${p.day}, page ${p.pageOfDay} (${p.type}); the plan has day ${w.day}, page ${w.page.number} (${w.page.type}) there`;
  }
  const ids = new Set(w.slots.map((x) => x.id));
  const stray = [...p.questions.map((q) => q.slot), ...(p.leftOut ?? []).map((x) => x.slot)].find((id) => !ids.has(id));
  if (stray) return `kept page ${p.number} has slot ${stray}, which the plan's page does not have`;
  if (!!input.book !== !!p.content) return `kept page ${p.number} ${p.content ? "is" : "is not"} laid out, and the plan's book ${input.book ? "is" : "is not"}`;
  const id = (p.content as { id?: string } | undefined)?.id;
  if (input.book && id !== undefined && !id.startsWith(pageId(input.book.child, input.number, ""))) return `kept page ${p.number} was made for another name or workbook number`;
  return null;
}

const DAY_MINUTES_FILL = 32.3;
const DAY_MINUTES_FILL_ESTIMATED = 31.5;
const DAY_MINUTES_REVIEW = 32.8;
const DAY_MINUTES_MOST = 33.3;
const HOLE_ROUNDS = 12;

function minimumFor(w: PageWork, level: number): number {
  const working = w.slots.some(s => s.place !== "warm-up" && !NUMBER_PLACES.has(s.place ?? "") && plannedWorkHeight(s.contract, level) > 0);
  const minimum = pageMinimum(w.slots.every(s => s.place === "mini-test") ? "mini-test" : w.page.type, level, !!w.page.extraPractice, working, w.slots.filter(s => NUMBER_PLACES.has(s.place ?? "")).length);
  const paired = w.page.type === "new-idea" && w.slots.some(s => s.place === "now-you" && s.part.step?.skill === "3.1-estimate-quantity" && [2, 3].includes(s.part.step.step));
  return paired ? Math.max(4, minimum) : minimum;
}

const DROP_PLACES: ReadonlySet<string> = new Set(["remember-these", "on-your-own", "finish-these", "practice-row", "unit-b-practice", "now-you", "word-problems", "challenge", "picture-stories", "show-what-you-know", "mixed-set", "math-in-the-world"]);

const droppable = (w: PageWork, level = 0) => {
  if (w.page.type === "warm-up") return w.slots.filter((s) => s.place === "warm-up").length > minimumFor(w, level) ? easiestWarmUpSlot(w.slots) : undefined;
  const storyTwoWays = twoWaysCountsAsStory(level, w.page.type);
  const counted = w.slots.reduce((n, s) => n + (s.place === "how-do-you-know" || s.place === "warm-up" || NUMBER_PLACES.has(s.place ?? "") && !(storyTwoWays && s.place === "solve-it-two-ways") ? 0 : 1), 0);
  if (counted <= minimumFor(w, level)) return undefined;
  const weight = (s: Slot) => NUMBER_PLACES.has(s.place ?? "") ? 0 : 1;
  const floor = minimumFor(w, level);
  const can = (s: Slot) => (s.contract?.template || s.existing || !s.contract) && DROP_PLACES.has(s.place ?? "") && s.place !== "challenge"
    && (w.slots.filter(x => x.layoutSlot === s.layoutSlot).length > 1 || counted - weight(s) >= floor);
  const kind = (s: Slot) => s.contract?.template ? `${s.contract.template.kind}:${s.contract.template.format}` : "";
  const most = (s: Slot) => w.slots.filter(x => x.place !== "warm-up" && kind(x) === kind(s)).length;
  const templated = w.slots.filter(s => can(s) && !!s.contract?.template);
  const pick = templated.reduce<Slot | undefined>((best, s) => !best || most(s) >= most(best) ? s : best, undefined);
  return w.slots.findLast(s => can(s) && !s.contract && !s.existing) ?? pick ?? w.slots.findLast(can);
};

const unwrittenPackages = new WeakMap<Slot, QuestionPackage | null>();

function plannedDayMinutes(input: GenerateInput, work: PageWork[], day: number): number {
  const pages = work.filter((p) => p.day === day && !p.page.extraPractice);
  let others = 0;
  const packages = pages.flatMap((p) => p.slots.flatMap((s, i) => {
    if (!s.contract && s.existing && !unwrittenPackages.has(s)) unwrittenPackages.set(s, standIn(input, p, s, i).package);
    const pkg = s.contract ? contractPackage(input, p, s.contract) : unwrittenPackages.get(s);
    if (pkg) return [pkg];
    others++;
    return [];
  }));
  const panels = pages.reduce((n, p) => n + p.panels.length, 0);
  const worded = pages.reduce((n, p) => n + p.slots.filter((s) => s.contract?.source === "story").length, 0) * .15;
  const asked = packages.reduce((n, pkg) => n + questionMinutes({ package: pkg } as GeneratedQuestion), 0) + others * .3 + worded;
  return Math.max(asked + pages.length * .35, estimatedDayMinutes(packages, panels) + others * .3 + worded);
}

function standIn(input: GenerateInput, w: PageWork, s: Slot, i: number): BuiltQuestion {
  const room = s.place ? roomOf(input, s.place, w.day)?.characters ?? 40 : 40;
  const format = s.place === "spot-the-error" ? "spot-the-error" : s.place === "mixed-set" ? "tick-and-number" : s.place === "solve-it-two-ways" ? "two-ways"
    : s.place === "how-do-you-know" ? "written-reason" : s.place && STORY_PLACES.has(s.place) ? "show-work" : "write-number";
  const story = "Mia has 12 shells. She finds 34 more. How many shells does Mia have now?";
  const core = format === "written-reason" ? "How do you know?" : format !== "spot-the-error" && room >= story.length ? story : room >= 44 && format !== "spot-the-error" ? "Mia has 12. She gets 34 more. How many now?" : "12 + 34 = ?";
  const pad = "On a sunny day at the beach by the old pier, ";
  let text = core;
  while (core === story && text.length + pad.length <= room) text = pad + text;
  const op = { kind: "add", operands: [itemNumber(12), itemNumber(34)], expression: null, unit: null, denominator: null, values: [] };
  const raw = {
    slot: s.id, skill: s.part.skills[0], difficulty: 2, text, format, figure: null, numbers: [], places: null, direction: null, sequence: null, pattern: null, relation: null, figureShows: null, name: null, thing: null,
    operation: format === "written-reason" ? null : op, easier: format === "written-reason" ? null : { text: "1 + 2 = ?", operation: { ...op, operands: [itemNumber(1), itemNumber(2)] } },
    wrongAnswers: format === "written-reason" ? [] : [{ value: itemNumber(format === "spot-the-error" ? 47 : 45), cause: format === "spot-the-error" ? "counted-one-extra" : "careless", description: "A slip.", step: null }],
    shownWrong: format === "spot-the-error" ? 0 : null,
  };
  const b = buildQuestion(raw, { id: `budget:${w.number}:${s.id}`, workbookId: input.workbookId, page: w.number, question: i + 1, level: input.plan.level, skills: s.part.skills, preserveText: true });
  if (format === "spot-the-error" && b.package && samProblem(b.package, input.plan.level)) {
    const fixed = samFix(b.package, input.plan.level, 1, (p) => checkQuestionPackage(p).status === "checked" && !samProblem(p, input.plan.level));
    if (fixed) return { ...b, package: fixed, check: { status: "checked" } };
  }
  return b;
}

function exampleStandIn(input: GenerateInput, w: PageWork, p: Panel): QuestionPackage | null {
  const max = skillRange(input.curriculum, input.plan.level, p.skill).max;
  const [a, b] = max >= 100 ? [76, 8] : [10, 10];
  const op = { kind: "add", operands: [itemNumber(a), itemNumber(b)], expression: null, unit: null, denominator: null, values: [] };
  const raw = {
    slot: p.id, skill: p.skill, difficulty: 2, text: `Mia has ${a} shells. She finds ${b} more on the beach. How many shells does Mia have now?`, format: "write-number",
    figure: null, numbers: [], places: null, direction: null, sequence: null, pattern: null, relation: null, figureShows: null, name: null, thing: null,
    operation: op, easier: null, wrongAnswers: [{ value: itemNumber(a + b + 1), cause: "careless", description: "A slip.", step: null }], shownWrong: null,
  };
  const built = buildQuestion(raw, { id: `budget:${w.number}:${p.id}`, workbookId: input.workbookId, page: w.number, question: 1, level: input.plan.level, skills: [p.skill], preserveText: true });
  return built.package ? withoutSam(built.package, null) : null;
}

function unusedPanelExample(input: GenerateInput, w: PageWork, panel: Panel, repeated: QuestionPackage, taken: ReadonlySet<string>): QuestionPackage | null {
  const usable = (pkg: QuestionPackage | null): pkg is QuestionPackage => !!pkg && workableExample(pkg) && !taken.has(taskIdentity(pkg)) && !levelRange(pkg, input) && !dayProblem(input, pkg, w.day, panel.place);
  for (let attempt = 0; attempt < PANEL_ATTEMPTS; attempt++) {
    const c = contractFor(input, w, panelSlot(w, panel), attempt);
    const pkg = c ? contractPackage(input, w, c) : null;
    if (!usable(pkg)) continue;
    panel.attempt = attempt;
    return withoutSam(pkg, null);
  }
  const op = repeated.operation;
  const sign = op ? SUM_SIGNS[op.kind] : undefined;
  if (!op || !sign || typeof op.operands[0] !== "number" || typeof op.operands[1] !== "number") return null;
  const [a, b] = op.operands as [number, number];
  const result = (n: number) => (op.kind === "add" ? n + b : op.kind === "subtract" ? n - b : n * b);
  const operation = (x: number, y: number) => ({ kind: op.kind, operands: [itemNumber(x), itemNumber(y)], expression: null, unit: null, denominator: null, values: [] });
  for (let first = a + 1; String(first).length === String(a).length; first++) {
    const built = buildQuestion({
      slot: panel.id, skill: panel.skill, difficulty: 2, text: `${first} ${sign} ${b} = ?`, format: "write-number", figure: null, numbers: [], places: null, direction: null,
      sequence: null, pattern: null, relation: null, figureShows: null, name: null, thing: null, operation: operation(first, b),
      easier: { text: `2 ${sign} 1 = ?`, operation: operation(2, 1) },
      wrongAnswers: [{ value: itemNumber(result(first) + 1), cause: "careless", description: "A slip.", step: null }], shownWrong: null,
    }, { id: repeated.id, workbookId: input.workbookId, page: w.number, question: 1, level: input.plan.level, skills: [panel.skill], signs: skillSigns(input.curriculum, input.plan.level, panel.skill) });
    if (built.check.status !== "failed" && usable(built.package)) return withoutSam(built.package, null);
  }
  return null;
}
const PANEL_ATTEMPTS = 64;
const SUM_SIGNS: Partial<Record<string, string>> = { add: "+", subtract: "−", multiply: "×" };

const contractPackages = new WeakMap<ItemPlan, QuestionPackage | null>();
function contractPackage(input: GenerateInput, w: PageWork, c: ItemPlan): QuestionPackage | null {
  if (!contractPackages.has(c)) contractPackages.set(c, buildPlannedItem(c, c.item, { id: "capacity", workbookId: input.workbookId, page: w.number, question: 1, level: input.plan.level, skills: [c.item.skill] }).package);
  return contractPackages.get(c)!;
}

function repickPanels(input: GenerateInput, work: PageWork[], w: PageWork): void {
  if (!w.panels.length) return;
  const taken = new Set([
    ...work.flatMap((p) => p.slots.flatMap((s) => { const pkg = s.contract ? contractPackage(input, p, s.contract) : null; return pkg && s.place !== "warm-up" ? [taskIdentity(pkg)] : []; })),
    ...work.filter((p) => p !== w).flatMap((p) => panelTasks(input, p)),
  ]);
  for (const panel of w.panels) {
    const task = (attempt: number) => { const c = contractFor(input, w, panelSlot(w, panel), attempt); const pkg = c ? contractPackage(input, w, c) : null; return pkg && workableExample(pkg) ? taskIdentity(pkg) : null; };
    const now = task(panel.attempt ?? 0);
    if (now === null || taken.has(now)) for (let attempt = 0; attempt < 64; attempt++) {
      const t = task(attempt);
      if (t && !taken.has(t)) { panel.attempt = attempt; break; }
    }
    const kept = task(panel.attempt ?? 0);
    if (kept) taken.add(kept);
  }
}

function stemCount(input: GenerateInput, w: PageWork, stem: string, except?: Slot): number {
  return w.slots.filter((s) => s !== except && s.contract && s.place !== "warm-up" && !NUMBER_PLACES.has(s.place ?? "")).filter((s) => { const p = contractPackage(input, w, s.contract!); return !!p && stemOf(p) === stem; }).length;
}

const plannedWork = new WeakMap<ItemPlan, number>();
const plannedWorkHeight = (c: ItemPlan | null | undefined, level: number): number => {
  if (!c) return 0;
  if (!plannedWork.has(c)) {
    const pkg = buildPlannedItem(c, c.item, { id: "capacity", workbookId: "00000000-0000-4000-8000-000000000001", page: 1, question: 1, level, skills: [c.item.skill] }).package;
    plannedWork.set(c, pkg ? questionWorkSpace(pkg) : 0);
  }
  return plannedWork.get(c)!;
};
const plannedTallness = (s: { contract?: ItemPlan | null }, level: number) => (s.contract?.item.text.length ?? 0) + plannedWorkHeight(s.contract, level)
  + (s.contract?.item.figure || s.contract?.type === "count" ? 200 : 0)
  + (s.contract?.type === "likelihood" || /\bnever, sometimes or always\b/i.test(s.contract?.item.text ?? "") ? 60 : 0)
  + (/\bnext (?:two|three|four|five) numbers\b|^Count (?:on|back)\b/i.test(s.contract?.item.text ?? "") ? 80 : 0);

function ownStepFirst(w: PageWork): void {
  const own = (s: Slot) => !s.part.step || !s.contract?.template || s.contract.template.skill === s.part.step.skill && s.contract.template.step === s.part.step.step;
  const order = new Map(w.slots.map((s, k) => [s, k]));
  const contracts = [...w.slots].sort((a, b) => a.layoutSlot - b.layoutSlot || Number(!own(a)) - Number(!own(b)) || order.get(a)! - order.get(b)!);
  const byBlock = new Map<number, Slot[]>();
  for (const s of w.slots) byBlock.set(s.layoutSlot, [...(byBlock.get(s.layoutSlot) ?? []), s]);
  for (const [block, slots] of byBlock) {
    if (!["on-your-own", "practice-row", "finish-these"].includes(slots[0]?.place ?? "") || slots.some((s) => s.existing || !s.contract)) continue;
    const sorted = contracts.filter((s) => s.layoutSlot === block).map((s) => s.contract!);
    slots.forEach((s, k) => { s.contract = { ...sorted[k], item: { ...sorted[k].item, slot: s.id } }; });
  }
}

function budgetPage(input: GenerateInput, w: PageWork): DraftPage {
  const questions = w.slots.map((s, i) => {
    const c = s.contract;
    const built = c ? buildPlannedItem(c, c.item, { id: `budget:${w.number}:${s.id}`, workbookId: input.workbookId, page: w.number, question: i + 1, level: input.plan.level, skills: [c.item.skill] }) : s.existing ? standIn(input, w, s, i) : unapprovedBuild();
    if (built.package && s.place !== "spot-the-error") built.package = withoutSam(built.package, s.planned?.name ?? null);
    return generated(w, i, built, 1);
  });
  const examples = w.panels.map(p => { const c = contractFor(input, w, panelSlot(w, p), p.attempt ?? 0); const pkg = c ? contractPackage(input, w, c) : null; return pkg ? withoutSam(pkg, null) : c ? null : exampleStandIn(input, w, p); });
  return fitPage(w, "token-000000000001", questions, contentOf(input, w, questions, examples));
}

function exchangeQuality(input: GenerateInput, w: PageWork, page: DraftPage): boolean {
  const questions: GeneratedQuestion[] = page.questions.map((q, i) => ({ number: q.number, slot: w.slots[i].id, part: w.slots[i].part.kind, place: w.slots[i].place ?? undefined,
    package: q.package, check: { status: "checked" }, attempts: 1, itemPlan: w.slots[i].contract ?? undefined }));
  const quality = workbookQuality([{ number: w.number, day: w.day, dayLabel: `Day ${w.day}`, pageOfDay: w.page.number, type: w.page.type, qrToken: page.qrToken, attempts: 1, fit: { status: "fits" }, questions, content: page.content,
    expected: w.slots.map(s => ({ slot: s.id, part: s.part.kind, place: s.place, ...slotSteps(input, s, w.day) })) }]);
  return !quality.issues.some(i => ["step", "range", "variety", "challenge"].includes(i.kind));
}

async function swapCompleteRows(input: GenerateInput, w: PageWork, work: PageWork[], fitCheck: FitCheck): Promise<boolean> {
  const holes = pagePlan(budgetPage(input, w))?.incomplete ?? [];
  if (holes.length < 2) return false;
  const block = w.slots[holes[0] - 1]?.layoutSlot;
  const allowedPlaces = new Set(["now-you", "remember-these", "mixed-set", "practice-row", "on-your-own", "finish-these", "unit-b-practice"]);
  const dayFrames = new Map<number, Map<string, number>>();
  for (const page of work) for (const slot of page.slots) {
    const pkg = slot.contract ? contractPackage(input, page, slot.contract) : null;
    const frame = pkg && slot.place !== "warm-up" ? sentenceFrameOf(pkg) : null;
    if (!frame) continue;
    const counts = dayFrames.get(page.day) ?? new Map<string, number>();
    counts.set(frame, (counts.get(frame) ?? 0) + 1); dayFrames.set(page.day, counts);
  }
  const reference = (s: Slot) => s.contract?.template ? { skill: s.contract.template.skill, step: s.contract.template.step }
    : s.contract && s.part.step?.skill === s.contract.item.skill ? s.part.step : null;
  const targets = w.slots.filter(s => s.layoutSlot === block && s.contract && s.part.step);
  for (const target of targets) for (const other of work.filter(p => p !== w && !p.page.capacityChecked && !p.page.extraPractice)) {
    for (const candidate of other.slots.filter(s => allowedPlaces.has(s.place ?? "") && s.contract && reference(s))) {
      const a = w.slots.find(s => s.id === target.id)!, b = other.slots.find(s => s.id === candidate.id)!;
      const left = a.contract!, right = b.contract!, own = a.part.step!;
      const leftRef = reference(a), rightRef = reference(b);
      if (!leftRef || !rightRef) continue;
      const onOwn = (ref: { skill: string; step: number }) => ref.skill === own.skill && ref.step === own.step;
      if (onOwn(leftRef) === onOwn(rightRef)) continue;
      if (!(slotSteps(input, a, w.day).steps ?? []).includes(`${rightRef.skill}#${rightRef.step}`)
        || !(slotSteps(input, b, other.day).steps ?? []).includes(`${leftRef.skill}#${leftRef.step}`)) continue;
      const leftPackage = contractPackage(input, other, left), rightPackage = contractPackage(input, w, right);
      if (!leftPackage || !rightPackage || dayProblem(input, rightPackage, w.day, a.place ?? "") || dayProblem(input, leftPackage, other.day, b.place ?? "")
        || reachesChallenge(work, w.day, right) || reachesChallenge(work, other.day, left)) continue;
      if (w.day !== other.day) {
        const from = sentenceFrameOf(leftPackage), to = sentenceFrameOf(rightPackage);
        if (to && (dayFrames.get(w.day)?.get(to) ?? 0) + (from === to ? 0 : 1) > 2
          || from && (dayFrames.get(other.day)?.get(from) ?? 0) + (from === to ? 0 : 1) > 2) continue;
      }
      const beforeA = w.slots.map(s => ({ ...s })), beforeB = other.slots.map(s => ({ ...s }));
      const otherHoles = pagePlan(budgetPage(input, other))?.incomplete?.length ?? 0;
      const minutesA = plannedDayMinutes(input, work, w.day), minutesB = plannedDayMinutes(input, work, other.day);
      a.contract = right; b.contract = left;
      ownStepFirst(w); ownStepFirst(other);
      const afterA = budgetPage(input, w), afterB = budgetPage(input, other);
      const complete = !(pagePlan(afterA)?.incomplete?.length) && (pagePlan(afterB)?.incomplete?.length ?? 0) <= otherHoles
        && exchangeQuality(input, w, afterA) && exchangeQuality(input, other, afterB)
        && plannedDayMinutes(input, work, w.day) <= Math.max(minutesA, DAY_MINUTES_MOST - .001)
        && plannedDayMinutes(input, work, other.day) <= Math.max(minutesB, DAY_MINUTES_MOST - .001);
      const book = { id: input.workbookId, childId: input.childId, number: input.number, levels: [input.plan.level], profileBuild: input.profileBuild };
      const room = (fit: FitResult) => fit.ok || fit.problems.every(p => p.kind === "fullness");
      if (complete && room(roomFit(await fitCheck.fits(afterA, book))) && room(roomFit(await fitCheck.fits(afterB, book)))) return true;
      w.slots.forEach((s, i) => { s.contract = beforeA[i].contract; });
      other.slots.forEach((s, i) => { s.contract = beforeB[i].contract; });
    }
  }
  return false;
}

async function restoreOwnPractice(input: GenerateInput, w: PageWork, work: PageWork[], fitCheck: FitCheck): Promise<boolean> {
  const targets = w.slots.filter(s => s.part.step && s.contract?.template
    && (s.contract.template.skill !== s.part.step.skill || s.contract.template.step !== s.part.step.step) && needsOwnPractice(input, w, s));
  const before = w.slots.map(s => ({ ...s }));
  const minutes = plannedDayMinutes(input, work, w.day);
  for (let i = 0; i < targets.length; i++) for (const second of targets.slice(i + 1).filter(s => s.layoutSlot === targets[i].layoutSlot)) {
    const pair = [targets[i], second];
    const taken = new Set([...work.flatMap(p => p.slots.flatMap(s => {
      const pkg = !pair.includes(s) && s.contract ? contractPackage(input, p, s.contract) : null;
      return pkg && s.place !== "warm-up" ? [taskIdentity(pkg)] : [];
    })), ...work.flatMap(p => panelTasks(input, p))]);
    const choices = pair.map(slot => {
      const found: { contract: ItemPlan; key: string }[] = [];
      for (let attempt = 1; attempt < 128 && found.length < 16; attempt++) {
        const c = contractFor(input, w, { ...slot, contract: undefined, refillOwnStep: true }, attempt);
        if (!c?.template || c.template.skill !== slot.part.step!.skill || c.template.step !== slot.part.step!.step) continue;
        const built = buildPlannedItem(c, c.item, { id: "capacity", workbookId: input.workbookId, page: w.number, question: 1, level: input.plan.level, skills: [c.item.skill] });
        if (!built.package || built.check.status === "failed" || dayProblem(input, built.package, w.day, slot.place ?? "")) continue;
        const key = taskIdentity(built.package);
        if (taken.has(key) || found.some(c => c.key === key) || reachesChallenge(work, w.day, c) || tooEasyStory(input, slot, c, built.package)) continue;
        found.push({ contract: c, key });
      }
      return found;
    });
    for (const a of choices[0]) for (const b of choices[1]) {
      if (a.key === b.key) continue;
      pair[0].contract = a.contract; pair[1].contract = b.contract;
      const templatesOk = !templateTwice(w, pair[0], a.contract) && !templateTwice(w, pair[1], b.contract);
      ownStepFirst(w);
      const page = budgetPage(input, w);
      if (templatesOk && !pagePlan(page)?.incomplete?.length && exchangeQuality(input, w, page)
        && plannedDayMinutes(input, work, w.day) <= Math.max(minutes, DAY_MINUTES_MOST - .001)) {
        const fit = roomFit(await fitCheck.fits(page, { id: input.workbookId, childId: input.childId, number: input.number, levels: [input.plan.level], profileBuild: input.profileBuild }));
        if (fit.ok || fit.problems.every(p => p.kind === "fullness")) return true;
      }
      w.slots.forEach((s, k) => { s.contract = before[k].contract; });
    }
  }
  return false;
}

async function fitWorkBudget(input: GenerateInput, fitCheck: FitCheck, work: PageWork[], filling = true, reserved = false): Promise<string | null> {
  planIntros(work, input.plan.level, (w, s) => (s.contract ? contractPackage(input, w, s.contract) : null)); if (input.itemPolicy === "approved-v1" && input.book && input.plan.level >= 4 && filling && !reserved && work.some(w => !w.page.capacityChecked)) {
    const required = await fitWorkBudget(input, fitCheck, work, false, true);
    if (required) return required;
    for (const w of work) {
      if (!["practice", "practice-2", "remember-these", "remember-these-mixed-set", "friday-5", "unit-b"].includes(w.page.type)) continue;
      w.page = { ...w.page, capacityChecked: false, fillingComplete: false, atMaximum: false, extraGap: 0, gapCap: undefined, refills: 0 };
      const filled = await fitWorkBudget(input, fitCheck, work, true, true);
      if (filled) return filled;
    }
    return null;
  }
  if (input.itemPolicy === "approved-v1" && input.book) {
    const review = (w: PageWork) => w.page.type === "remember-these" || w.page.type === "remember-these-mixed-set";
    const firstOfDay = new Map<number, number>();
    work.forEach((w, i) => { if (!firstOfDay.has(w.day)) firstOfDay.set(w.day, i); });
    const order = work.map((w, i) => ({ w, i })).sort((a, b) => firstOfDay.get(a.w.day)! - firstOfDay.get(b.w.day)! || Number(review(b.w)) - Number(review(a.w)) || a.i - b.i).map(x => x.w);
    for (const w of order) {
      if (w.page.capacityChecked) continue;
      for (let trimmed = 0; trimmed < 6 && w.layout && !w.page.extraPractice && w.page.type !== "show-what-you-know" && plannedDayMinutes(input, work, w.day) > DAY_MINUTES_MOST; trimmed++) {
        const drop = droppable(w, input.plan.level);
        if (!drop) break;
        w.slots = w.slots.filter(s => s !== drop);
        w.layout.slots[drop.layoutSlot].items--;
        w.page.timeLimited = true;
        const part = (Number(drop.id.split(".")[0]) || 1) - 1;
        const had = w.layout.omissions.find(o => o.part === part && o.time);
        if (had) had.requested++;
        else w.layout.omissions.push({ part, kind: drop.part.kind, requested: w.slots.filter(x => x.part === drop.part).length + 1, placed: w.slots.filter(x => x.part === drop.part).length, reason: "left out to keep the day under 30 minutes", time: true });
      }
      if (w.page.type === "warm-up" && w.layout && w.slots.filter(s => s.place === "warm-up").length % 2) {
        const drop = easiestWarmUpSlot(w.slots)!;
        w.slots = w.slots.filter(s => s !== drop); w.layout.slots[drop.layoutSlot].items--;
        w.page.timeLimited = true;
      }
      if (w.slots.some(s=>s.existing) && !w.slots.some(s=>s.contract?.template)) {
        const parts = w.page.parts.map((p, i) => ({ ...p, items: (w.layout?.slots ?? []).filter(s => s.part === i && s.slot !== "how-do-you-know").reduce((n,s)=>n+s.items,0) + (p.kind === "practice" ? p.faded?.watch ?? 0 : 0) }));
        w.page={...w.page,parts,...(w.layout ? { capacity: w.layout.slots } : {}),capacityChecked:true,fillingComplete:true,atMaximum:true,itemContracts:Object.fromEntries(w.slots.map(s=>[s.id,s.contract??null])),existingSlots:w.slots.filter(s=>s.existing).map(s=>s.id)};
        continue;
      }
      let minimum = w.slots.length;
      const max = !filling ? minimum : ["practice", "practice-2", "remember-these", "remember-these-mixed-set", "friday-5", "unit-b"].includes(w.page.type) ? 24
        : w.page.type === "challenge" ? 3 : w.page.type === "new-idea" ? minimum + 3
        : w.page.type === "word-problems" ? minimum + 1 : minimum;
      let ceiling = max;
      let added: Slot | null = null;
      const rejectedRefills = new Set<string>();
      let pendingRefill: { key: string; rollback(): void } | null = null;
      let rowTrial: { key: string; rollback(): void } | null = null;
      let preferReview = false;
      let unpairedAdds = 0;
      let holeRounds = 0;
      let lastComplete: { slots: Slot[]; layout: DayLayout } | null = null;
      let lastBudgetFit: FitResult | null = null;
      let lastHoles: number[] = [];
      for (let round = 0; round < 64; round++) {
        if (!filling) { w.page.fillingComplete = true; w.page.atMaximum = true; w.page.extraGap = 0; }
        repickPanels(input, work, w);
        ownStepFirst(w);
        const questions = w.slots.map((s, i) => {
          const c = s.contract;
          const b = c ? buildPlannedItem(c, c.item, { id: `budget:${w.number}:${s.id}`, workbookId: input.workbookId, page: w.number, question: i + 1, level: input.plan.level, skills: [c.item.skill] }) : s.existing ? standIn(input, w, s, i) : unapprovedBuild();
          if (b.package && s.place && s.place !== "spot-the-error") b.package = withoutSam(b.package, s.planned?.name ?? null);
          return generated(w, i, b, 1);
        });
        const examples = w.panels.map(p => {
          const c = contractFor(input, w, panelSlot(w, p), p.attempt ?? 0);
          const pkg = c ? buildPlannedItem(c, c.item, { id: `budget:${w.number}:${p.id}`, workbookId: input.workbookId, page: w.number, question: 1, level: input.plan.level, skills: [p.skill] }).package : null;
          return pkg ? withoutSam(pkg, null) : c ? null : exampleStandIn(input, w, p);
        });
        const budgetPage = fitPage(w, "token-000000000001", questions, contentOf(input, w, questions, examples));
        const holes = pagePlan(budgetPage)?.incomplete ?? [];
        if (input.plan.level === 16 && !holes.length && w.slots.some(s => s.contract?.template && s.part.step
          && (s.contract.template.skill !== s.part.step.skill || s.contract.template.step !== s.part.step.step) && needsOwnPractice(input, w, s))) {
          if (await restoreOwnPractice(input, w, work, fitCheck)) continue;
          return `Page ${w.number}: cannot restore its own-step minimum in complete rows within the page and day limits`;
        }
        const holeSlot = holes.length ? w.slots[holes[0] - 1] : undefined;
        const holeOwn = !!holeSlot?.part.step && !!holeSlot.contract && (holeSlot.contract.template ? holeSlot.contract.template.skill === holeSlot.part.step.skill && holeSlot.contract.template.step === holeSlot.part.step.step : holeSlot.contract.item.skill === holeSlot.part.step.skill);
        const reviewPartner = holes.length >= 2 && holeOwn
          ? w.slots.findLast(s => s.layoutSlot === holeSlot.layoutSlot && s.contract?.template && (s.contract.template.skill !== s.part.step?.skill || s.contract.template.step !== s.part.step?.step)) : undefined;
        const ownPartner = reviewPartner ? w.slots.findLast(s => s.layoutSlot === holeSlot!.layoutSlot && s.contract?.template && s.contract.template.skill === s.part.step?.skill && s.contract.template.step === s.part.step?.step
          && w.slots.filter(other => other.contract?.template?.skill === s.contract!.template!.skill && other.contract?.template?.step === s.contract!.template!.step && other.contract?.template?.index === s.contract!.template!.index).length > 1) ?? holeSlot : undefined;
        const repairDefault = preferReview && reviewPartner ? ownPartner : reviewPartner;
        let repairPartner = repairDefault;
        const holeTarget: Slot | undefined = preferReview && reviewPartner ? reviewPartner : holeSlot;
        const fit = roomFit(await fitCheck.fits(budgetPage, {
          id: input.workbookId, childId: input.childId, number: input.number, levels: [input.plan.level], profileBuild: input.profileBuild,
        }));
        const refillPage = ["practice", "practice-2", "word-problems"].includes(w.page.type)
          || input.plan.level === 4 && w.page.type === "remember-these";
        const counted = w.slots.filter((s) => !["spot-the-error", "solve-it-two-ways", "warm-up", "how-do-you-know"].includes(s.place ?? "")).length;
        const belowFloor = !w.page.extraPractice && counted < minimumFor(w, input.plan.level);
        if (!fit.ok && !fit.problems.every(p => p.kind === "fullness") && input.plan.level >= 10 && !w.page.compactPanel
          && ["practice", "practice-2"].includes(w.page.type) && w.panels.some(p => p.place === "watch-one")
          && w.slots.some(s => plannedWorkHeight(s.contract, input.plan.level) > 0)) {
          w.page.compactPanel = true; w.page.refills = 0; continue;
        }
        lastBudgetFit = fit; lastHoles = holes;
        if (!holes.length && !belowFloor && w.layout && (fit.ok || fit.problems.every(p => p.kind === "fullness"))) lastComplete = { slots: w.slots.map(s => ({ ...s })), layout: structuredClone(w.layout) };
        if (reviewPartner && !belowFloor && (fit.ok || fit.problems.every(p => p.kind === "fullness")) && ++holeRounds > HOLE_ROUNDS && w.layout) {
          const row = w.slots.filter(s => s.layoutSlot === holeSlot!.layoutSlot && !s.existing && s.contract?.template && s.part.step
            && (s.contract.template.skill !== s.part.step.skill || s.contract.template.step !== s.part.step.step)).slice(-2);
          if (row.length === 2 && counted - 2 >= minimumFor(w, input.plan.level)) {
            w.slots = w.slots.filter(s => !row.includes(s)); w.layout.slots[holeSlot!.layoutSlot].items -= 2;
            ceiling = w.slots.length; minimum = Math.min(minimum, w.slots.length); added = null; pendingRefill = null; rowTrial = null; holeRounds = 0;
            continue;
          }
        }
        if (holes.length >= 2 && !belowFloor && (fit.ok || fit.problems.every(p => p.kind === "fullness")) && await swapCompleteRows(input, w, work, fitCheck)) continue;
        const wanted = Math.max(minimum, w.slots.length + (belowFloor ? 1 : 0));
        const restoringFloor = belowFloor;
        const canRefill = restoringFloor ? round < 63 : (w.page.refills ?? 0) < 8 && round < 48;
        const short = fit.ok && (holes.length > 0 || refillPage && w.slots.length < wanted && canRefill);
        if (belowFloor && (fit.ok || (w.page.refills ?? 0) >= 2) && !w.page.compactPanel && input.plan.level <= 9 && ["practice", "practice-2"].includes(w.page.type) && w.panels.some((x) => x.place === "watch-one")) {
          w.page.compactPanel = true; w.page.refills = 0; continue;
        }
        if (fit.ok && !short) break;
        if (!holes.length && !fit.ok && fit.problems.every(p => p.kind === "fullness")) rowTrial = null;
        if (short || !fit.ok && fit.problems.every(p => p.kind === "fullness")) {
          added = null;
          pendingRefill = null;
          let refillKey = "";
          const open = (s: Slot) => !s.existing && ["remember-these","on-your-own","finish-these","practice-row","unit-b-practice","now-you","word-problems","challenge"].includes(s.place ?? "") && !!s.place && w.slots.filter(x=>x.layoutSlot===s.layoutSlot).length < slotMax(s.place,{level:input.plan.level,pages:input.plan.pagesADay.max,consistentLayout:true,extraPractice:!!w.page.extraPractice});
          const refilling = refillPage && w.slots.length >= ceiling && w.slots.length < wanted;
          const target: Slot | undefined = (holeTarget && open(holeTarget) ? holeTarget : undefined) ?? (refilling ? w.slots.findLast(s => open(s) && ["on-your-own", "finish-these", "practice-row"].includes(s.place ?? "")) : undefined) ?? w.slots.findLast(open);
          const reserve = !refilling && review(w) ? 0.4 * work.filter(p => p !== w && p.day === w.day && !p.page.capacityChecked && ["practice", "practice-2"].includes(p.page.type)).length : 0;
          const timeOk = !!repairPartner || w.page.extraPractice || belowFloor && plannedDayMinutes(input, work, w.day) < DAY_MINUTES_MOST - .2 || plannedDayMinutes(input, work, w.day) + reserve < (refilling ? DAY_MINUTES_MOST - 0.4 : work.some(p => p.day === w.day && p.slots.some(s => s.existing)) ? DAY_MINUTES_FILL_ESTIMATED : review(w) ? DAY_MINUTES_REVIEW : DAY_MINUTES_FILL);
          const refill = refillPage && w.slots.length < wanted && canRefill;
          if (target && (holes.length > 0 || !!repairPartner || w.slots.length < ceiling || refill) && w.layout && !timeOk) w.page.timeLimited = true;
          if (target && (holes.length > 0 || !!repairPartner || w.slots.length < ceiling || refill) && w.layout && timeOk
            && (belowFloor || !holes.length || !!repairPartner || unpairedAdds < 4)) {
            if (w.slots.length >= ceiling) w.page.refills = (w.page.refills ?? 0) + 1;
            const layoutSlot=target.layoutSlot;
            const ordinal=w.slots.filter(s=>s.layoutSlot===layoutSlot).length+1;
            const slot={...target,id:`${Number(target.id.split(".")[0])}.${target.place === "challenge" ? ordinal : 99+ordinal}`,contract:null,interest:capacityInterest(input,work,repairPartner),
              refillOwnStep: !holes.length && restoringFloor && input.plan.level === 4 || !preferReview && holeOwn,
              ...(preferReview && repairPartner ? { part: { ...target.part, step: null, reviewSteps: w.slots.flatMap(s => s.layoutSlot === target.layoutSlot && s.contract?.template && (s.contract.template.skill !== s.part.step?.skill || s.contract.template.step !== s.part.step?.step) ? [{ skill: s.contract.template.skill, step: s.contract.template.step }] : []) } } : {})
              };
            const planned=(p:PageWork)=>p.slots.flatMap(s=>{ const pkg=s.contract ? contractPackage(input,p,s.contract) : null; return pkg && s.place!=="warm-up" ? [pkg] : []; });
            const taken=new Set([...work.flatMap(p=>planned(p).map(taskIdentity)), ...work.flatMap(p=>panelTasks(input,p))]);
            const frames=new Set(work.flatMap(p=>p.slots.flatMap(s=>s.contract && (s.contract.source==="story" || s.contract.type==="likelihood") ? [storyFrame(s.contract.item.text)] : [])));
            const onPage=new Set(planned(w).flatMap(p=>sentenceFrameOf(p) ?? []));
            const today=work.filter(p=>p.day===w.day).flatMap(p=>planned(p).flatMap(q=>sentenceFrameOf(q) ?? []));
            const repairChoices = repairDefault ? w.slots.filter(s => s.layoutSlot === repairDefault.layoutSlot && s.contract?.template
              && (s.contract.template.skill === s.part.step?.skill && s.contract.template.step === s.part.step?.step) === preferReview)
              .flatMap(s => { const pkg = contractPackage(input, w, s.contract!); return pkg ? [{ slot: s, form: typeKey(w.page, { itemPlan: s.contract!, package: pkg }) }] : []; }) : [];
            for(let attempt=0;attempt<512;attempt++) {
              const c=contractFor(input,w,slot,attempt);
              if (!c || !c.template && (c.source==="story" || c.type==="likelihood") && frames.has(storyFrame(c.item.text))) continue;
              if (repairPartner?.part.step && needsOwnPractice(input, w, repairPartner) && (!c.template || c.template.skill !== repairPartner.part.step.skill || c.template.step !== repairPartner.part.step.step)) continue;
              if (repairDefault && target.part.step) {
                const sameStep: boolean = c.template ? c.template.skill === target.part.step.skill && c.template.step === target.part.step.step : c.item.skill === target.part.step.skill;
                if (sameStep === preferReview) continue;
              }
              const built=buildPlannedItem(c,c.item,{id:"capacity",workbookId:input.workbookId,page:w.number,question:w.slots.length+1,level:input.plan.level,skills:[c.item.skill]});
              if (!built.package || built.check.status === "failed" || dayProblem(input, built.package, w.day,slot.place ?? "")) continue;
              if (attempt < 64 && slot.interest && interestEligible(input.curriculum,c) && !printsInterest(input.plan,built.package.text)) continue;
              const form = typeKey(w.page, { itemPlan: c, package: built.package });
              repairPartner = repairChoices.filter(x => x.form === form).sort((a, b) => plannedTallness(b.slot, input.plan.level) - plannedTallness(a.slot, input.plan.level))[0]?.slot ?? repairDefault;
              const trialKey = JSON.stringify([layoutSlot, taskIdentity(built.package), built.package.text, built.package.item]);
              if (rejectedRefills.has(trialKey)) continue;
              if (taken.has(taskIdentity(built.package))) continue;
              if (slot.place !== "challenge" && slot.place !== "show-what-you-know" && reachesChallenge(work, w.day, c)) continue;
              if (templateTwice(w, slot, c)) continue;
              const sentence=c.source==="explain" ? null : sentenceFrameOf(built.package);
              if (sentence && (onPage.has(sentence) || today.filter(x=>x===sentence).length>=2)) continue;
              const stem=c.source==="explain" ? null : stemOf(built.package);
              if (stem && !NUMBER_PLACES.has(slot.place ?? "") && stemCount(input,w,stem)>=2) continue;
              if (tooEasyStory(input,slot,c,built.package) || notAStory(input,slot,c,built.package,w.page.type) || cardFrameTaken(input,work,slot,built.package)) continue;
              if (!["word-problems","challenge"].includes(w.page.type)) {
                const type=typeKey(w.page,{itemPlan:c,package:built.package});
                const same=w.slots.filter(s=>s !== repairPartner && s.contract && s.place!=="warm-up").filter(s=>{
                  const p=buildPlannedItem(s.contract!,s.contract!.item,{id:"capacity",workbookId:input.workbookId,page:w.number,question:1,level:input.plan.level,skills:[s.contract!.item.skill]}).package;
                  return p && typeKey(w.page,{itemPlan:s.contract!,package:p})===type;
                }).length;
                if (same + 1 > Math.ceil((w.slots.length + (repairPartner ? 0 : 1)) / 2)) continue;
              }
              if (refilling && !restoringFloor && !holes.length && plannedTallness({ contract: c }, input.plan.level) > 70) continue;
              if (repairPartner) {
                const forms = w.slots.filter(s => s !== repairPartner && s.contract && s.place !== "warm-up").flatMap(s => { const p = contractPackage(input, w, s.contract!); return p ? [printedForm(p)] : []; });
                const old = repairPartner.contract && contractPackage(input, w, repairPartner.contract);
                if (new Set([...forms, printedForm(built.package)]).size < Math.min(3, new Set([...forms, ...(old ? [printedForm(old)] : [])]).size)) continue;
                const had = repairPartner.contract;
                const before = plannedDayMinutes(input, work, w.day);
                repairPartner.contract = c;
                const after = plannedDayMinutes(input, work, w.day);
                repairPartner.contract = had;
                if (after > before && after >= DAY_MINUTES_MOST) continue;
              }
              added={...slot,contract:c}; refillKey=trialKey; break;
            }
            if (added) {
              const beforeSlots = w.slots.map(s => ({ ...s }));
              const beforeLayout = structuredClone(w.layout);
              const beforeGap = w.page.extraGap, beforeMaximum = w.page.atMaximum;
              pendingRefill = { key: refillKey, rollback: () => {
                w.slots = beforeSlots; w.layout = beforeLayout;
                w.page.extraGap = beforeGap; w.page.atMaximum = beforeMaximum;
              } };
              if (!holes.length && !rowTrial) rowTrial = pendingRefill;
              if (repairPartner) {
                repairPartner.contract = { ...added.contract!, item: { ...added.contract!.item, slot: repairPartner.id } };
              } else {
                w.slots.splice(w.slots.findLastIndex(s=>s.layoutSlot===layoutSlot)+1,0,added); w.layout.slots[layoutSlot].items++;
              }
              w.page.extraGap = 0; w.page.atMaximum = false;
              const part = (Number(added.id.split(".")[0]) || 1) - 1;
              const lost = w.layout.omissions.find(o => o.part === part && o.requested > o.placed && !o.time) ?? w.layout.omissions.find(o => o.requested > o.placed && !o.time);
              if (lost) { lost.placed++; if (lost.placed >= lost.requested) w.layout.omissions = w.layout.omissions.filter(o => o !== lost); }
              continue;
            }
            ceiling=w.slots.length;
          }
          if (belowFloor && !w.page.compactPanel && input.plan.level <= 9 && ["practice", "practice-2"].includes(w.page.type) && w.panels.some((x) => x.place === "watch-one")) {
            w.page.compactPanel = true; w.page.refills = 0; ceiling = Math.max(ceiling, w.slots.length + 2); continue;
          }
          if (rowTrial && w.layout) {
            rejectedRefills.add(rowTrial.key); rowTrial.rollback(); rowTrial = null;
            ceiling = w.slots.length; minimum = Math.min(minimum, w.slots.length);
            added = null; pendingRefill = null; continue;
          }
          if (reviewPartner && !preferReview) { preferReview = true; continue; }
          if (holes.length && w.layout) {
            const drop = holeSlot && !["friday-5", "challenge"].includes(holeSlot.place ?? "") ? holeSlot : undefined;
            const countedAfter = w.slots.filter(s => s !== drop && !["spot-the-error", "solve-it-two-ways", "warm-up", "how-do-you-know"].includes(s.place ?? "")).length;
            if (drop && countedAfter >= minimumFor(w, input.plan.level)) {
              w.slots = w.slots.filter(s => s !== drop); w.layout.slots[drop.layoutSlot].items--;
              ceiling = w.slots.length; minimum = Math.min(minimum, w.slots.length); added = null; pendingRefill = null;
              w.page.timeLimited = !timeOk; continue;
            }
            return `Page ${w.number}: cannot complete the question grid within the page and day limits: ${JSON.stringify({ holes, timeOk, slots: w.slots.map(s => [s.place, s.contract?.template?.skill, s.contract?.template?.step, s.refillOwnStep, s.part.step?.step]), count: countedAfter })}`;
          }
          if (short) break;
          if (!w.page.fillingComplete) { w.page.fillingComplete=true; continue; }
          if ((w.page.extraGap ?? 0)<(w.page.gapCap ?? 48) && !w.page.atMaximum) { w.page.extraGap=(w.page.extraGap ?? 0)+4; continue; }
          if (!w.page.atMaximum) { w.page.atMaximum = true; w.page.extraGap = 0; continue; }
          break;
        }
        if (fit.ok) break;
        if (!added && (w.page.extraGap ?? 0) > 0 && !fit.problems.some(p => p.kind === "fullness")) {
          w.page.extraGap = Math.max(0, (w.page.extraGap ?? 0) - 8);
          w.page.gapCap = w.page.extraGap;
          continue;
        }
        if (added && w.layout) {
          if (!pendingRefill) throw new Error("a capacity refill has no rollback state");
          if (!repairPartner && !rowTrial) unpairedAdds++;
          const rollback = rowTrial ?? pendingRefill;
          rejectedRefills.add(rollback.key);
          rollback.rollback(); rowTrial = null;
          if (repairPartner) preferReview = !preferReview;
          ceiling=w.slots.length; added=null; pendingRefill=null; continue;
        }
        if (!w.page.noWatchOut && fit.problems.some(p => /panel must fit/.test(p.reason))) { w.page.noWatchOut = true; continue; }
        const wide = fit.problems.map(p => /\bquestion (\d+)(?: does not fit its space|'s text takes \d+ lines)/.exec(p.reason)?.[1]).find(Boolean);
        const wideSlot = wide ? w.slots[Number(wide) - 1] : undefined;
        if (wideSlot && !wideSlot.existing && (wideSlot.refits ?? 0) < 8) {
          wideSlot.refits = (wideSlot.refits ?? 0) + 1;
          const planned=(p:PageWork)=>p.slots.flatMap(s=>{ const pkg=s.contract && s!==wideSlot ? contractPackage(input,p,s.contract) : null; return pkg && s.place!=="warm-up" ? [pkg] : []; });
          const taken=new Set([...work.flatMap(p=>planned(p).map(taskIdentity)), ...work.flatMap(p=>panelTasks(input,p))]);
          const was = wideSlot.contract ? contractPackage(input, w, wideSlot.contract) : null;
          const trial = { ...wideSlot, contract: undefined, interest: capacityInterest(input, work, wideSlot) };
          let other: ItemPlan | null = null;
          for (let attempt = 1 + 16 * (wideSlot.refits - 1); attempt < 16 * wideSlot.refits + 1 && !other; attempt++) {
            const c = contractFor(input, w, trial, attempt);
            if (!c) continue;
            const b = buildPlannedItem(c, c.item, { id: "capacity", workbookId: input.workbookId, page: w.number, question: 1, level: input.plan.level, skills: [c.item.skill] });
            if (!b.package || b.check.status === "failed" || dayProblem(input, b.package, w.day, wideSlot.place ?? "") || taken.has(taskIdentity(b.package))) continue;
            if (attempt < 64 && trial.interest && interestEligible(input.curriculum,c) && !printsInterest(input.plan,b.package.text)) continue;
            if (was && taskIdentity(b.package) === taskIdentity(was)) continue;
            if (was && fit.problems.some(p => p.reason.includes(`question ${wide}'s text takes`)) && b.package.text.length >= was.text.length) continue;
            const stem = stemOf(b.package);
            if (stem && !NUMBER_PLACES.has(wideSlot.place ?? "") && stemCount(input, w, stem, wideSlot)>=2) continue;
            if (tooEasyStory(input, wideSlot, c, b.package)) continue;
            if (templateTwice(w, wideSlot, c)) continue;
            if (notAStory(input, wideSlot, c, b.package, w.page.type) || losesStoryKind(input, w, wideSlot, b.package) || cardFrameTaken(input, work, wideSlot, b.package)) continue;
            if (wideSlot.place !== "challenge" && wideSlot.place !== "show-what-you-know" && reachesChallenge(work, w.day, c)) continue;
            other = c;
          }
          if (other) { wideSlot.contract = other; continue; }
        }
        let shortened = false;
        for (const longest of [...w.slots].filter(s=>s.contract && !s.existing && s.place !== "how-do-you-know" && (s.place !== "challenge" || !!s.contract.template)).sort((a,b)=>plannedTallness(b, input.plan.level)-plannedTallness(a, input.plan.level)).slice(0, 8)) {
          const was = plannedTallness(longest, input.plan.level);
          const trial = { ...longest, contract: undefined, interest: capacityInterest(input, work, longest) };
          let shorter: ItemPlan | null = null;
          const planned=(p:PageWork)=>p.slots.flatMap(s=>{ const pkg=s.contract && s!==longest ? contractPackage(input,p,s.contract) : null; return pkg && s.place!=="warm-up" ? [pkg] : []; });
          const taken=new Set([...work.flatMap(p=>planned(p).map(taskIdentity)), ...work.flatMap(p=>panelTasks(input,p))]);
          const onPage=new Set(planned(w).flatMap(p=>sentenceFrameOf(p) ?? []));
          const today=work.filter(p=>p.day===w.day).flatMap(p=>planned(p).flatMap(q=>sentenceFrameOf(q) ?? []));
          const formOf=(s:Slot)=>{ const pkg=s.contract ? contractPackage(input,w,s.contract) : null; return pkg && s.place!=="warm-up" ? printedForm(pkg) : null; };
          const others=w.slots.filter(s=>s!==longest).map(formOf).filter((f):f is string=>!!f);
          const before=new Set([...others, formOf(longest) ?? ""].filter(Boolean)).size;
          for (const attempt of [...Array.from({ length: 95 }, (_, k) => k + 1), ...Array.from({ length: 48 }, (_, k) => LATE_ATTEMPT + k)]) {
            if (shorter) break;
            const c = contractFor(input, w, trial, attempt);
            if (!c || plannedTallness({ contract: c }, input.plan.level) >= was - 4 || longest.contract!.template && !c.template) continue;
            const b = buildPlannedItem(c, c.item, { id: "capacity", workbookId: input.workbookId, page: w.number, question: 1, level: input.plan.level, skills: [c.item.skill] });
            if (!b.package || b.check.status === "failed" || dayProblem(input, b.package, w.day, longest.place ?? "") || taken.has(taskIdentity(b.package))) continue;
            if (attempt < 64 && trial.interest && interestEligible(input.curriculum,c) && !printsInterest(input.plan,b.package.text)) continue;
            const form=printedForm(b.package);
            if (longest.place !== "challenge" && longest.place !== "show-what-you-know" && reachesChallenge(work, w.day, c)) continue;
            if (longest.place!=="challenge" && (new Set([...others, form]).size < Math.min(3, before) || others.length>=2 && others.filter(f=>f===form).length+1>Math.ceil((others.length+1)/2))) continue;
            const sentence = sentenceFrameOf(b.package);
            if (sentence && (onPage.has(sentence) || today.filter(x=>x===sentence).length>=2)) continue;
            const stem = stemOf(b.package);
            if (stem && !NUMBER_PLACES.has(longest.place ?? "") && stemCount(input, w, stem, longest)>=2) continue;
            if (tooEasyStory(input, longest, c, b.package)) continue;
            if (templateTwice(w, longest, c)) continue;
            if (notAStory(input, longest, c, b.package, w.page.type) || losesStoryKind(input, w, longest, b.package) || cardFrameTaken(input, work, longest, b.package)) continue;
            const had = longest.contract!;
            const minutesBefore = plannedDayMinutes(input, work, w.day);
            longest.contract = c;
            const minutesAfter = plannedDayMinutes(input, work, w.day);
            longest.contract = had;
            if (minutesAfter > minutesBefore + 1e-9 && minutesAfter >= DAY_MINUTES_MOST) continue;
            shorter = c;
          }
          if (shorter) { longest.contract = shorter; shortened = true; break; }
        }
        if (shortened) continue;
        const taskOf = (panel: Panel, attempt: number) => { const c = contractFor(input, w, panelSlot(w, panel), attempt); const pkg = c ? contractPackage(input, w, c) : null; return c && pkg && workableExample(pkg) ? { text: c.item.text, task: taskIdentity(pkg) } : null; };
        const usedTasks = new Set([...work.flatMap((p) => p.slots.flatMap((s) => { const pkg = s.contract ? contractPackage(input, p, s.contract) : null; return pkg && s.place !== "warm-up" ? [taskIdentity(pkg)] : []; })), ...work.filter((p) => p !== w).flatMap((p) => panelTasks(input, p))]);
        let shorterPanel = false;
        for (const panel of w.panels) {
          const now = taskOf(panel, panel.attempt ?? 0);
          if (!now) continue;
          let best: { attempt: number; length: number } | null = null;
          for (let attempt = 0; attempt < 64; attempt++) {
            const t = taskOf(panel, attempt);
            if (t && !usedTasks.has(t.task) && t.text.length <= now.text.length - 10 && (!best || t.text.length < best.length)) best = { attempt, length: t.text.length };
          }
          if (best) { panel.attempt = best.attempt; shorterPanel = true; break; }
        }
        if (shorterPanel) continue;
        const drop = w.layout && droppable(w, input.plan.level);
        const fewer = drop && input.plan.level === 4 && w.page.type === "show-what-you-know" && wideSlot?.contract?.template
          ? wideSlot : drop;
        if (fewer && w.layout) {
          w.slots=w.slots.filter(s=>s!==fewer);
          w.layout.slots[fewer.layoutSlot].items--;
          ceiling=Math.min(ceiling,w.slots.length); continue;
        }
        let swapped = false;
        if (input.plan.level <= 9) for (const tall of [...w.slots].filter(s => s.contract && !s.existing && (s.swaps ?? 0) < 3 && ["on-your-own", "finish-these", "practice-row", "now-you", "unit-b-practice", "remember-these"].includes(s.place ?? "")).sort((a, b) => plannedTallness(b, input.plan.level) - plannedTallness(a, input.plan.level)).slice(0, 4)) {
          const was = plannedTallness(tall, input.plan.level);
          const planned = (p: PageWork) => p.slots.flatMap(s => { const pkg = s.contract && s !== tall ? contractPackage(input, p, s.contract) : null; return pkg && s.place !== "warm-up" ? [pkg] : []; });
          const taken = new Set([...work.flatMap(p => planned(p).map(taskIdentity)), ...work.flatMap(p => panelTasks(input, p))]);
          const onPage = new Set(planned(w).flatMap(p => sentenceFrameOf(p) ?? []));
          const today = work.filter(p => p.day === w.day).flatMap(p => planned(p).flatMap(q => sentenceFrameOf(q) ?? []));
          const practicePart = w.slots.find((s) => s.part !== tall.part && s.part.step && ["on-your-own", "finish-these", "practice-row"].includes(s.place ?? ""))?.part;
          const parts = tall.place === "remember-these" && practicePart ? [tall.part, practicePart] : [tall.part];
          for (let k = 0; k < parts.length * 192 && !swapped; k++) {
            const part = parts[Math.floor(k / 192)], attempt = LATE_ATTEMPT + (k % 192);
            const c = contractFor(input, w, { ...tall, part, contract: undefined }, attempt);
            if (!c?.template || plannedTallness({ contract: c }, input.plan.level) > was - 20) continue;
            const b = buildPlannedItem(c, c.item, { id: "capacity", workbookId: input.workbookId, page: w.number, question: 1, level: input.plan.level, skills: [c.item.skill] });
            if (!b.package || b.check.status === "failed" || dayProblem(input, b.package, w.day, tall.place ?? "") || taken.has(taskIdentity(b.package))) continue;
            if (reachesChallenge(work, w.day, c) || templateTwice(w, tall, c) || tooEasyStory(input, tall, c, b.package) || notAStory(input, tall, c, b.package, w.page.type)) continue;
            const sentence = sentenceFrameOf(b.package);
            if (sentence && (onPage.has(sentence) || today.filter(x => x === sentence).length >= 2)) continue;
            const stem = stemOf(b.package);
            if (stem && stemCount(input, w, stem, tall) >= 2) continue;
            const kind = typeKey(w.page, { itemPlan: c, package: b.package });
            const others = w.slots.filter((s) => s !== tall && s.contract && s.place !== "warm-up").map((s) => { const q = contractPackage(input, w, s.contract!); return q ? typeKey(w.page, { itemPlan: s.contract!, package: q }) : ""; });
            if (others.filter((k) => k === kind).length + 1 > Math.ceil((others.length + 1) / 2)) continue;
            tall.contract = c; tall.part = part; tall.swaps = (tall.swaps ?? 0) + 1; swapped = true;
          }
          if (swapped) break;
        }
        if (swapped) continue;
        const forced = w.layout && w.slots.length > 1 ? w.slots.findLast(s => s.place === "try-first") ?? w.slots.findLast(s => !s.contract && !s.existing && DROP_PLACES.has(s.place ?? ""))
          ?? w.slots.findLast(s => s.contract?.template && DROP_PLACES.has(s.place ?? "") && s.place !== "challenge") ?? w.slots.findLast(s => s.contract?.template && DROP_PLACES.has(s.place ?? "")) : undefined;
        if (forced && w.layout) {
          w.slots = w.slots.filter(s => s !== forced);
          w.layout.slots[forced.layoutSlot].items--;
          const part = (Number(forced.id.split(".")[0]) || 1) - 1;
          const had = w.layout.omissions.find(o => o.part === part);
          if (had) { had.requested++; had.reason = "a planned question had no room on the page"; }
          else w.layout.omissions.push({ part, kind: forced.part.kind, requested: w.slots.filter(x => x.part === forced.part).length + 1, placed: w.slots.filter(x => x.part === forced.part).length, reason: "a planned question had no room on the page" });
          ceiling = Math.min(ceiling, w.slots.length); continue;
        }
        return `Page ${w.number}: the required questions exceed the template capacity: day ${w.day} ${w.page.type} (${w.slots.map(s => s.place).join(", ")}): ${fit.problems.map(p => p.reason).join(" ")}`;
      }
      if (lastComplete && (!lastBudgetFit?.ok || lastHoles.length)) {
        w.slots = lastComplete.slots; w.layout = lastComplete.layout;
        w.page.fillingComplete = true; w.page.atMaximum = true; w.page.extraGap = 0;
        ownStepFirst(w);
        const check = async () => roomFit(await fitCheck.fits(budgetPage(input, w), { id: input.workbookId, childId: input.childId, number: input.number, levels: [input.plan.level], profileBuild: input.profileBuild }));
        let checked = await check();
        for (let extra = (w.page.extraGap ?? 0) + 4; !checked.ok && checked.problems.every(p => p.kind === "fullness") && extra <= 48; extra += 4) {
          w.page.extraGap = extra;
          checked = await check();
        }
        if (!checked.ok && !(w.slots.length > 0 && checked.problems.every(p => p.kind === "fullness"))) return `Page ${w.number}: its last complete grid does not fit: ${checked.problems.map(p => p.reason).join(" ")}`;
      }
      if (!w.page.extraPractice && ["practice", "practice-2", "remember-these", "show-what-you-know"].includes(w.page.type)) {
        const count = w.slots.filter(s => !["spot-the-error", "solve-it-two-ways", "warm-up", "how-do-you-know"].includes(s.place ?? "")).length;
        const floor = minimumFor(w, input.plan.level);
        if (count < floor && w.layout) floorOmission(w.layout, w.page.parts, floor, count);
        else if (count < floor) return `Page ${w.number}: capacity could not restore ${floor} planned practice questions; ${count} remain (${w.page.type}, day ${w.day})`;
      }
      const oldSlots = w.slots;
      w.page = { ...w.page, parts: w.page.parts.map((p, i) => ({ ...p, items: (w.layout?.slots ?? []).filter(s => s.part === i && s.slot !== "how-do-you-know").reduce((n,s)=>n+s.items,0) + (p.kind === "practice" ? p.faded?.watch ?? 0 : 0) })), capacity: w.layout?.slots, capacityChecked: true };
      if (w.layout) {
        w.slots = layoutSlots(w.page, w.layout);
        const used = new Map<number, number>();
        for (const slot of w.slots) {
          const index = used.get(slot.layoutSlot) ?? 0;
          used.set(slot.layoutSlot, index + 1);
          const was = oldSlots.filter(s => s.layoutSlot === slot.layoutSlot)[index];
          const old = was?.contract;
          slot.contract = old ? { ...old, item: { ...old.item, slot: slot.id } } : null;
          if (was?.existing) slot.existing = true;
          if (was?.planned) slot.planned = was.planned;
          if (was?.aim) slot.aim = was.aim;
          if (slot.place === "challenge" && old) slot.part = { ...slot.part, skills: [old.item.skill] };
        }
      }
      ownStepFirst(w);
      explainFirstStory(w, work);
      const finalHoles = pagePlan(budgetPage(input, w))?.incomplete ?? [];
      if (finalHoles.length) return `Page ${w.number}: capacity ended with an empty cell beside question ${finalHoles[0]} (${JSON.stringify({ lastHoles, fit: lastBudgetFit, complete: !!lastComplete, slots: w.slots.map(s => [s.place, s.contract?.template?.skill, s.contract?.template?.step]) })})`;
      w.page.itemContracts = Object.fromEntries(w.slots.map(s=>[s.id,s.contract ?? null]));
      if (w.layout?.omissions.length) w.page.capacityOmissions = structuredClone(w.layout.omissions);
      if (w.slots.some(s => s.existing)) w.page.existingSlots = w.slots.filter(s => s.existing).map(s => s.id);
    }
    if (childSamMistakes(input.plan).length) {
      const shownDays = new Set<number>();
      for (const w of work.filter(w => !w.page.extraPractice)) {
        for (const slot of w.slots.filter(s => s.place === "spot-the-error" && s.contract?.template?.kind === "spot")) {
          const c = slot.contract!, t = c.template!;
          const own = templateSpotShown(input.curriculum, input.plan, t.skill, t.step, c.item.text);
          if (own === null || String(own) === t.answer) continue;
          const first = !shownDays.has(w.day);
          const shown = first ? own : Number(t.shown) === own ? Number(t.answer) + (Number(t.answer) + 1 === own ? 2 : 1) : Number(t.shown);
          if (!Number.isFinite(shown)) continue;
          const ref = { ...t, shown: String(shown) };
          slot.contract = { ...c, template: ref, item: stepAiItem(slot.id, ref, c.item.text) };
          slot.personalSpot = first; shownDays.add(w.day);
        }
        w.page.itemContracts = Object.fromEntries(w.slots.map(s => [s.id, s.contract ?? null]));
      }
    }
  }
  return null;
}

async function repairFinalRows(input: GenerateInput, w: PageWork, work: PageWork[], questions: GeneratedQuestion[], examples: (QuestionPackage | null)[], fitCheck: FitCheck, book: FitBook): Promise<GeneratedQuestion[]> {
  const content = contentOf(input, w, questions, examples);
  const page = fitPage(w, "token-000000000001", questions, content);
  const holes = pagePlan(page)?.incomplete ?? [];
  if (!holes.length || content?.kind !== "day") return questions;
  const bySlot = new Map(w.slots.map(s => [s.id, s]));
  for (const block of content.blocks.filter(b => b.reviewFrom !== undefined && b.items.some(n => holes.includes(n)))) {
    const firstReview = questions.find(q => q.number === block.reviewFrom);
    const lastOwn = questions.find(q => q.number === block.reviewFrom! - 1);
    for (const [target, review] of [[firstReview, false], [lastOwn, true]] as const) {
      const slot = target && bySlot.get(target.slot);
      if (!target || !slot?.part.step) continue;
      const refs = (slotSteps(input, slot, w.day).steps ?? []).flatMap(key => { const [skill, step] = key.split("#"); return skill === slot.part.step!.skill && Number(step) === slot.part.step!.step ? [] : [{ skill, step: Number(step) }]; });
      const trialSlot = { ...slot, contract: undefined, refillOwnStep: !review,
        ...(review ? { part: { ...slot.part, step: null, reviewSteps: refs, skills: [...new Set(refs.map(r => r.skill))] } } : {}) };
      const taken = new Set(work.flatMap(p => p.slots.flatMap(s => { const pkg = s !== slot && s.contract ? contractPackage(input, p, s.contract) : null; return pkg && s.place !== "warm-up" ? [taskIdentity(pkg)] : []; })));
      questions.forEach(q => { if (q !== target && q.package) taken.add(taskIdentity(q.package)); });
      work.flatMap(p => panelTasks(input, p)).forEach(key => taken.add(key));
      for (let attempt = 1; attempt < 256; attempt++) {
        const c = contractFor(input, w, trialSlot, attempt);
        if (!c?.template || review && c.template.skill === slot.part.step.skill && c.template.step === slot.part.step.step) continue;
        if (!review && (c.template.skill !== slot.part.step.skill || c.template.step !== slot.part.step.step)) continue;
        const built = buildPlannedItem(c, c.item, { id: target.package?.id ?? "row-repair", workbookId: input.workbookId, page: w.number, question: target.number, level: input.plan.level, skills: [c.item.skill] });
        if (!built.package || built.check.status === "failed" || dayProblem(input, built.package, w.day, slot.place ?? "") || taken.has(taskIdentity(built.package))) continue;
        if (reachesChallenge(work, w.day, c) || tooEasyStory(input, slot, c, built.package) || templateTwice(w, slot, c)) continue;
        const fresh = { ...target, package: withoutSam(built.package, slot.planned?.name ?? null), check: built.check, itemPlan: c,
          itemStep: selectedItemStep(built.package, c.template.declaration?.reference), stepDeclaration: c.template.declaration };
        const trial = questions.map(q => q === target ? fresh : q);
        const trialContent = contentOf(input, w, trial, examples);
        const trialPage = fitPage(w, "token-000000000001", trial, trialContent);
        if ((pagePlan(trialPage)?.incomplete?.length ?? 0) >= holes.length) continue;
        const quality = workbookQuality([{ number: w.number, day: w.day, dayLabel: `Day ${w.day}`, pageOfDay: w.page.number, type: w.page.type, qrToken: "token-000000000001", attempts: 1, fit: { status: "fits" }, questions: trial, ...(trialContent ? { content: trialContent } : {}) }]);
        if (quality.issues.some(i => ["coverage", "step", "range", "variety", "repeat", "challenge"].includes(i.kind))) continue;
        const fit = await fitCheck.fits(trialPage, book);
        if (!fit.ok) continue;
        slot.contract = c; w.page.itemContracts = Object.fromEntries(w.slots.map(s => [s.id, s.contract ?? null]));
        return trial;
      }
    }
  }
  return questions;
}

const sameFit = (a: FitResult, b: FitResult) => JSON.stringify(a) === JSON.stringify(b);

async function trialBudget(input: GenerateInput, fitCheck: FitCheck, trials: FitTrials, work: PageWork[]): Promise<boolean> {
  const book: FitBook = { id: input.workbookId, childId: input.childId, number: input.number, levels: [input.plan.level], profileBuild: input.profileBuild };
  const unsure: { page: DraftPage; fit: FitResult }[] = [];
  try {
    if (await fitWorkBudget(input, trials, work)) return false;
    for (const w of work) {
      const page = budgetPage(input, w);
      const fit = await trials.fits(page, book);
      if (!sameFit(fit, await trials.fitsInked(page, book))) unsure.push({ page, fit });
    }
  } finally {
    await trials.close();
  }
  for (const { page, fit } of unsure) if (!sameFit(fit, await fitCheck.fits(page, book))) return false;
  return true;
}

async function budgetWork(input: GenerateInput, fitCheck: FitCheck): Promise<ReturnType<typeof layOut> & { problem: string | null }> {
  const laid = layOut(input);
  if (!fitCheck.trials || input.itemPolicy !== "approved-v1" || !input.book || laid.work.every(w => w.page.capacityChecked)) return { ...laid, problem: await fitWorkBudget(input, fitCheck, laid.work) };
  const again = structuredClone(laid);
  if (await trialBudget(input, fitCheck, fitCheck.trials(), laid.work)) return { ...laid, problem: null };
  return { ...again, problem: await fitWorkBudget(input, fitCheck, again.work) };
}

export class CapacityProblem extends Error {}

function requiredTimeExtras(input: GenerateInput, work: PageWork[]): void {
  if (input.plan.personal?.adjustments.requiredMinutes == null) return;
  for (const day of input.plan.days) {
    const target = day.time?.target;
    if (target === undefined) continue;
    const pages = work.filter(w => w.day === day.day && !w.page.extraPractice);
    const minutes = () => generatedDayTime(pages.map(w => budgetPage(input, w))).requiredMinutes;
    const challenges = pages.flatMap(w => w.page.parts.flatMap((part, index) => part.kind === "challenge" ? [{ w, indices: [index] }] : []));
    const practice = [...pages].reverse().filter(w => w.page.parts.some(part => part.kind === "practice"))
      .map(w => ({ w, indices: w.page.parts.map((_, index) => index) }));
    for (const { w, indices } of [...challenges, ...practice]) {
      if (minutes() <= target + 1e-9) break;
      w.page = { ...w.page, parts: w.page.parts.map((part, index) => indices.includes(index) ? { ...part, extra: true } : part) };
    }
  }
}

export async function prepareWorkbookCapacity(input: GenerateInput, fitCheck: FitCheck): Promise<WorkbookPlan> {
  const { work, problem } = await budgetWork(input, fitCheck);
  if (problem) throw new CapacityProblem(problem);
  requiredTimeExtras(input, work);
  const withPanelAttempts = (w: PageWork) => {
    const attempts = w.panels.filter((p) => p.attempt !== undefined).map((p) => [p.id, p.attempt!] as const);
    return attempts.length ? { ...w.page, panelAttempts: Object.fromEntries(attempts) } : w.page;
  };
  return { ...input.plan, extraPractice: work.filter(w=>w.page.extraPractice).map(withPanelAttempts), days: input.plan.days.map(d=>({ ...d, pages:d.pages.map(p=>withPanelAttempts(work.find(w=>w.day===d.day && w.page.number===p.number)!)) })) };
}

export async function generateWorkbook(input: GenerateInput, deps: GenerateDeps): Promise<GenerateResult> {
  const result = await generate(input, deps, null);
  if (result.status === "written") throw new Error("a whole book was asked for, and only some pages were written");
  return result;
}

export type PagesResult =
  | { status: "written"; cover: GeneratedPage; pages: GeneratedPage[] }
  | { status: "paused"; done: number; total: number }
  | { status: "refused"; reason: string };

export async function generateWorkbookPages(input: GenerateInput, deps: Omit<GenerateDeps, "sample">, numbers: readonly number[]): Promise<PagesResult> {
  if (numbers.length === 0) return { status: "refused", reason: "no pages were asked for" };
  const result = await generate(input, deps, new Set(numbers));
  if (result.status === "stored") throw new Error("only some pages were asked for, and a whole book was stored");
  return result;
}

async function generate(input: GenerateInput, deps: GenerateDeps, only: ReadonlySet<number> | null): Promise<GenerateResult | Extract<PagesResult, { status: "written" }>> {
  if (!isUuid(input.workbookId)) return { status: "refused", reason: "the workbook id is not a UUID" };
  if (!isUuid(input.childId)) return { status: "refused", reason: "the child id is not a UUID" };
  if (input.plan.days.length === 0) return { status: "refused", reason: "the plan has no days" };

  if (input.itemPolicy === "approved-v1") input = { ...input, plan: workbookCapacityPlan(input.curriculum, input.plan) };
  const { work, backCover, total, problem: capacityProblem } = await budgetWork(input, deps.fit);
  if (capacityProblem) return { status: "refused", reason: capacityProblem };
  requiredTimeExtras(input, work);
  const byNumber = new Map(work.map((w) => [w.number, w]));
  if (only) {
    for (const n of only) {
      const w = byNumber.get(n);
      if (!w || w.page.extraPractice || w.slots.length === 0) return { status: "refused", reason: `page ${n} is not a day page with questions` };
    }
  }
  const target = only ? work.filter((w) => only.has(w.number)) : work;
  const kept = new Map((await deps.pages?.load() ?? []).map((p) => [p.number, p]));
  for (const p of kept.values()) {
    const problem = keptPageProblem(input, byNumber.get(p.number), p);
    if (problem) throw new ResumeMismatch(problem);
    if (only && !only.has(p.number)) throw new ResumeMismatch(`kept page ${p.number} is not one of the pages to write`);
  }
  const pinned = new Set(deps.sample?.pages ?? []);
  for (const n of pinned) if (!kept.has(n)) throw new ResumeMismatch(`the first page ${n} the parent saw is not kept`);
  const spentBefore = await deps.attempts?.load() ?? new Map<string, number>();
  for (const key of spentBefore.keys()) {
    const [page, id] = [Number(key.slice(0, key.indexOf(":"))), key.slice(key.indexOf(":") + 1)];
    const w = byNumber.get(page);
    if (!w || ![...w.slots, ...w.panels].some((x) => x.id === id)) throw new ResumeMismatch(`the attempts kept for page ${page}, slot ${id} name a slot the plan does not have`);
  }
  for (const w of work) {
    w.tries.max = deps.attempts?.max ?? Infinity;
    for (const id of [...w.slots.map((x) => x.id), ...w.panels.map((x) => x.id)]) {
      const n = spentBefore.get(`${w.number}:${id}`);
      if (n) w.tries.used.set(id, n);
    }
  }
  const open = target.filter((w) => !kept.has(w.number) && w.slots.length > 0);
  if (deps.calls && open.length > 0) {
    const numbers = open.map((w) => w.number);
    const openByNumber = new Map(open.map((w) => [w.number, w]));
    for (const c of await deps.calls.load(numbers)) {
      const w = openByNumber.get(c.page);
      if (!w) throw new ResumeMismatch(`a call kept for page ${c.page} is of a page the plan does not have to write`);
      const ids = new Set([...w.slots, ...w.panels].map((x) => x.id));
      const first: CallAsk = { name: PAGE_CALL, slots: w.slots.map((x) => x.id), panels: w.panels.map((x) => x.id) };
      const ask = c.call.ask as CallAsk | undefined;
      const fits = c.seq === 0 ? sameAsk(ask, first) : !!ask && LATER_CALLS.includes(ask.name) && [...ask.slots, ...ask.panels].every((id) => ids.has(id));
      if (!fits) throw new ResumeMismatch(`page ${w.number}: its kept call ${c.seq} is ${askText(ask)}, which the plan's page does not make`);
      w.calls.kept.set(c.seq, c.call);
    }
    for (const [key, verdict] of await deps.calls.solves(numbers)) openByNumber.get(Number(key.slice(0, key.indexOf(":"))))?.solves.set(key, verdict);
  }
  const used = new Set([...kept.values()].map((p) => p.qrToken));
  if (deps.sample) {
    if (used.has(deps.sample.coverToken)) throw new ResumeMismatch("the cover's QR code is used by a kept page");
    used.add(deps.sample.coverToken);
  }
  const tokens = Array.from({ length: total }, (_, i) => kept.get(i + 1)?.qrToken ?? (i === 0 && deps.sample ? deps.sample.coverToken : null) ?? (() => {
    let t = deps.qrToken();
    for (let tries = 0; used.has(t) && tries < 1000; tries++) t = deps.qrToken();
    used.add(t);
    return t;
  })());
  const book: FitBook = { id: input.workbookId, childId: input.childId, number: input.number, levels: [input.plan.level], profileBuild: input.profileBuild };

  const plain = (n: number, type: BookPageType): GeneratedPage => ({
    number: n, type, dayLabel: null, day: null, pageOfDay: null, qrToken: tokens[n - 1], fit: { status: "not-needed" }, attempts: 0, questions: [],
    ...(input.book ? { content: bookPageContent({ curriculum: input.curriculum, plan: input.plan, child: input.book.child, workbook: input.number, type, number: n }) } : {}),
  });
  let memory: BookMemory | null = input.book ? { texts: new Map(), keys: new Map(), shapes: new Map(), shapeText: new Map(), codeShapes: new Map() } : null;
  if (memory) for (const n of [...pinned].sort((a, b) => a - b)) remember(memory, n, kept.get(n)!.questions);
  const finished = new Map<number, GeneratedPage>();
  for (const w of target) if (kept.has(w.number)) finished.set(w.number, kept.get(w.number)!);
  if (finished.size > 0) deps.progress?.(finished.size, target.length);
  const writePage = async (w: PageWork, first: PageCall | null, memory: BookMemory | null): Promise<GeneratedPage> => {
    const qrToken = tokens[w.number - 1];
    const page = { number: w.number, type: w.page.type, dayLabel: w.page.extraPractice ? "Extra practice" : `Day ${w.day}`, day: w.page.extraPractice ? null : w.day, pageOfDay: w.page.extraPractice ? null : w.page.number, qrToken };
    let examples: (QuestionPackage | null)[] = [];
    const check = async (questions: GeneratedQuestion[]) => {
      let fit = await deps.fit.fits(fitPage(w, qrToken, questions, contentOf(input, w, questions, examples)), book);
      const writerPanel = w.panels.some(p => !contractFor(input, w, panelSlot(w, p), p.attempt ?? 0));
      if (input.itemPolicy === "approved-v1" && (w.slots.some(s=>s.existing) || writerPanel)) {
        w.page.fillingComplete=true;
        for(let extra=w.page.extraGap ?? 0;lacksOnlyFullness(fit) && extra<=48;extra+=4) {
          w.page.extraGap=extra;
          fit=await deps.fit.fits(fitPage(w,qrToken,questions,contentOf(input,w,questions,examples)),book);
        }
      }
      return fit;
    };
    let result: GeneratedPage;
    if (w.slots.length === 0 || !first) {
      const content = contentOf(input, w, []);
      result = { ...page, fit: { status: "not-needed" }, attempts: 0, questions: [], ...(content ? { content } : {}), ...(w.layout?.omissions.length ? { omissions: w.layout.omissions } : {}) };
    } else {
      const pass = await firstPass(input, deps, w, memory, first);
      let questions = pass.questions;
      examples = pass.examples;
      let fit = await check(questions);
      let attempts: 1 | 2 = 1;
      const room = roomFit(fit);
      const shorter = room.ok || room.problems.every(p => p.kind === "fullness") ? null : await shorterRewrite(input, deps, w, questions, shorterNote(input, w, questions, room.problems), memory);
      if (shorter) {
        questions = shorter;
        fit = await check(questions);
        attempts = 2;
      }
      const rowRepair = await repairFinalRows(input, w, work, questions, examples, deps.fit, book);
      if (rowRepair !== questions) { questions = rowRepair; fit = await check(questions); }
      if (!roomFit(fit).ok) {
        const paired = pairedTall(input, w, questions);
        const pairedFit = paired ? await check(paired) : null;
        if (paired && pairedFit && roomFit(pairedFit).ok) {
          questions = paired;
          fit = pairedFit;
        }
      }
      const leftOut: { question: GeneratedQuestion; slot: Slot; reason: string }[] = [];
      let kept = questions;
      let left = fit;
      for (let room = roomFit(left); !room.ok && !room.problems.every(p => p.kind === "fullness") && kept.length > 1; room = roomFit(left)) {
        const candidates = input.itemPolicy === "approved-v1" ? kept.filter(q=>q.existing) : kept;
        const selected = toLeaveOut(candidates, room.problems);
        const out = selected ? {...selected,index:kept.indexOf(candidates[selected.index])} : null;
        if (!out) break;
        leftOut.push({ question: kept[out.index], slot: w.slots.find((x) => x.id === kept[out.index].slot)!, reason: out.reason });
        kept = renumbered(kept.filter((_, k) => k !== out.index));
        left = await check(kept);
      }
      const leftRoom = roomFit(left);
      if ((leftRoom.ok || leftRoom.problems.every(p => p.kind === "fullness")) && leftOut.length > 0) {
        questions = kept;
        fit = left;
      } else leftOut.length = 0;
      const content = contentOf(input, w, questions, examples);
      const omissions = omissionsWith(w, leftOut);
      result = {
        ...page, fit: pageFitOf(fit, questions), attempts, questions,
        panelExamples: examples,
        ...(input.itemPolicy === "approved-v1" ? { expected: w.slots.map(s => ({ slot: s.id, part: s.part.kind, place: s.place, ...slotSteps(input, s, w.day) })) } : {}),
        ...(content ? { content } : {}), ...(omissions.length ? { omissions } : {}),
        ...(leftOut.length ? { leftOut: leftOut.map((x) => ({ slot: x.question.slot, part: x.question.part, text: x.question.package?.text ?? null, reason: x.reason })) } : {}),
      };
    }
    return result;
  };
  for (const day of input.plan.days) {
    if (only && target.every((w) => finished.has(w.number))) break;
    const pagesOfDay = target.filter((w) => w.day === day.day);
    if (pagesOfDay.length === 0) continue;
    const before = memory;
    const seen = memory ? cloneMemory(memory) : null;
    const turns = pagesOfDay.map(() => {
      let settle!: (error?: unknown) => void;
      const done = new Promise<void>((resolve, reject) => { settle = (error) => (error === undefined ? resolve() : reject(error)); });
      done.catch(() => undefined);
      return { done, settle };
    });
    await runWorkbookPool(pagesOfDay.map((w, k) => ({ w, k })), deps.concurrency ?? 1, async ({ w, k }) => {
      try {
        const kept = finished.get(w.number);
        const first = kept || w.slots.length === 0 ? null : await pageCall(input, deps, w, before);
        if (k > 0) await turns[k - 1].done;
        const page = kept ?? await writePage(w, first, seen);
        const unread = [...w.calls.kept.keys()].filter((seq) => seq >= w.calls.next);
        if (!kept && unread.length > 0) throw new ResumeMismatch(`page ${w.number} has kept call ${unread.join(", ")}, which the plan's page does not make`);
        if (!kept) {
          await deps.pages?.save(page);
          finished.set(w.number, page);
          deps.progress?.(finished.size, target.length);
        }
        if (seen && !pinned.has(w.number)) remember(seen, w.number, page.questions);
        turns[k].settle();
      } catch (error) {
        turns[k].settle(error ?? new Error("a page failed"));
        throw error;
      }
    }, () => deps.stop?.() ?? false);
    if (pagesOfDay.some((w) => !finished.has(w.number))) return { status: "paused", done: finished.size, total: target.length };
    memory = seen;
  }
  if (only) {
    const stored = deps.pages ? new Map((await deps.pages.load()).map((p) => [p.number, p])) : finished;
    const pages = target.map((w) => {
      const page = stored.get(w.number);
      if (!page) throw new Error(`day page ${w.number} is not stored`);
      return page;
    });
    return { status: "written", cover: plain(1, "cover"), pages };
  }
  if (deps.pages) {
    const stored = new Map((await deps.pages.load()).map((p) => [p.number, p]));
    for (const w of work) {
      const page = stored.get(w.number);
      if (!page) throw new Error(`day page ${w.number} is not stored`);
      finished.set(w.number, page);
    }
  }
  let pages: GeneratedPage[] = [plain(1, "cover"), plain(2, "how-plan"), ...work.map((w) => finished.get(w.number)!)];
  for (let n = backCover; n <= total; n++) pages.push(plain(n, "blank"));

  let quality: BookQuality | undefined;
  if (input.itemPolicy === "approved-v1") {
    const repairKeys=new Set<string>(), repairFrames=new Set<string>();
    const reviewed = await checkWholeBook(pages, async (page, issues) => {
      const w = byNumber.get(page.number);
      if (!w || pinned.has(page.number)) return null;
      let examples = page.panelExamples ?? [];
      const swapped = new Set<number>();
      if (issues.some((i) => i.kind === "repeat" && /^the worked example repeats/.test(i.reason))) {
        const keysOf = (ps: GeneratedPage[]) => ps.flatMap((p) => (p.panelExamples ?? []).flatMap((e) => (e ? [taskIdentity(e)] : [])));
        const earlier = new Set(keysOf(pages.filter((p) => p.number < page.number)));
        const taken = new Set([...keysOf(pages), ...repairKeys,
          ...pages.flatMap((p) => p.questions.flatMap((q) => (q.package && q.place !== "warm-up" ? [taskIdentity(q.package)] : [])))]);
        examples = examples.map((e, k) => {
          const panel = w.panels[k];
          if (!e || !panel || !earlier.has(taskIdentity(e))) return e;
          const fresh = unusedPanelExample(input, w, panel, e, taken);
          if (!fresh) return e;
          taken.add(taskIdentity(fresh));
          repairKeys.add(taskIdentity(fresh));
          swapped.add(k);
          return fresh;
        });
      }
      const keyOf=(pkg:QuestionPackage)=>taskIdentity(pkg);
      const current=[...page.questions];
      const questions = page.questions.map((q,index) => {
        const named=(i:{reason:string})=>/\bquestion \d+ /.test(i.reason);
        const fixable=issues.filter(i=>i.kind!=="time" && i.kind!=="intro");
        if (fixable.every(i=>i.kind === "repeat" || named(i)) && !fixable.some(i=>i.reason.includes(`question ${q.number} `))) return q;
        const slot=w.slots.find(s=>s.id===q.slot);
        if(!slot || q.existing) return q;
        const counts=new Map<string,number>();
        const kindOf=(o:{itemPlan?:ItemPlan|null;package:QuestionPackage|null})=>typeKey(page,{itemPlan:o.itemPlan ?? undefined,package:o.package});
        for(const other of current) if(other.package && other.place!=="warm-up") counts.set(kindOf(other),(counts.get(kindOf(other)) ?? 0)+1);
        const limit=Math.ceil(current.filter(q=>q.package && q.place!=="warm-up").length/2);
        const forms=()=>new Set(current.flatMap(o=>o.package && o.place!=="warm-up" ? [printedForm(o.package)] : []));
        const fewForms=issues.some(i=>/contexts? or formats?/.test(i.reason)) && forms().size<3 && !!q.package && q.place!=="warm-up" && current.filter(o=>o.package && printedForm(o.package)===printedForm(q.package!)).length>=2;
        const frameAgain=issues.some(i=>i.reason.startsWith(`question ${q.number} uses the sentence frame`) || /sentence frame/.test(i.reason) && i.reason.includes("times") && !!q.package && i.reason.includes(`"${sentenceFrameOf(q.package)}"`));
        if(fixable.every(i=>i.kind==="variety") && q.package && (counts.get(kindOf(q)) ?? 0)<=limit && !fewForms && !frameAgain) return q;
        const others=pages.flatMap(p=>p.questions.filter(other=>p.number!==page.number || other.number!==q.number)).concat(current.slice(0,index));
        const keys=new Set([...others.flatMap(other=>other.package && other.place!=="warm-up" ? [keyOf(other.package)] : []), ...pages.flatMap(p=>(p.panelExamples ?? []).flatMap(e=>e ? [keyOf(e)] : []))]);
        const frames=new Set(others.flatMap(other=>other.package && wordedTask(other.package) ? [storyFrame(other.package.text)] : []));
        for(const attempt of [...Array.from({length:128},(_,k)=>k+2), ...Array.from({length:96},(_,k)=>LATE_ATTEMPT+k)]) {
          const c=contractFor(input,w,slot,attempt);
          if(!c || c.source!=="code") continue;
          const b=buildPlannedItem(c,c.item,{id:q.package?.id ?? `${input.workbookId}:${page.number}:${q.slot}`,workbookId:input.workbookId,page:page.number,question:q.number,level:input.plan.level,skills:[c.item.skill]});
          if(!b.package || b.check.status==="failed" || levelRange(b.package, input) || dayProblem(input, b.package, w.day,slot.place ?? "")) continue;
          if(keys.has(keyOf(b.package)) || repairKeys.has(keyOf(b.package)) || wordedTask(b.package) && !c.template && (frames.has(storyFrame(b.package.text)) || repairFrames.has(storyFrame(b.package.text)))) continue;
          const type=kindOf({itemPlan:c,package:b.package}),old=q.package ? kindOf(q) : "";
          if(slot.place!=="warm-up" && current.length>=3 && (counts.get(type) ?? 0)-(type===old ? 1 : 0)>=limit) continue;
          if(fewForms && forms().has(printedForm(b.package))) continue;
          const sentence=sentenceFrameOf(b.package);
          if(sentence && current.some((o,k)=>k!==index && o.package && sentenceFrameOf(o.package)===sentence)) continue;
          const stem=stemOf(b.package);
          if(stem && current.filter((o,k)=>k!==index && o.package && o.place!=="warm-up" && stemOf(o.package)===stem).length>=2) continue;
          if(tooEasyStory(input,slot,c,b.package)) continue;
          if(c.template && slot.place!=="challenge" && slot.place!=="warm-up" && current.filter((o,k)=>k!==index && o.place!=="warm-up" && o.place!=="challenge" && o.itemPlan?.template && o.itemPlan.template.skill===c.template!.skill && o.itemPlan.template.step===c.template!.step && o.itemPlan.template.index===c.template!.index).length>=2) continue;
          if(slot.place==="challenge" && c.template && current.some((o,k)=>k!==index && o.itemPlan?.template && o.itemPlan.template.skill===c.template!.skill && o.itemPlan.template.step===c.template!.step && o.itemPlan.template.index===c.template!.index)) continue;
          if(sentence && pages.filter(p=>p.day===page.day && p.number!==page.number).flatMap(p=>p.questions).filter(o=>o.package && o.place!=="warm-up" && sentenceFrameOf(o.package)===sentence).length + current.filter((o,k)=>k!==index && o.package && sentenceFrameOf(o.package)===sentence).length>=2) continue;
          const fresh={...q,check:b.check,package:b.package,itemPlan:c};
          slot.contract = c;
          current[index]=fresh;
          repairKeys.add(keyOf(b.package));
          if(wordedTask(b.package)) repairFrames.add(storyFrame(b.package.text));
          return fresh;
        }
        return q;
      });
      const finalQuestions = await repairFinalRows(input, w, work, questions, examples, deps.fit, book);
      const content = withIntros(contentOf(input, w, finalQuestions, examples), issues);
      const swappedPlaces = new Set([...swapped].map((k) => w.page.compactPanel && w.panels[k].place === "watch-one" ? "reminder" : w.panels[k].place));
      if (content?.kind === "day" && page.content?.kind === "day") {
        const old = page.content.blocks.filter(b=>PANEL_SLOTS.includes(b.slot) && !swappedPlaces.has(b.slot));
        for (const block of content.blocks.filter(b=>PANEL_SLOTS.includes(b.slot) && !swappedPlaces.has(b.slot))) {
          const index = old.findIndex(b=>b.slot===block.slot);
          if (index>=0) Object.assign(block,structuredClone(old.splice(index,1)[0]));
        }
      }
      const fit = await deps.fit.fits(fitPage(w, page.qrToken, finalQuestions, content), book);
      return { ...page, questions: finalQuestions, ...(swapped.size ? { panelExamples: examples } : {}), ...(content ? { content } : {}), fit: pageFitOf(fit, finalQuestions) };
    });
    quality = reviewed.quality;
    quality = withPersonalIssues(input, reviewed.pages, quality);
    const printed = await leaveOffFailed(reviewed.pages, (p) => { const w = byNumber.get(p.number); return w ? deps.fit.fits(fitPage(w, p.qrToken, p.questions, p.content ?? null), book) : null; });
    pages = printed.pages;
    if (printed.changed) quality = withPersonalIssues(input, pages, workbookQuality(pages));
    const minutes = quality.days.map(d => d.minutes).filter(m => m > 0);
    if (minutes.length) {
      const about = Math.round(minutes.reduce((a, b) => a + b, 0) / minutes.length / 5) * 5;
      const range = { min: about, max: about };
      pages = pages.map(p => p.content && (p.content.kind === "how-plan" || p.content.kind === "cover") ? { ...p, content: { ...p.content, minutes: range } } : p);
    }
  }
  const questions = pages.flatMap((p) => p.questions);
  const draft: GeneratedWorkbook = attachWorkbookMayaOperations({
    ...book,
    model: deps.ai.model,
    ...(deps.questionGates?.unavailable ? { gatesUnavailable: true } : {}),
    pages,
    ...(quality ? { quality } : {}),
    counts: {
      pages: pages.length,
      questions: questions.length,
      checked: questions.filter((q) => q.check.status === "checked").length,
      notChecked: questions.filter((q) => q.check.status === "not-checked").length,
      failed: questions.filter((q) => q.check.status === "failed").length,
      failedPages: pages.filter((p) => p.fit.status === "failed").length,
    },
  });
  const saved = await deps.store.save(draft);
  return saved.status === "saved" ? { status: "stored", draft } : saved;
}

function editNumbers(value: unknown): number[] {
  if (typeof value === "number") return [value];
  if (Array.isArray(value)) return value.flatMap(editNumbers);
  if (value && typeof value === "object") return Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).flatMap(([, v]) => editNumbers(v));
  return [];
}

export async function reviseWorkbookPage(input: GenerateInput, deps: GenerateDeps, page: GeneratedPage,
  change: { question: number | number[] | null; note: string; item?: unknown; items?: Record<number, unknown> }): Promise<GeneratedPage> {
  if (page.questions.some(q => q.itemPlan)) input = { ...input, itemPolicy: "approved-v1" };
  const w = layOut(input).work.find((x) => x.number === page.number);
  if (!w || !page.content || page.content.kind !== "day") throw new Error("This page has no questions to rewrite.");
  const targets = page.questions.filter((q) => change.question === null || (Array.isArray(change.question) ? change.question.includes(q.number) : q.number === change.question));
  if (!targets.length) throw new Error("This question is unavailable. Reload the page.");
  const which = targets.map((q) => w.slots.findIndex((s) => s.id === q.slot));
  if (which.some((i) => i < 0)) throw new Error("The page plan changed. Prepare a new workbook.");
  const note = change.note.replace(/(?:Whole page|Question \d+): /g, "");
  const keepNumbers = /keep (?:the )?numbers/i.test(note) || !(/\d|\b(?:change|replace|different|new)\b.{0,25}\b(?:numbers|operands|calculation)\b/i.test(note));
  for (let k = 0; k < which.length; k++) {
    const slot = w.slots[which[k]], old = slot.planned;
    const op = targets[k].package?.operation;
    const operands = op && "operands" in op && op.operands.every(v => typeof v === "number") ? op.operands as number[] : null;
    const numbers = operands && op?.kind === "subtract" ? [operands[0] - operands[1], operands[1]] : operands;
    slot.planned = { use: keepNumbers ? numbers : null, spare: null, name: old?.name ?? "Mia", thing: old?.thing ?? "apples",
      names: PEOPLE.filter(name => name !== input.book?.child), things: [...THINGS] };
    delete slot.aim;
    if (input.itemPolicy === "approved-v1") {
      const saved = targets[k].itemPlan;
      if (!saved && targets[k].existing) { slot.existing = true; slot.contract = null; continue; }
      if (!saved) throw new Error("This question has no saved item policy. Prepare a new workbook.");
      slot.contract = structuredClone(saved);
      slot.contract.item.text = targets[k].package?.text ?? saved.item.text;
      if (!keepNumbers) {
        slot.contract = contractFor(input, w, slot, 1);
        if (!slot.contract) throw new Error("There is no approved replacement for this skill.");
      }
    }
  }
  const currentQuestions = targets.map(q => ({ number: q.number, text: q.package?.text ?? null, data: workbookEditItem(q) }));
  const writer = deps.ai;
  deps = { ...deps, ai: { model: writer.model, json: (request, signal) => writer.json({ ...request,
    system: `${request.system} For an edit, read currentQuestions. Keep each question's numbers, operation and data unless the comment explicitly asks to change them.`,
    content: request.content.map(part => part.type === "text" ? { ...part, text: JSON.stringify({ ...JSON.parse(part.text), currentQuestions }) } : part),
  }, signal) } };
  const built: BuiltQuestion[] = [];
  let examples: (QuestionPackage | null)[] = [];
  const manual = change.items ?? (change.item !== undefined ? { [targets[0].number]: change.item } : {});
  const aiWhich = which.filter((_, k) => !Object.hasOwn(manual, targets[k].number));
  const result = aiWhich.length ? await writeSlots(input, deps, w, aiWhich, change.note, "workbook_page_redo",
    change.question === null ? w.panels : [], null,
    page.questions.filter((q) => !targets.includes(q)).flatMap((q) => q.package ? [q.package.text] : []), { skipSolve: true }) : null;
  if (result) examples = result.examples.map((b) => {
    if (b.check.status === "failed") throw new Error(b.check.reason);
    return b.package;
  });
  for (let k = 0; k < targets.length; k++) {
    const q = targets[k], slot = w.slots[which[k]];
    if (!Object.hasOwn(manual, q.number)) { built.push(result!.built[aiWhich.indexOf(which[k])]); continue; }
    const raw = manual[q.number] as { text?: unknown; easier?: { text?: unknown } };
    if (input.itemPolicy === "approved-v1" && slot.contract?.source === "code" && raw.text !== slot.contract.item.text) throw new Error("Code writes this drill. Change its numbers through the approved builder.");
    const storyText = slot.contract?.source === "story" ? slot.contract.item.text : !slot.contract && q.codeText ? q.codeText : null;
    if (typeof raw.text === "string" && (storyText ? raw.text !== storyText : isNumberStory(raw.text) && raw.text !== q.package?.text))
      throw new Error("Stories print the generator's own wording. Change the numbers or regenerate the question instead.");
    const builder = input.itemPolicy === "approved-v1" && !slot.existing ? (raw: unknown, place: Parameters<typeof buildQuestion>[1]) => slot.contract ? buildPlannedItem(slot.contract, raw, place) : unapprovedBuild() : buildQuestion;
    const b = builder(raw, { id: q.package?.id ?? `${input.workbookId}:p${page.number}q${q.number}`,
      workbookId: input.workbookId, page: page.number, question: q.number, level: input.plan.level,
      skills: slot.contract ? [...new Set([slot.contract.item.skill, ...slot.part.skills])] : slot.part.skills, signs: skillSigns(input.curriculum, input.plan.level, slot.contract ? slot.contract.item.skill : slot.part.skills[0]), story: !!slot.place && STORY_CHECK_PLACES.has(slot.place) });
    if (b.package && typeof raw.text === "string") {
      b.package.text = raw.text;
      if (input.itemPolicy !== "approved-v1" || slot.contract?.source !== "code" && slot.contract?.source !== "story" && !q.codeText) b.package.textSource = "human";
      if (b.package.easierExample && typeof raw.easier?.text === "string") b.package.easierExample.text = raw.easier.text;
      const codeCheck = checkQuestionPackage(b.package);
      if (codeCheck.status !== "checked") throw new Error("The code cannot derive and check every answer from these fields.");
      const problem = kindProblem(b.package, raw as Record<string, unknown>)
        ?? (slot.place && STORY_CHECK_PLACES.has(slot.place) ? storyProblem(raw.text) : quantityStoryProblem(raw.text));
      if (problem) b.check = { status: "failed", reason: problem };
    }
    built.push(b);
  }
  for (let k = 0; k < built.length; k++) {
    const b = built[k], q = targets[k], slot = w.slots[which[k]];
    if (b.check.status === "failed" || !b.package) throw new Error(b.check.status === "failed" ? b.check.reason : "The question could not be made.");
    b.package = { ...b.package, id: q.package?.id ?? b.package.id,
      ref: { source: "workbook", workbookId: input.workbookId, page: page.number, question: q.number } };
    if (Object.hasOwn(manual, q.number) && b.check.status !== "checked") throw new Error("The code cannot derive every answer from these fields.");
    b.package = withWorkbookMayaOperation(b.package);
    const previous = q.package ? printedWorkbookQuestion(q.package) : null, edited = printedWorkbookQuestion(b.package);
    if (!Object.hasOwn(manual, q.number) && keepNumbers && JSON.stringify(edited.operation) !== JSON.stringify(previous?.operation)) throw new Error("The rewrite changed the numbers. Try again and ask to keep the calculation.");
    if (!Object.hasOwn(manual, q.number) && keepNumbers && !previous?.operation && JSON.stringify(editNumbers([edited.item?.checks, edited.item?.figure])) !== JSON.stringify(editNumbers([previous?.item?.checks, previous?.item?.figure]))) throw new Error("The rewrite changed the numbers. Try again and ask to keep the calculation.");
    const format = b.package.item?.format;
    if (slot.place && STRICT_SLOTS.includes(slot.place) && format && !SLOT_FORMATS[slot.place]?.includes(format)) throw new Error("The question does not fit this part of the page.");
    const problem = levelRange(b.package, input)
      ?? (input.itemPolicy === "approved-v1" ? dayProblem(input, b.package, w.day, slot.place ?? "") : null) ?? writtenTwoWaysProblem(input.plan.level, slot.place, b.package)
      ?? (slot.place === "spot-the-error" && !isStepItem(b.package) ? samProblem(b.package, input.plan.level) : null);
    if (problem) throw new Error(problem);
  }
  await Promise.all([...built, ...examples.filter((p): p is QuestionPackage => p !== null).map((p) => ({ package: p }))].map(async (b) => {
    if (!b.package) return;
    const pkg = b.package;
    const dispatch = () => solveCheck(deps.solver, pkg, deps.solveTimeLimitMs ?? SOLVE_TIME_LIMIT_MS, deps.now);
    const log = deps.editCall ? await deps.editCall("solve", pkg.id, pkg, dispatch) : await dispatch();
    if (log) {
      deps.onSolve?.(log);
      if (log.verdict.status !== "agreed") throw new Error(solveReason(log.verdict));
    }
  }));
  const questions = page.questions.map((q) => {
    const k = targets.indexOf(q);
    return k < 0 ? q : { ...q, package: built[k].package, check: built[k].check, ...(w.slots[which[k]].contract ? { itemPlan: w.slots[which[k]].contract! } : {}) };
  });
  const content = structuredClone(page.content);
  if (change.question === null) {
    const made = contentOf(input, w, questions, examples);
    if (!made || made.kind !== "day") throw new Error("The page could not be laid out.");
    content.blocks = made.blocks.map((b, k) => (content.blocks[k]?.intro ? { ...b, intro: content.blocks[k].intro } : b));
  } else {
    const { pageFigure } = await import("@/lib/workbook-book");
    for (const block of content.blocks) {
      for (let k = 0; k < targets.length; k++) {
        const number = targets[k].number;
        const at = block.items.indexOf(number);
        if (at < 0) continue;
        const pkg = built[k].package!;
        const figure = pageFigure(pkg.item?.figure);
        if (!block.figures && figure) block.figures = block.items.map(() => null);
        if (block.figures) block.figures[at] = figure;
        if (block.hints) block.hints[at] = null;
        if (block.missing) block.missing = block.missing.filter((m) => m.number !== number);
        if (block.slot === "spot-the-error") {
          const made = contentOf(input, w, questions);
          if (made?.kind === "day") Object.assign(block, made.blocks.find((b) => b.slot === block.slot));
        }
      }
    }
  }
  const next = { ...page, questions, content, ...(change.question === null ? {panelExamples:examples} : {}), fit: { status: "fits" } as PageFit };
  const broken = warmUpShareProblems(input.curriculum, input.plan, [next]);
  if (broken.length && !warmUpShareProblems(input.curriculum, input.plan, [page]).length) throw new Error(`This edit was not saved: ${broken[0].reason}.`);
  const fit = await deps.fit.fits(fitPage(w, page.qrToken, questions, content), {
    id: input.workbookId, childId: input.childId, number: input.number, levels: [input.plan.level], profileBuild: input.profileBuild,
  });
  const pageFit = pageFitOf(fit, questions);
  if (pageFit.status === "failed") throw new Error(`The page does not fit: ${pageFit.problems.map((p) => p.reason).join(" ")}`);
  return { ...next, fit: pageFit };
}
