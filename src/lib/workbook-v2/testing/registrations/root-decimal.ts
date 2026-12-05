import { evaluatedRootFacts } from "../evaluated-root-facts";

export const decimalRootFacts = evaluatedRootFacts({
  id: "root.decimal", kind: "decimal", working: "fractions", max: 19,
  make(n) {
    const hundredths = n * n;
    const radicand = `${Math.floor(hundredths / 100)}.${String(hundredths % 100).padStart(2, "0")}`;
    const root = String(n / 10);
    return [`√(${radicand})`, [`${root} × ${root} = ${radicand}`, `${n} ÷ 10 = ${root}`], root];
  },
  refused: "√(0.02)",
});
