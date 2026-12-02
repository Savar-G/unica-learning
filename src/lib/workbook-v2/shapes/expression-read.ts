// Read the canonical printed operands independently of the bank's generator.
// valueOf then checks grouping, precedence and arithmetic using exact integers.
type Operand = "whole" | "decimal" | "fraction";

function operand(text: string): Operand | null {
  if (/^(0|[1-9]\d{0,2})$/.test(text)) return "whole";
  if (/^(0|[1-9]\d{0,2})\.\d{1,3}$/.test(text)) return "decimal";
  const fraction = /^(?:([1-9]\d{0,2}) )?([1-9]\d{0,2})\/(1000|[1-9]\d{0,2})$/.exec(text);
  return fraction && (!fraction[1] || Number(fraction[2]) < Number(fraction[3])) ? "fraction" : null;
}

export function printedExpressionFits(family: string, text: string): boolean {
  if (!text || text.length > 100) return false;
  const terms = text.split(/ ([-+×÷]) /);
  const kinds = terms.filter((_, i) => i % 2 === 0).map(term => operand(term.replace(/^\(+|\)+$/g, "")));
  if (kinds.includes(null)) return false;
  const grouped = /[()]/.test(text);
  if (family === "fraction-expression" || family === "expression") {
    return terms.length > 1 && kinds.includes("fraction") && kinds.includes("decimal") === (family === "expression");
  }
  if (grouped) return false;
  if (family === "place" || family === "place-name") return terms.length === 1 && kinds[0] === "decimal";
  if (family === "column") return terms.length === 3 && terms[1] !== "÷" && kinds.includes("decimal") && !kinds.includes("fraction");
  if (terms.length === 1) return kinds[0] === (family === "to-fraction" ? "decimal" : "fraction");
  return terms.length === 3 && terms[1] === "+" && kinds.includes("decimal") &&
    kinds.includes(family === "to-fraction" ? "whole" : "fraction");
}
