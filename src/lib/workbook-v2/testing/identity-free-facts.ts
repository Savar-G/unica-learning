// The invented facts level as a new book can use it. Every new book skips addition and subtraction by zero and
// multiplication and division by one (.design/decisions.md, "Rules for every workbook, every level (2026-12-13)"), so
// a times table asked in order through × 1 has no legal run. These rows start their tables at × 2. A row keeps its
// length when the shape's largest second number (10) allows it; table-of-4 (4 × 0 to 4 × 10) becomes 4 × 2 to 4 × 10,
// 9 questions. Its easiest question is then 4 × 2, so the mixed row below it ("up-to-9-times-9") leaves out the
// 2 table and the × 2 column to stay no easier than the row above (bank/snapshot.ts, rows rise). The JSON fixture itself
// stays as it was: the golden books replay it as historical input.
import baseline from "../fixtures/snapshot-facts.json";

interface Range { min: number; max: number }
interface FactsRow { id: string; shape: string; items: number; limits: { second?: Range; tables?: number[] } }
interface FactsSide { rows: FactsRow[] }

const FIRST_SECOND: Record<string, number> = { "fact.mul": 2, "fact.add": 1, "fact.sub": 1 };
/** The largest second number of each facts shape (shapes/facts.ts). */
const MOST_SECOND: Record<string, number> = { "fact.mul": 10, "fact.add": 20, "fact.sub": 20 };

/** A copy of a facts snapshot whose in-order tables start past the identity factor or term. */
export function identityFreeFacts<T>(raw: T): T {
  const copy = structuredClone(raw) as unknown as { sheets: { front: FactsSide; back: FactsSide }[] };
  for (const sheet of copy.sheets) for (const side of [sheet.front, sheet.back]) for (const row of side.rows) {
    const first = FIRST_SECOND[row.shape];
    const second = row.limits.second;
    if (first === undefined || !second || second.min >= first) continue;
    const max = Math.min(second.max + first - second.min, MOST_SECOND[row.shape]);
    row.limits.second = { min: first, max };
    row.items = Math.min(row.items, max - first + 1);
  }
  for (const sheet of copy.sheets) for (const row of sheet.back.rows) {
    if (row.id !== "up-to-9-times-9" || !row.limits.second || !row.limits.tables) continue;
    row.limits.tables = row.limits.tables.filter(table => table >= 3);
    row.limits.second = { ...row.limits.second, min: Math.max(row.limits.second.min, 3) };
  }
  return copy as unknown as T;
}

export const identityFreeFactsSnapshot = () => identityFreeFacts(baseline);
