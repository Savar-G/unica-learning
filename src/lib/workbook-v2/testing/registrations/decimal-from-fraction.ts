import { decimalRegistration } from "../decimal-registration";

export const fromFractionRegistration = decimalRegistration({
  id: "decimal.from-fraction", kind: "decimal",
  operands: ["1/2", "1/8", "3/4", "3/8", "9/5", "5/2", "1 1/4", "31/40", "57/20", "7/25", "23/125", "1/64"],
  calculation: (text) => /^(?:[1-9]\d{0,2} )?[1-9]\d{0,2}\/[1-9]\d{0,2}$/.test(text) ? text : null,
  example: { text: "3/8", result: "0.375" }, invalid: "1/3",
});
