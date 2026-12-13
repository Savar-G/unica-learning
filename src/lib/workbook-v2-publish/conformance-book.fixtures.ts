import { upperAlgebraSide } from "../workbook-v2/testing/upper-algebra-side";
import { algebraSide } from "../workbook-v2/testing/algebra-side";
import { LEGACY_FULL_BOOK_SNAPSHOT } from "./full-book";

// Keep the route snapshot stable for replay of allocated requests. Scan fixtures add fraction and algebra questions.
const fractionSide = { instruction: "Write each fraction in the form it asks for.", template: "expressions-1x10", rows: [
        {"id": "to-mixed", "shape": "frac.to-mixed", "items": 3, "limits": {"bottom": {"min": 2, "max": 12}, "whole": {"min": 1, "max": 9}, "wholeAnswer": "allowed", "reduces": "allowed"}},
        {"id": "to-improper", "shape": "frac.to-improper", "items": 3, "limits": {"bottom": {"min": 2, "max": 12}, "whole": {"min": 1, "max": 9}}},
        {"id": "reduce", "shape": "frac.reduce", "items": 2, "limits": {"bottom": {"min": 4, "max": 60}, "factor": {"min": 2, "max": 12}}},
        {"id": "reduce-once", "shape": "frac.reduce-once", "items": 2, "limits": {"bottom": {"min": 4, "max": 60}, "factor": {"min": 2, "max": 12}}},
      ] };

export const CONFORMANCE_SNAPSHOT = {
  ...LEGACY_FULL_BOOK_SNAPSHOT,
  sheets: LEGACY_FULL_BOOK_SNAPSHOT.sheets.map(sheet => sheet.id === "add-and-take-away" || sheet.id.startsWith("add-and-take-away-")
    ? { ...sheet, back: fractionSide }
    : sheet.id === "times-facts" || sheet.id.startsWith("times-facts-") ? { ...sheet, back: sheet.id === "times-facts-2" ? upperAlgebraSide : algebraSide } : sheet),
};
