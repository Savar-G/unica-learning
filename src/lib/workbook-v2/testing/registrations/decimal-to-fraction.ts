import { decimalOperand, decimalRegistration } from "../decimal-registration";

export const decimalToFractionRegistration = decimalRegistration({
  id: "decimal.to-fraction", kind: "fraction",
  operands: ["0.4", "1.24", "1.05", "2.042", "9.01", "0.125", "11.1", "32.009", "98.005", "30.040", "1.0", "9.7", "7 + 0.32", "0.375 + 4"],
  calculation(text) {
    const terms = text.split(" + ");
    if (terms.length === 1) return decimalOperand.test(text) ? text : null;
    return terms.length === 2 && terms.some(term => /^(?:0|[1-9]\d{0,2})$/.test(term)) && terms.some(term => decimalOperand.test(term)) ? text : null;
  },
  example: { text: "1.24", result: "1 6/25" }, invalid: "1.2345",
});
