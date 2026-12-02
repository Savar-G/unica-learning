import { decimalOperand, decimalRegistration } from "../decimal-registration";

export const decimalToFractionRegistration = decimalRegistration({
  id: "decimal.to-fraction", kind: "fraction",
  operands: ["0.4", "1.24", "1.05", "2.042", "9.01", "0.125", "11.1", "32.009", "98.005", "30.040", "1.0", "9.7"],
  calculation: (text) => decimalOperand.test(text) ? text : null,
  example: { text: "1.24", result: "1 6/25" }, invalid: "1.2345",
});
