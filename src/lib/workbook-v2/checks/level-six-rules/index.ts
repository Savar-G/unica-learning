import { authoredFractionRewrites } from "../../bank/authored-example";
import { approvedAlignedSubtraction, approvedUngroupedPractice, bareUnitSymbols, checkLadder, checkLadderFace, checkStory, checkSolutionTrivial, checkTrivial, groupedDivisionForm, newSkill, topicFits } from "./content";
import { exerciseExpressions, storyArithmetic, storyStructure } from "./exercise-math";
import { checkSheetSizeJumps, checkSize, checkSolutionRange, checkStandaloneLcm, isWholeMinusMixedProduct, isWholeMinusMixedTeachingRow } from "./size";
import { arithmeticRun, magnitude, numbers, readableFace, valueKey } from "./numbers";
import { checkInstructions, checkLayout, checkPrintedStories, checkSpelling, printedAnswerGaps } from "./print";
import { checkSheetRepeats, checkVariety, sharedStoryContext, storyCast, storyNames, storyParts, storySettings, storyTemplate, storyWording } from "./variety";
import type { StoryBank } from "../../themes/types";
import type { Region, Report, RuleFace, RuleHit } from "./types";

export type { PrintedFace, RuleFace, RuleHit } from "./types";

export interface LevelSixReview {
  region: Region;
  page: number;
  code: "close-operand-pair" | "denominator-majority";
  reason: string;
}

export function blockingLevelSixHits(hits: readonly RuleHit[], reviews: readonly LevelSixReview[] = []) {
  return hits.filter(hit => hit.rule !== "R1" || hit.code !== "close-operand-pair" && hit.code !== "denominator-majority" ||
    !reviews.some(review => review.region === hit.region && review.page === hit.page &&
      review.code === hit.code && typeof review.reason === "string" && review.reason.trim() !== ""));
}

