import baseline from "../fixtures/snapshot-facts.json";

function practice(id: string, items: number) {
  return {
    template: "facts-2x10-wide-answer", instruction: "Multiply, then add.",
    rows: [{ id, shape: "div.check", items, limits: {
      dividend: { min: 18, max: 999 }, divisor: { min: 2, max: 9 }, remainder: "some",
    } }],
  };
}

/** Schedule fixtures reuse sheet IDs and counts with a pool large enough for a full book of distinct items. */
export const currentFactsSnapshot = {
  ...baseline,
  id: "invented-level-2-facts-v2",
  sheets: baseline.sheets.map(sheet => ({
    ...sheet, front: practice("front-products", sheet.front.rows.reduce((total, row) => total + row.items, 0)),
    back: practice("back-products", sheet.back.rows.reduce((total, row) => total + row.items, 0)),
  })),
};
