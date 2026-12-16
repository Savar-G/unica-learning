import baseline from "../fixtures/snapshot-facts.json";

/**
 * Facts layout fixture for new books (Rules for every workbook, every level, 2026-12-13).
 * Front factors include 2, 3 or 4; both back factors are at least 5. Each side has
 * room for 20 distinct questions and the opener has spare operands for its Solution.
 * The historical JSON stays available for replay tests.
 */
export function identityFreeFactsSnapshot(): typeof baseline {
  const copy = structuredClone(baseline);
  const [front, back] = [copy.sheets[0].front.rows, copy.sheets[0].back.rows];
  front[0].id = "table-of-2";
  front[0].limits = { ...front[0].limits, tables: [2], second: { min: 2, max: 10 } };
  front[1].limits = { ...front[1].limits, tables: [2, 3, 4], second: { min: 2, max: 10 } };
  back[0].id = "table-of-10";
  back[0].items = 6;
  back[0].limits = { ...back[0].limits, tables: [10], second: { min: 5, max: 10 } };
  back[1].items = 14;
  back[1].limits = { ...back[1].limits, tables: [5, 6, 7, 8, 9, 10], second: { min: 5, max: 10 } };
  // Take away: more answers than the page prints, so the Solution has one that no question shares.
  const takeAway = copy.sheets[1].back.rows[1];
  takeAway.limits = { ...takeAway.limits, result: { min: 2, max: 14 } };
  return copy;
}
