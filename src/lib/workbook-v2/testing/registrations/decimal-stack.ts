import { TEMPLATES } from "../../layout/templates";
import { decimalRegistration } from "../decimal-registration";

const operand = "(?:0|[1-9]\\d{0,2})(?:\\.\\d{1,3})?";
const binary = new RegExp(`^${operand} [+×-] ${operand}$`);

const template = TEMPLATES.get("decimal-stacks-2x3");
if (!template) throw new Error("Missing decimal stack worksheet");

export const decimalStackRegistration = { ...decimalRegistration({
  id: "decimal.stack", kind: "decimal", stacked: true,
  operands: [
    "0.2 + 1", "8.1 - 3.2", "0.1 + 0.2", "3.5 × 2", "7.6 × 0.4", "14.02 + 6.8",
    "1.2 - 0.75", "0.12 × 0.15", "12 + 3.75", "0.818 + 0.182", "0.925 × 0.24", "50 - 4.68",
  ],
  calculation: text => text.includes(".") && binary.test(text) ? text : null,
  example: { text: "0.1 + 0.2", result: "0.3" }, invalid: "1.2 ÷ 3",
}), templates: new Map([[template.id, template]]) };
