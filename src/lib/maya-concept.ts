import type { QuestionPackage } from "./question-package";

const labels: Record<string, string> = {
  add: "Addition", subtract: "Subtraction", multiply: "Multiplication", divide: "Division",
  "decimal-add": "Adding decimals", "decimal-subtract": "Subtracting decimals", "decimal-multiply": "Multiplying decimals",
  "fraction-add": "Adding fractions", "fraction-subtract": "Subtracting fractions", "fraction-multiply": "Multiplying fractions",
  "fraction-divide": "Dividing fractions", "fraction-simplify": "Simplifying fractions", "fraction-equivalent": "Equivalent fractions",
  "place-value": "Place value", "missing-addend": "Missing numbers", convert: "Unit conversions",
  "elapsed-time": "Elapsed time", "time-add": "Adding time", "clock-convert": "Reading clocks", "money-round": "Rounding money",
  "quantity-add": "Adding measures", "quantity-subtract": "Subtracting measures", "quantity-multiply": "Multiplying measures",
  solve: "Solving equations", evaluate: "Evaluating expressions", comparison: "Comparing quantities", "common-multiple": "Lowest common multiples",
};

export function concept(p: QuestionPackage) {
  const op = p.operation;
  if (!op || !Object.hasOwn(labels, op.kind)) return null;
  const columns = p.steps.filter(s => s.kind === "subtract-column" || s.kind === "add-column");
  const shape = columns.map(s => s.kind === "subtract-column" ? [s.place, s.lent, s.regrouped, s.lent && s.top === 0] : [s.place, s.carryIn, s.carryOut]);
  const suffix = columns.some(s => s.kind === "subtract-column" && s.lent && s.top === 0) ? " across a zero" :
    columns.some(s => s.kind === "subtract-column" && s.regrouped) ? " with a trade" :
    columns.some(s => s.kind === "add-column" && s.carryOut) ? " with carrying" : "";
  const scope = op.kind === "comparison" ? op.context : op.kind === "place-value" ? [op.ask, op.place] : columns.length ? shape : [p.skill.standard, p.steps.map(s => s.kind), p.difficulty];
  const signature = [op.kind, scope];
  return { signature, key: JSON.stringify(signature), title: labels[op.kind] + suffix };
}
