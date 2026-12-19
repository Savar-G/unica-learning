export const FIRST_TRIES = ["right", "wrong", "blank"] as const;
export type FirstTry = (typeof FIRST_TRIES)[number];

export interface ItemMark { itemId: string; firstTry: FirstTry; correction?: FirstTry }

export interface ResultConfig {
  masteryPercent: number;
}

export const SHEET_RESULTS = ["mastered", "repeat", "unknown"] as const;
export type SheetResultKind = (typeof SHEET_RESULTS)[number];

export const MARKED_ENOUGH = 80;

export interface SheetResult {
  ok: true;
  result: SheetResultKind;
  total: number;
  itemsScored: number;
  right: number;
  mistakes: number;
  maxMistakes: number;
}

export type SheetResultOutcome = SheetResult | { ok: false; problems: string[] };

const isPercent = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 1 && n <= 100;

function problemsOf(itemIds: readonly string[], marks: readonly ItemMark[], config: ResultConfig): string[] {
  const problems: string[] = [];
  if (itemIds.length === 0) problems.push("A sheet with no questions has no result.");
  if (!isPercent(config.masteryPercent)) problems.push(`The mastery percent must be a whole number from 1 to 100, not ${JSON.stringify(config.masteryPercent)}.`);
  const known = new Set<string>();
  for (const id of itemIds) {
    if (known.has(id)) problems.push(`The question "${id}" is on the sheet more than once.`);
    known.add(id);
  }
  const marked = new Set<string>();
  for (const { itemId, firstTry, correction } of marks) {
    if (!known.has(itemId)) problems.push(`The mark of "${itemId}" is for no question of the sheet.`);
    if (marked.has(itemId)) problems.push(`The question "${itemId}" has more than one mark.`);
    if (!FIRST_TRIES.includes(firstTry)) problems.push(`The first try of "${itemId}" must be right, wrong or blank.`);
    if (correction !== undefined && !FIRST_TRIES.includes(correction)) problems.push(`The correction of "${itemId}" must be right, wrong or blank.`);
    marked.add(itemId);
  }
  return problems;
}

export function sheetResult(items: readonly { id: string }[], marks: readonly ItemMark[], config: ResultConfig): SheetResultOutcome {
  const itemIds = items.map((item) => item.id);
  const problems = problemsOf(itemIds, marks, config);
  if (problems.length > 0) return { ok: false, problems };
  const total = itemIds.length;
  const right = marks.filter((m) => m.firstTry === "right").length;
  const itemsScored = marks.length;
  const mistakes = itemsScored - right;
  const maxMistakes = total - Math.ceil((total * config.masteryPercent) / 100);
  const result: SheetResultKind = mistakes > maxMistakes ? "repeat"
    : itemsScored * 100 < total * MARKED_ENOUGH ? "unknown"
      : right * 100 >= itemsScored * config.masteryPercent ? "mastered" : "repeat";
  return { ok: true, result, total, itemsScored, right, mistakes, maxMistakes };
}

export interface ResultItem { id: string; sheetId: string; attempt: number }

export interface SheetAttemptResult extends SheetResult { sheetId: string; attempt: number }

export type SheetResultsOutcome = { ok: true; sheets: SheetAttemptResult[] } | { ok: false; problems: string[] };

export function sheetResults(marks: readonly ItemMark[], items: readonly ResultItem[], config: ResultConfig): SheetResultsOutcome {
  const problems: string[] = [];
  const groups = new Map<string, { sheetId: string; attempt: number; items: { id: string }[]; marks: ItemMark[] }>();
  const groupOf = new Map<string, string>();
  for (const item of items) {
    const key = `${item.sheetId}\u0000${item.attempt}`;
    const group = groups.get(key) ?? { sheetId: item.sheetId, attempt: item.attempt, items: [], marks: [] };
    groups.set(key, group);
    group.items.push({ id: item.id });
    if (groupOf.has(item.id) && groupOf.get(item.id) !== key) problems.push(`The question "${item.id}" is on more than one sheet.`);
    groupOf.set(item.id, key);
  }
  for (const mark of marks) {
    const key = groupOf.get(mark.itemId);
    if (key === undefined) problems.push(`The mark of "${mark.itemId}" is for no question of the book.`);
    else groups.get(key)?.marks.push(mark);
  }
  const sheets: SheetAttemptResult[] = [];
  for (const { sheetId, attempt, items: own, marks: marked } of groups.values()) {
    const outcome = sheetResult(own, marked, config);
    if (outcome.ok) sheets.push({ sheetId, attempt, ...outcome });
    else problems.push(...outcome.problems.map((p) => `The sheet "${sheetId}", attempt ${attempt}: ${p}`));
  }
  return problems.length > 0 ? { ok: false, problems: [...new Set(problems)] } : { ok: true, sheets };
}
