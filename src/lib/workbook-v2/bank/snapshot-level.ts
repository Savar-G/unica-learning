import { contentRulesFor, WORKBOOK_CONTENT_RULES, type WorkbookContentRules } from "../checks/content-rules";
import { SOLUTION_FORM_HOOKS, type SolutionFormHook } from "../checks/solution-forms";
import type { FieldReader, Fields } from "./fields";

export interface SnapshotGroup { keyTopic: number }
export interface SnapshotLevel { id: string; name: string; groups?: readonly SnapshotGroup[]; solutionForms?: readonly SolutionFormHook[]; maxCommonDenominator?: number; contentRules?: WorkbookContentRules; checkPrintedSetQuestions?: true; checkPrintedPinVariety?: true }

const LEVEL_LABEL = /^(?:[1-9]\d?|[A-Z][a-z]{1,5} [1-9])$/;

function readGroups(r: FieldReader, fields: Fields): SnapshotGroup[] | null {
  const groups = r.list("The level", fields, "groups").map((raw, i) => {
    const place = `The level, group ${i + 1}`;
    const group = r.object(place, raw, ["keyTopic"]);
    const keyTopic = group ? r.count(place, group, "keyTopic") : null;
    return keyTopic === null ? null : { keyTopic };
  });
  return groups.length > 0 && groups.every((group) => group !== null) ? groups as SnapshotGroup[] : null;
}

export function readLevel(r: FieldReader, fields: Fields): SnapshotLevel | null {
  const level = r.object("The level", fields.level, ["id", "name"], ["groups", "solutionForms", "maxCommonDenominator", "contentRules", "checkPrintedSetQuestions", "checkPrintedPinVariety"]);
  if (!level) return null;
  const id = r.id("The level", level);
  const name = r.text("The level", level, "name", 8);
  if (name !== null && !LEVEL_LABEL.test(name)) r.problem("The level", `name must be a number from 1 to 99, or a word and a digit such as Calc 1, and it is "${name}"`);
  const groups = Object.hasOwn(level, "groups") ? readGroups(r, level) : undefined;
  const solutionForms = Object.hasOwn(level, "solutionForms")
    ? r.list("The level", level, "solutionForms").flatMap((value): SolutionFormHook[] => {
      const form = SOLUTION_FORM_HOOKS.find(candidate => candidate === value);
      if (!form) r.problem("The level", "unknown worked Solution form " + JSON.stringify(value));
      return form ? [form] : [];
    }) : undefined;
  if (solutionForms) r.unique("worked Solution form", solutionForms);
  const maxCommonDenominator = Object.hasOwn(level, "maxCommonDenominator")
    ? r.count("The level", level, "maxCommonDenominator") : null;
  const marked = Object.hasOwn(level, "contentRules");
  if (marked && !contentRulesFor(level)) r.problem("The level", `contentRules must be "${WORKBOOK_CONTENT_RULES}"`);
  const checkPrintedSetQuestions = level.checkPrintedSetQuestions === true;
  if (Object.hasOwn(level, "checkPrintedSetQuestions") && !checkPrintedSetQuestions) r.problem("The level", "checkPrintedSetQuestions must be true");
  const checkPrintedPinVariety = level.checkPrintedPinVariety === true;
  if (Object.hasOwn(level, "checkPrintedPinVariety") && !checkPrintedPinVariety) r.problem("The level", "checkPrintedPinVariety must be true");
  if (checkPrintedPinVariety && !checkPrintedSetQuestions) r.problem("The level", "checkPrintedPinVariety needs checkPrintedSetQuestions");
  return id !== null && name !== null && groups !== null
    ? { id, name, ...(groups ? { groups } : {}), ...(solutionForms && { solutionForms }),
      ...(maxCommonDenominator !== null && { maxCommonDenominator }),
      ...(checkPrintedSetQuestions && { checkPrintedSetQuestions: true }),
      ...(checkPrintedPinVariety && { checkPrintedPinVariety: true }),
      ...(marked && { contentRules: WORKBOOK_CONTENT_RULES }) } : null;
}
