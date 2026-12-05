import { evaluatedRootFacts } from "../evaluated-root-facts";

export const fractionRootFacts = evaluatedRootFacts({
  id: "root.fraction", kind: "fraction", working: "fractions", max: 15,
  make(n) {
    const top = n * n, bottom = top + 2 * n + 1;
    const next = n + 1, key = `${n}/${next}`;
    return [`√(${top}⁄${bottom})`, [`${n} × ${n} = ${top}`, `${next} × ${next} = ${bottom}`, `${n} ÷ ${next} = ${key}`], key];
  },
  refused: "√(4⁄0)",
});
