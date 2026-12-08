import { decimalOperand, decimalRegistration } from "../decimal-registration";
import { line, said } from "../fraction-facts";

const prefix = "Place of last digit in ";
const examples = [
  ["2.5", "tenths", "1 place"],
  ["2.50", "hundredths", "2 places"],
  ["2.500", "thousandths", "3 places"],
] as const;
const base = decimalRegistration({
  id: "decimal.place-name", kind: "place-name", prefix,
  operands: [...examples.map(([text]) => text), "0.1", "0.21", "0.321", "107.0", "1.20", "0.099", "120.009", "32.96", "9.4"],
  readPlace(text) {
    if (!decimalOperand.test(text)) return null;
    const digits = text.split(".")[1].length;
    const [, value, position] = examples[digits - 1];
    return { answer: { parts: [{ name: "answer", kind: "place-name", value }] },
      steps: [said(`The last digit is ${position} after the decimal point.`), said(value)] };
  },
  example: { text: "2.5", result: "tenths" }, invalid: "1.0000",
});

export const decimalPlaceNameRegistration = {
  ...base, working: "place-name" as const,
  examples: examples.map(([text, value, position]) => ({
    name: value, rows: line(prefix + text), answer: { parts: [{ name: "answer", kind: "place-name" as const, value }] },
    steps: [said(`The last digit is ${position} after the decimal point.`), said(value)],
  })),
};
