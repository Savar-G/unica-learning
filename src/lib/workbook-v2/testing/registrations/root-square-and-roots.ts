import { evaluatedRootFacts } from "../evaluated-root-facts";

export const squareAndRootsFacts = evaluatedRootFacts({
  id: "root.square-and-roots", kind: "square-and-roots", working: "radical-arithmetic", max: 20,
  make(n) {
    let squared = 0;
    for (let i = 0; i < n; i++) squared += n;
    return [`Square ${n} and give both roots`, [`${n} × ${n} = ${squared}`, `(-${n}) × (-${n}) = ${squared}`], `${squared}, ±${n}`];
  },
  refused: "Square 0 and give both roots",
});
