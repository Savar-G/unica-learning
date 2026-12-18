import baseline from "../fixtures/snapshot-facts.json";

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
  const takeAway = copy.sheets[1].back.rows[1];
  takeAway.limits = { ...takeAway.limits, result: { min: 2, max: 14 } };
  return copy;
}