export function auditLevelSix(faces: readonly RuleFace[], region: Region, stories?: StoryBank) {
  const hits: RuleHit[] = [];
  const denominatorExemptions: { page: number; ladder: string }[] = [];
  const topics = new Map<string, RuleFace[]>();
  const requiredStructures = new Map<RuleFace, string>();
  const at = ({ model }: RuleFace): Report => (rule, code, detail, question) => {
    hits.push({ rule, code, detail, page: model.page, topic: model.topicCode, region, ...(question === undefined ? {} : { question }) });
  };
  for (const face of faces) {
    const { model, items } = face;
    const report = at(face);
    const topic = topics.get(model.topicCode) ?? [];
    topic.push(face);
    topics.set(model.topicCode, topic);
    const rung = face.ladder?.split(/\bContinue\b|\bThen practise\b/i).at(-1);
    const sharedDenominator = rung !== undefined && /\b(?:shared|same|matching|equal|like) denominators?\b/i.test(rung);
    const tenthsConversion = model.topicCode === "6-20" && (model.page === 381 || model.page === 382) &&
      /\bdenominators that already match a decimal place\b/i.test(rung ?? "");
    const repeatedSingleShare = model.topicCode === "6-17" &&
      /\b(?:identifying the whole and the fraction|find(?:ing)? a single share)\b/i.test(rung ?? "");
    const scaleThenServe = model.topicCode === "6-3" && /\bscale an amount by a fraction and then divide it into fractional servings\b/i.test(rung ?? "");
    const requiredStoryStructure = repeatedSingleShare ? "×(#,#)" : scaleThenServe ? "÷(×(#,#),#)" : undefined;
    if (requiredStoryStructure) requiredStructures.set(face, requiredStoryStructure);
    if ((sharedDenominator || tenthsConversion) && face.ladder) denominatorExemptions.push({ page: model.page, ladder: face.ladder });
    checkVariety(items, (rule, code, detail, question) => {
      const ladderDenominator = sharedDenominator || tenthsConversion && detail.startsWith("/10 ");
      if (code !== "denominator-majority" || !ladderDenominator) report(rule, code, detail, question);
    }, requiredStoryStructure);
    checkLadderFace(face, report);
    if (tenthsConversion) {
      const parts = new Map<string, number>();
      const worked = face.solution && numbers(face.solution.split("=")[0])[0]?.split(/ +/).at(-1);
      if (worked) parts.set(worked, 1);
      for (const item of items) {
        const part = numbers(readableFace(item.face))[0]?.split(/ +/).at(-1);
        if (!part?.endsWith("/10")) continue;
        const count = (parts.get(part) ?? 0) + 1;
        parts.set(part, count);
        if (count > 2) report("R1", "reused-tenths-fraction-part", `The fraction part ${part} occurs ${count} times on this side`, item.number);
      }
    }
    checkLayout(face, report);
    checkPrintedStories(face, report);
    checkInstructions(face, report);
    checkSpelling(face, region, report);
    if (face.solution) checkSolutionTrivial(face.solution, report);
    const namedReview = /\b(?:start with (?:a short )?(?:same-topic )?review|review at the top)\b/i.test(face.ladder ?? "");
    for (const item of items) {
      if (item.face.kind === "story" || topicFits(model.topicCode, item) || approvedAlignedSubtraction(face, item) || approvedUngroupedPractice(face, item)) continue;
      if (model.topicCode !== "6-19" && namedReview && /(?:^|-)review(?:-|$)/.test(item.rowId)) continue;
      report("R2", model.topicCode === "6-19" ? "outside-topic-operation" : "missing-topic-skill",
        `Practice misses “${model.topicTitle}”: ${readableFace(item.face)}${face.ladder ? `; ladder: ${face.ladder}` : ""}`, item.number);
    }
    for (const item of items) {
      const stored = item.question as { question?: unknown; phrasing?: unknown } | null;
      const phrasing = stories && typeof stored?.question === "string" ? stories.questions.get(stored.question)?.phrasings
        .find(entry => entry.id === stored.phrasing) : undefined;
      for (const symbol of phrasing ? bareUnitSymbols(phrasing.tokens) : []) {
        report("R5", "bare-unit-symbol", `${symbol} prints a unit symbol without the region's unit token`, item.number);
      }
      checkTrivial(item, report, model.instruction, model.topicCode);
      checkStory(item, model.topicCode, report);
      checkLadder(face, item, report);
    }
  }
  const cast = [];
  const sizeBounds = [];
  const structureOwners = new Map<string, RuleFace>();
  const structureStories = new Map<string, { face: RuleFace; text: string }[]>();
  const stemOwners = new Map<string, RuleFace>();
  const castOwners = new Map<string, RuleFace>();
  const wordingOwners = new Map<string, RuleFace>();
  for (const [topic, pages] of topics) {
    const first = pages[0];
    const subtractionOpener = pages.find(face => face.model.page === 125 && isWholeMinusMixedTeachingRow(face));
    const subtractionSolution = subtractionOpener?.solution;
    if (subtractionOpener && (!subtractionSolution || !isWholeMinusMixedProduct(subtractionSolution))) {
      at(subtractionOpener)("R2", "whole-minus-mixed-solution", "Show a whole minus a mixed number inside the group before multiplying.");
    }
    const sizes = pages.map(face => checkSize(face, first.solution, at(face),
      isWholeMinusMixedTeachingRow(face) ? subtractionSolution : undefined));
    const progressionExceptions = checkSheetSizeJumps(pages, sizes, at);
    const firstSheetSizes = sizes.filter(size => size.opener !== null).map(size => size.opener!);
    const max = (values: number[]) => Math.max(0, ...values);
    const opener = firstSheetSizes.length ? {
      commonDenominator: max(firstSheetSizes.map(size => size.commonDenominator)),
      maxOperand: max(firstSheetSizes.map(size => size.maxOperand)),
      decimalPlaces: max(firstSheetSizes.map(size => size.decimalPlaces)),
    } : null;
    const opening = sizes.filter(size => size.opener !== null).flatMap(size => size.difficulty);
    const later = sizes.filter(size => size.opener === null).flatMap(size => size.difficulty);
    const openingDifficulty = max(opening), laterDifficulty = max(later);
    if (opening.length && later.length && laterDifficulty <= openingDifficulty) {
      at(first)("R3", "difficulty-does-not-climb", `Opening demand ${openingDifficulty}; highest later demand ${laterDifficulty}`);
    }
    sizeBounds.push({ topic, commonDenominator: max(sizes.map(size => size.commonDenominator)),
      answerDenominator: max(sizes.map(size => size.answerDenominator)), decimalPlaces: max(sizes.map(size => size.decimalPlaces)),
      opener, solution: sizes[0]?.solution, openingDifficulty, laterDifficulty,
      exceptions: [...sizes.flatMap(size => size.exceptions), ...progressionExceptions],
      ...(topic === "6-4" && { standaloneLcm: checkStandaloneLcm(pages, at) }) });
    const sequences = new Map<string, RuleFace>();
    for (const face of pages) {
      if (face.items.length < 3 || face.items.some(item => item.face.kind === "story")) continue;
      const operands = face.items.map(item => numbers(readableFace(item.face)));
      if (operands.some(row => row.length < 2)) continue;
      const signature = JSON.stringify(operands.map(row => row.map(valueKey)));
      const previous = sequences.get(signature);
      if (previous) {
        at(previous)("R1", "cross-page-operand-pair", `Same ordered operand sets as p${face.model.page}`);
        at(face)("R1", "cross-page-operand-pair", `Same ordered operand sets as p${previous.model.page}`);
      } else sequences.set(signature, face);
    }
    const seenSkills = new Set<string>();
    const seenGroupedDivisionForms = new Set<string>();
    const templates = new Set<string>();
    const actors = new Set<string>();
    const names = new Map<string, number>();
    const settings = new Map<string, number>();
    const skeletonOwners = new Map<string, { face: RuleFace; number: number }>();
    const stories = pages.flatMap(face => face.items.flatMap(item => {
      if (item.face.kind !== "story") return [];
      const text = readableFace(item.face);
      const stem = storyTemplate(text);
      const owner = stemOwners.get(stem);
      if (!owner) stemOwners.set(stem, face);
      else if (owner.model.topicCode !== topic) at(face)("R1", "cross-topic-story-stem",
        `Same story setup as ${owner.model.topicCode} p${owner.model.page}`, item.number);
      const { setup } = storyParts(item);
      const castNames = storyNames(text);
      for (const name of castNames) {
        const count = (names.get(name) ?? 0) + 1;
        names.set(name, count);
        if (count > 2) at(face)("R1", "topic-story-name-cap", `“${name}” appears in ${count} stories in this topic`, item.number);
      }
      for (const setting of storySettings(setup)) {
        const count = (settings.get(setting) ?? 0) + 1;
        settings.set(setting, count);
        if (count > 3) at(face)("R1", "topic-story-setting-cap", `“${setting}” appears in ${count} stories in this topic`, item.number);
      }
      const wording = storyWording(setup, castNames);
      const skeletonOwner = skeletonOwners.get(wording.skeleton);
      if (wording.skeleton && skeletonOwner) at(face)("R1", "topic-story-wording-skeleton",
        `Same wording as p${skeletonOwner.face.model.page} Q${skeletonOwner.number}`, item.number);
      else skeletonOwners.set(wording.skeleton, { face, number: item.number });
      let reportedOverlap = false;
      for (const phrase of wording.sixGrams) {
        const previous = wordingOwners.get(phrase);
        if (!previous) wordingOwners.set(phrase, face);
        else if (!reportedOverlap && previous.model.topicCode !== topic) {
          at(face)("R1", "cross-topic-story-six-gram", `Shares “${phrase}” with ${previous.model.topicCode} p${previous.model.page}`, item.number);
          reportedOverlap = true;
        }
      }
      const key = storyStructure(item);
      const required = requiredStructures.get(face);
      if (key && required && storyArithmetic(item) === required) {
        templates.add(key);
        const reused = (structureStories.get(key) ?? []).find(story =>
          story.face.model.topicCode !== topic && sharedStoryContext(text, story.text));
        if (reused) at(face)("R1", "cross-topic-story-context",
          `Same story context as ${reused.face.model.topicCode} p${reused.face.model.page}: ${key}`, item.number);
      } else if (key && !templates.has(key)) {
        templates.add(key);
        const previous = structureOwners.get(key);
        if (!previous) structureOwners.set(key, face);
        else at(face)("R1", "cross-topic-story-structure",
          `Same story structure as ${previous.model.topicCode} p${previous.model.page}: ${key}`, item.number);
      }
      if (key) structureStories.set(key, [...structureStories.get(key) ?? [], { face, text }]);
      actors.add(storyCast(text));
      return [{ face, item, amounts: numbers(text).map(magnitude) }];
    }));
    if (stories.length) {
      if (templates.size < 4) at(stories[0].face)("R1", "topic-story-template-count", `${templates.size} story structures in ${stories.length} problems; needs 4`);
      if (actors.size < 3) at(stories[0].face)("R1", "topic-story-cast-count", `${actors.size} identified actors across the topic; needs 3`);
      if (actors.size >= 3) {
        const names = [...actors].sort().join(", ");
        const previous = castOwners.get(names);
        if (!previous) castOwners.set(names, stories[0].face);
        else at(stories[0].face)("R1", "cross-topic-story-cast", `Same cast as ${previous.model.topicCode}: ${names}`);
      }
      cast.push({ topic, stories: stories.length, templates: templates.size, cast: [...actors].sort() });
    }
    for (let i = 2; i < stories.length; i++) {
      const triple = stories.slice(i - 2, i + 1);
      const count = Math.min(...triple.map(story => story.amounts.length));
      for (let position = 0; position < count; position++) {
        const values = triple.map(story => story.amounts[position]);
        if (!arithmeticRun(values)) continue;
        at(stories[i].face)("R1", "topic-story-amount-step", `Amount ${position + 1} steps ${values.join(", ")}`, stories[i].item.number);
        break;
      }
    }
    const firstSheet = pages[0]?.model.sheetId;
    for (const face of pages) {
      const { model, items } = face;
      const ownSheet = pages.filter(other => other.model.sheetId === model.sheetId);
      const front = ownSheet.find(other => other.model.side === "front");
      checkSheetRepeats(model.side === "back" ? front : undefined, face, ownSheet, at(face));
      const hasSolution = ownSheet.some(other => other.model.regions.some(region => region.role === "example"));
      if (/\bintroduce\b/i.test(face.ladder ?? "") && !hasSolution) {
        at(face)("R2", "introduced-skill-without-solution", face.ladder!);
      }
      checkSolutionRange(face, ownSheet, at(face));
      if (/\brename fractions\b/i.test(face.ladder ?? "") && face.solution && items.some(item => item.shape === "frac.rewrite-three") &&
          authoredFractionRewrites(face.solution)?.sources.length !== 3) {
        at(face)("R2", "solution-omits-rewrite-inputs", "Show how all three fractions are rewritten to the shared denominator.");
      }
      const workedDivisionForm = face.solution && groupedDivisionForm(face.solution);
      const hasOwnSolution = model.regions.some(region => region.role === "example");
      for (const item of items) {
        const form = topic === "6-7" && item.shape === "frac.expression" &&
          groupedDivisionForm(exerciseExpressions(item)[0] ?? "");
        if (form && !seenGroupedDivisionForms.has(form)) {
          seenGroupedDivisionForms.add(form);
          if (!hasOwnSolution || workedDivisionForm !== form) {
            at(face)("R2", "first-skill-without-solution", `First ${form} practice needs a matching Solution on this page`, item.number);
          }
        }
        const skill = newSkill(item, topic);
        if (skill === "story" || seenSkills.has(skill)) continue;
        seenSkills.add(skill);
        if (!hasSolution && skill === "decimal multiplication") {
          at(face)("R2", "first-skill-without-solution", `First ${skill} practice lacks a Solution on the sheet`, item.number);
        }
      }
      if (model.sheetId === firstSheet && model.side === "front" && !hasSolution) {
        at(face)("R2", "opener-without-solution", "Topic opener lacks a Solution on its first sheet");
      }
      if ((topic === "6-13" || topic === "6-15") && model.regions.some(region => region.role === "example") &&
        !items.some(item => topicFits(topic, item))) at(face)("R2", "solution-and-practice-off-skill", "Worked sheet and practice lack the title skill");
    }
  }
  const gaps = faces.flatMap(face => printedAnswerGaps(face.model, face.printed));
  const minimumGap = gaps.length ? Math.min(...gaps.map(gap => gap.gap)) : null;
  const equalsGaps = { measuredRows: gaps.length, rasterRows: gaps.filter(gap => gap.measuredInk).length, minimumGap };
  return { hits, cast, sizeBounds, denominatorExemptions, equalsGaps };
}

export function assertLevelSixRules(faces: readonly RuleFace[], region: Region, reviews: readonly LevelSixReview[] = []): void {
  const hits = blockingLevelSixHits(auditLevelSix(faces, region).hits, reviews);
  if (hits.length) throw new Error(hits.map(hit =>
    `${hit.region} p${hit.page} ${hit.rule}/${hit.code}${hit.question ? ` Q${hit.question}` : ""} — ${hit.detail}`).join("\n"));
}
