import { FULL_BOOK_SNAPSHOT } from "./full-book";

// Keep the route snapshot stable for replay of allocated requests. Only scan fixtures add fraction questions.
const fractionSide = { instruction: "Write each fraction in the form it asks for.", template: "expressions-1x10", rows: [
        {"id": "to-mixed", "shape": "frac.to-mixed", "items": 3, "limits": {"bottom": {"min": 2, "max": 12}, "whole": {"min": 1, "max": 9}, "wholeAnswer": "allowed", "reduces": "allowed"}},
        {"id": "to-improper", "shape": "frac.to-improper", "items": 3, "limits": {"bottom": {"min": 2, "max": 12}, "whole": {"min": 1, "max": 9}}},
        {"id": "reduce", "shape": "frac.reduce", "items": 2, "limits": {"bottom": {"min": 4, "max": 60}, "factor": {"min": 2, "max": 12}}},
        {"id": "reduce-once", "shape": "frac.reduce-once", "items": 2, "limits": {"bottom": {"min": 4, "max": 60}, "factor": {"min": 2, "max": 12}}},
      ] };

const signedSide = { instruction: "Work out each one. A number below 0 has a minus sign.", template: "expressions-1x10", rows: [
        {"id": "sums-opposite-signs", "shape": "int.signed", "items": 2, "limits": {"operation": "add", "size": {"min": 1, "max": 12}, "negativeFirst": "allowed", "negativeSecond": "allowed", "negativeResult": "allowed"}},
        {"id": "sums-below-0", "shape": "int.signed", "items": 2, "limits": {"operation": "add", "size": {"min": 1, "max": 12}, "negativeFirst": "only", "negativeSecond": "only", "negativeResult": "allowed"}},
        {"id": "take-away-below-0", "shape": "int.signed", "items": 2, "limits": {"operation": "subtract", "size": {"min": 1, "max": 12}, "negativeFirst": "allowed", "negativeSecond": "only", "negativeResult": "allowed"}},
        {"id": "products", "shape": "int.signed", "items": 2, "limits": {"operation": "multiply", "size": {"min": 2, "max": 9}, "negativeFirst": "allowed", "negativeSecond": "allowed", "negativeResult": "allowed"}},
        {"id": "quotients", "shape": "int.signed", "items": 2, "limits": {"operation": "divide", "size": {"min": 2, "max": 9}, "negativeFirst": "allowed", "negativeSecond": "allowed", "negativeResult": "only"}},
      ] };

export const CONFORMANCE_SNAPSHOT = {
  ...FULL_BOOK_SNAPSHOT,
  sheets: FULL_BOOK_SNAPSHOT.sheets.map(sheet => sheet.id === "add-and-take-away" || sheet.id.startsWith("add-and-take-away-")
    ? { ...sheet, back: fractionSide }
    : sheet.id === "times-facts" || sheet.id.startsWith("times-facts-") ? { ...sheet, back: signedSide } : sheet),
};
