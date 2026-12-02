import { decimalRegistration } from "../decimal-registration";

const fraction = /^(?:[1-9]\d{0,2} )?[1-9]\d{0,2}\/(?:[1-9]\d{0,2}|1000)$/;
const decimal = /^(?:0|[1-9]\d{0,2})\.\d{1,3}$/;

export const fromFractionRegistration = decimalRegistration({
  id: "decimal.from-fraction", kind: "decimal",
  operands: ["1/2", "1/8", "3/4", "3/8", "9/5", "5/2", "1 1/4", "31/40", "57/20", "7/25", "23/125", "1/64", "33/1000", "0.12 + 1/4", "3/8 + 0.75"],
  calculation(text) {
    const terms = text.split(" + ");
    if (terms.length === 1) return fraction.test(text) ? text : null;
    return terms.length === 2 && terms.some(term => fraction.test(term)) && terms.some(term => decimal.test(term)) ? text : null;
  },
  example: { text: "3/8", result: "0.375" }, invalid: "1/3",
});
