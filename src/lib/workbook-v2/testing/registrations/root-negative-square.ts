import { evaluatedRootFacts } from "../evaluated-root-facts";

export const negativeSquareRootFacts = evaluatedRootFacts({
  id: "root.negative-square", kind: "whole-number", working: "fractions", max: 15,
  make(n) {
    const square = n * n, negative = `(-${n})`;
    return [`√((− ${n})^2)`, [`${negative} × ${negative} = ${square}`, `${square} ÷ ${n} = ${n}`], String(n)];
  },
  refused: "√((− 0)^2)",
});
