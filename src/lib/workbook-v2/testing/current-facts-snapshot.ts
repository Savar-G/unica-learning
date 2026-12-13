import baseline from "../fixtures/snapshot-facts.json";

/** The current synthetic bank for new books. The replay baseline retains its original ordered rows. */
export const currentFactsSnapshot = {
  ...baseline,
  id: "invented-level-2-facts-v2",
  sheets: baseline.sheets.map(sheet => sheet.id === "times-facts" ? {
    ...sheet,
    front: { ...sheet.front, rows: sheet.front.rows.map(row =>
      row.id === "table-of-5" ? { ...row, limits: { ...row.limits, second: { min: 2, max: 10 } } } : row) },
    back: { ...sheet.back, rows: sheet.back.rows.map(row => ({ ...row, items: 10 })) },
  } : sheet),
};
