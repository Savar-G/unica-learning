import { decimalRegistration } from "../decimal-registration";

const atom = "(?:[1-9]\\d{0,2} )?(?:0|[1-9]\\d{0,2})(?:\\.\\d{1,3}|/[1-9]\\d{0,2})?";
const term = `\\(*${atom}\\)*`;
const expression = new RegExp(`^${term}(?: [×÷+-] ${term})+$`);

export const decimalExpressionRegistration = decimalRegistration({
  id: "decimal.expression", kind: "fraction",
  operands: ["0.1 + 1/2", "1.25 - 1/4", "3/4 × 0.2", "0.75 ÷ 1/2", "3/4 - 0.25", "1/4 + 0.1 + 2/5",
    "(0.2 + 1/5) × 2", "1.125 × 2/3", "0.24 ÷ 3/4", "1 1/4 + 0.25", "1/8 + 0.125", "1/4 ÷ 0.5"],
  calculation: (text) => text.includes(".") && text.includes("/") && expression.test(text) ? text : null,
  example: { text: "0.1 + 1/2", result: "3/5" }, invalid: "1/4 + 1/2",
});
