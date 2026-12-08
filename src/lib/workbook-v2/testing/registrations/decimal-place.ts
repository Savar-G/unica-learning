import { decimalOperand, decimalRegistration } from "../decimal-registration";

export const decimalPlaceRegistration = decimalRegistration({
  id: "decimal.place", kind: "fraction", prefix: "Value of last digit in ",
  operands: ["0.4", "1.24", "1.05", "2.042", "9.01", "0.125", "11.1", "302.009", "98.005", "30.040", "1.0", "9.7"],
  calculation: (text) => decimalOperand.test(text) ? `${text.at(-1)}/${10 ** text.split(".")[1].length}` : null,
  example: { text: "1.24", calculation: "4/100", result: "1/25" }, invalid: "1.2345",
});
