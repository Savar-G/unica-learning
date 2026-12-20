import { hasSetQuestions, setItems } from "../bank/set-questions";
import type { Snapshot, SnapshotSheet } from "../bank/snapshot";
import { contentProblems, contentRulesFor, visibleQuestionKeys, visibleSolutionKeys } from "../checks/content-rules";
import { fixedProjectionAnswerLeaks, fixedProjectionNearDuplicates, fixedProjectionRegionalSpelling, fixedProjectionWholeGroups } from "../checks/fixed-projection-answer-leaks";
import { levelSixPinFindings } from "../checks/level-six-pin-rules";
import { allowsSetQuestionRepeat } from "../checks/set-question-repeats";
import { solutionOverlapProblems } from "../checks/solution-operands";
import type { BookItem, Side } from "../contract";
import { canonicalJson } from "../hash";
import { orderMixedFractionPractice } from "../layout/level-five-pages";
import { DEFAULT_INTEREST } from "../themes/types";
import { bindSheet } from "../themes/sheets";
import { regionalSpellings } from "../themes/regional-spelling";
import { SHAPES } from "../shapes";
import { planPages } from "./build-book";
import { printOrder } from "./items";
import { easyToHard } from "./question-order";

const SIDES: readonly Side[] = ["front", "back"];
const QR = { front: "https://unicalearning.com/set-check-front", back: "https://unicalearning.com/set-check-back" };

export function setOrder(sheet: SnapshotSheet, items: readonly BookItem[], rules: boolean): readonly BookItem[] {
  const order = rules ? easyToHard : printOrder;
  const sorted = SIDES.flatMap(side => {
    const onSide = items.filter(item => item.side === side);
    if (rules && sheet.topic.code === "5-18" && sheet.id === "l5-t18-s09" && side === "front") return onSide;
    if (rules && sheet.topic.code === "5-4" && sheet.id === "l5-t04-s09" && sheet.firstPage === 77 && side === "front") return onSide;
    return order(sheet, side, onSide);
  });
  return orderMixedFractionPractice({ sheet, attempt: 1, items: sorted });
}

function orderProblems(sheet: SnapshotSheet, items: readonly BookItem[], rules: boolean): string[] {
  const printed = setOrder(sheet, items, rules);
  return SIDES.flatMap(side => {
    const own = items.filter(item => item.side === side);
    const form = (list: readonly { question: unknown }[]) => list.map(({ question }) => canonicalJson(question)).join("\n");
    const broken = sheet[side].rows.filter(({ id, shape, limits, items: count }) => {
      const runs = shape.orderedRuns?.(limits, count);
      return runs && !runs.some(run => form(run.map(question => ({ question }))) === form(own.filter(item => item.rowId === id)));
    }).map(({ id }) => `Sheet "${sheet.id}", ${side}: the set questions of the row "${id}" are not a whole run of its table.`);
    return form(printed.filter(item => item.side === side)) === form(own) ? broken
      : [...broken, `Sheet "${sheet.id}", ${side}: the set questions are not in the order of the rows, from easy to hard.`];
  });
}

function printedSetProblems(sheet: SnapshotSheet, items: BookItem[], level: Snapshot["level"], region: string | null, spellings: ReadonlyMap<string, string>): string[] {
  const plan = planPages([{ sheet, items, attempt: 1, levelName: level.name, startsDay: true, qr: QR }], SHAPES);
  const place = (side: Side) => `Sheet "${sheet.id}", ${side}${region ? ` (${region})` : ""}`;
  if (!plan.ok) return plan.problems.map(problem => `Sheet "${sheet.id}": ${problem}`);
  const examples = Object.fromEntries(SIDES.flatMap(side => {
    const { authoredExample: example, rows } = sheet[side];
    return example && rows[0] ? [[side, { example, shape: rows[0].shape.id }]] : [];
  }));
  const variety = level.checkPrintedPinVariety ? levelSixPinFindings(plan.pages, items, examples) : [];
  return [
    ...variety.map(hit => `${place(hit.side)}, ${hit.label}: ${hit.rule} (${hit.detail}).`),
    ...fixedProjectionAnswerLeaks(plan.pages, items).map(hit => `${place(hit.side)}, question ${hit.question} prints its expected answer "${hit.expected}".`),
    ...fixedProjectionNearDuplicates(plan.pages, items).map(hit => `${place(hit.side)}, questions ${hit.first} and ${hit.second} differ only in the last digit of one number.`),
    ...fixedProjectionWholeGroups(plan.pages, items).map(hit => `${place(hit.side)}, question ${hit.question} has a bracketed group "(${hit.group})" with whole value ${hit.value}.`),
    ...fixedProjectionRegionalSpelling(plan.pages, spellings).map(hit => `${place(hit.side)}, ${hit.slot} prints "${hit.word}" and should print "${hit.expected}".`),
  ];
}

export function setQuestionProblems({ level, sheets, stories }: Snapshot): string[] {
  const all = [...sheets.values()];
  if (!level.checkPrintedSetQuestions && !all.some(hasSetQuestions)) return [];
  const rules = contentRulesFor(level) !== undefined;
  const problems = new Set(all.filter(sheet => !hasSetQuestions(sheet)).map(({ id }) => level.checkPrintedSetQuestions
    ? `Sheet "${id}" needs set questions for the printed question check.`
    : `Sheet "${id}" has no set questions, and other sheets of its level do.`));
  for (const region of stories ? stories.packs.keys() : [null]) {
    const spellings = stories && region !== null && level.checkPrintedSetQuestions ? regionalSpellings(stories, region) : new Map<string, string>();
    const owners = new Map<string, { place: string; item?: BookItem }[]>();
    const claim = (keys: readonly string[], place: string, item?: BookItem) => {
      for (const key of new Set(keys)) {
        const earlier = owners.get(key) ?? [];
        if (earlier.length > 0 && !(rules && item && allowsSetQuestionRepeat(level, key, item, earlier.map(owner => owner.item)))) {
          problems.add(`${place} asks the same question as ${earlier[0].place} (${key}).`);
        }
        owners.set(key, [...earlier, { place, item }]);
      }
    };
    for (const raw of all) for (const side of SIDES) {
      const { authoredExample, template, rows } = raw[side];
      const place = `Sheet "${raw.id}", ${side}, Solution`;
      if (authoredExample) claim(visibleSolutionKeys(authoredExample.equation, rows[0].shape.id), place);
      else if (template.sides[side].example) problems.add(`${place}: a page with set questions needs its Solution stored with it.`);
    }
    for (const raw of all.filter(hasSetQuestions)) {
      const sheet = stories && region !== null ? bindSheet(raw, stories, { region, interest: DEFAULT_INTEREST, localizeSolutions: level.checkPrintedSetQuestions }) : raw;
      const items = setItems(sheet, 1) ?? [];
      for (const item of items) claim(visibleQuestionKeys(item.face, item.shape, item.question), `Sheet "${sheet.id}", ${item.side}, question ${item.number}`, item);
      for (const problem of [...orderProblems(sheet, items, rules), ...solutionOverlapProblems([{ sheet, items, attempt: 1, levelName: level.name, qr: QR }]),
        ...(level.checkPrintedSetQuestions ? printedSetProblems(sheet, items, level, region, spellings) : []),
        ...(rules ? contentProblems(sheet, items, new Set()) : [])]) problems.add(problem);
    }
  }
  return [...problems];
}
