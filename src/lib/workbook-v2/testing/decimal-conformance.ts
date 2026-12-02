// Synthetic answers used by the engine checks and the end-to-end scan fixture.
export const decimalConformanceRows = [
  { id: "exact-decimals", shape: "decimal.from-fraction", items: 1, limits: { expressions: ["1/2", "1/4", "3/4"] } },
  { id: "decimal-place-name", shape: "decimal.place-name", items: 1, limits: { expressions: ["2.317"] } },
];
