import { evaluatedRootFacts } from "../evaluated-root-facts";

export const scaledRootFacts = evaluatedRootFacts({
  id: "root.scaled", kind: "simplest-radical", working: "radical-arithmetic", max: 18,
  make(n) {
    const coefficient = n + n + n + n + n;
    return [`${n} √(75)`, ["5 × 5 × 3 = 75", `${n} × 5 = ${coefficient}`], `${coefficient}sqrt(3)`];
  },
  refused: "2 √(35)",
});
