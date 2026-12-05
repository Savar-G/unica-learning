import { evaluatedRootFacts } from "../evaluated-root-facts";

export const rootBoundsFacts = evaluatedRootFacts({
  id: "root.bounds", kind: "solution-pair", working: "radical-arithmetic", max: 15,
  make(n) {
    const upper = n + 1;
    return [`Integer bounds of √${n * upper} (a, b)`, [`${n} × ${n} = ${n * n}`, `${upper} × ${upper} = ${upper * upper}`], `(${n}, ${upper})`];
  },
  refused: "Integer bounds of √9 (a, b)",
});
