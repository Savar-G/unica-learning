import baseline from "../fixtures/snapshot-facts.json";

function practice(items: number) {
  return {
    template: "facts-2x10", instruction: "Multiply.",
    rows: [{ id: "products", shape: "mul.line", items, limits: {
      a: { min: 10, max: 499 }, b: { min: 2, max: 9 }, product: { min: 20, max: 999 },
      onesRowCarries: { min: 0, max: 2 }, endsInZeroA: "allowed", endsInZeroB: "never", zeroInsideProduct: "allowed",
    } }],
  };
}

/** Schedule fixtures reuse sheet IDs and counts with a pool large enough for a full book of distinct items. */
export const currentFactsSnapshot = {
  ...baseline,
  id: "invented-level-2-facts-v2",
  sheets: baseline.sheets.map(sheet => ({
    ...sheet, front: practice(sheet.front.rows.reduce((total, row) => total + row.items, 0)),
    back: practice(sheet.back.rows.reduce((total, row) => total + row.items, 0)),
  })),
};
