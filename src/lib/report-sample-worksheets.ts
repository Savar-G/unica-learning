import { ladderPosition } from "@/lib/workbook-v2-bank/level-names";

/** One page in the report's "Printed workbooks" picture. `a/b` with no spaces prints as a stacked fraction. */
export type SampleWorksheet = { title: string; example: string; exercises: readonly string[] };

/**
 * Two pages for each level a report can start in: the back page, then the front one (UNI-428). Made-up questions of the
 * kind the level teaches, separate from the child's own workbook and its preview.
 */
export const REPORT_SAMPLE_WORKSHEETS: Readonly<Record<string, readonly [SampleWorksheet, SampleWorksheet]>> = {
  "2": [
    { title: "Subtracting with borrowing", example: "83 − 46 = 37", exercises: ["54 − 27", "71 − 38", "62 − 29", "45 − 18", "92 − 57", "73 − 56", "81 − 49", "60 − 34", "57 − 28"] },
    { title: "Adding with carrying", example: "37 + 28 = 65", exercises: ["36 + 48", "25 + 17", "58 + 34", "13 + 59", "27 + 46", "45 + 18", "64 + 27", "17 + 48", "38 + 24"] },
  ],
  "3": [
    { title: "Division", example: "12 ÷ 3 = 4", exercises: ["15 ÷ 3", "24 ÷ 4", "18 ÷ 6", "16 ÷ 8", "35 ÷ 5", "56 ÷ 7", "81 ÷ 9", "40 ÷ 4", "7 ÷ 7"] },
    { title: "Multiplication", example: "4 × 6 = 24", exercises: ["3 × 7", "5 × 8", "6 × 9", "7 × 5", "9 × 3", "8 × 4", "7 × 7", "9 × 8", "6 × 7"] },
  ],
  "4": [
    { title: "Long division", example: "96 ÷ 12 = 8", exercises: ["84 ÷ 21", "93 ÷ 31", "160 ÷ 32", "156 ÷ 26", "315 ÷ 45", "86 ÷ 43", "207 ÷ 23", "418 ÷ 38", "408 ÷ 34"] },
    { title: "Multiplying 2 digits", example: "12 × 13 = 156", exercises: ["23 × 14", "31 × 25", "42 × 36", "56 × 23", "64 × 38", "27 × 45", "73 × 19", "58 × 62", "84 × 37"] },
  ],
  "5": [
    { title: "Adding three fractions", example: "1/2 + 1/4 + 1/8 = 7/8", exercises: ["1/3 + 1/6 + 1/2", "1/4 + 1/8 + 1/2", "2/5 + 1/10 + 1/2", "1/6 + 1/3 + 1/4", "3/8 + 1/4 + 1/8"] },
    { title: "Adding mixed numbers", example: "1 1/2 + 2 1/4 = 3 3/4", exercises: ["1 1/3 + 2 1/6", "2 1/4 + 1 3/8", "3 1/2 + 1 1/3", "1 2/5 + 2 1/10", "2 3/4 + 1 1/2"] },
  ],
  "6": [
    { title: "Adding decimals", example: "1.4 + 2.35 = 3.75", exercises: ["3.6 + 1.25", "0.8 + 2.47", "5.2 + 0.36", "4.05 + 1.9", "2.75 + 3.4", "7.1 + 0.94", "2.08 + 1.6", "9.3 + 4.27", "0.65 + 0.7"] },
    { title: "Order of operations", example: "1/2 + 1/3 × 3/4 = 3/4", exercises: ["3/4 − 1/2 × 1/3", "1/3 + 1/2 ÷ 3/4", "5/6 − 2/3 × 1/2", "2/5 + 3/5 × 1/2", "7/8 − 1/4 ÷ 1/2"] },
  ],
  "7": [
    { title: "Adding signed numbers", example: "−4 + 9 = 5", exercises: ["−7 + 3", "6 + (−8)", "−5 + (−2)", "−9 + 12", "4 + (−10)", "−8 + 14", "2 + (−5)", "−6 + (−4)", "−3 + 11"] },
    { title: "Combining like terms", example: "3x + 5 + 2x = 5x + 5", exercises: ["4x + 3 + 2x", "7y − 2 + y", "5a + 4 − 3a", "6n + 1 + 2n", "9x − 5 − 4x", "2b + 7 + 6b", "10m − 3m + 2", "5k − 1 − 2k", "8 + 4p + p"] },
  ],
  "8": [
    { title: "Multiplying polynomials", example: "3x(x + 2) = 3x² + 6x", exercises: ["2x(x + 5)", "4a(a − 1)", "x(3x + 7)", "5n(n + 2)", "6y(2y − 3)", "3b(b + 4)", "2m(4m − 5)", "7x(x − 2)", "c(5c + 9)"] },
    { title: "Factoring", example: "x² + 3x = x(x + 3)", exercises: ["x² + 5x", "2a + 6", "x² − 4x", "3n² + 6n", "5y − 10", "4b + 12", "2m² − 8m", "y² + 9y", "6x² + 3x"] },
  ],
  "9": [
    { title: "Simplifying square roots", example: "√12 = 2√3", exercises: ["√8", "√18", "√20", "√27", "√50", "√45", "√28", "√75", "√32"] },
    { title: "Adding square roots", example: "2√3 + 4√3 = 6√3", exercises: ["3√2 + 5√2", "7√5 − 2√5", "4√3 + √3", "9√2 − 6√2", "2√7 + 6√7", "8√6 − 3√6", "√11 + 5√11", "10√3 − 3√3", "6√5 + 3√5"] },
  ],
  "10": [
    { title: "Complex numbers", example: "(2+3i) + (1+i) = 3+4i", exercises: ["(4+i) + (2+5i)", "(5+2i) − (3+i)", "(1+4i) + (6−2i)", "(3+i) + (2−4i)", "(7−3i) − (2−5i)", "(2−i) + (6+3i)", "(8+5i) − (4+2i)", "(1+2i) + (3+7i)", "(9−2i) − (3−6i)"] },
    { title: "Algebraic fractions", example: "x/2 + x/3 = 5x/6", exercises: ["x/3 + x/6", "3a/4 − a/2", "x/4 + x/5", "5n/6 − n/3", "3x/4 + x/8"] },
  ],
};

const FALLBACK_SAMPLE_LEVEL = 3;
const SAMPLE_LEVELS = Object.keys(REPORT_SAMPLE_WORKSHEETS).map(Number).sort((a, b) => a - b);

/** Use the nearest lower sample for higher levels. Unknown levels and starts below the samples keep the Level 3 fallback. */
export function reportSampleWorksheets(levelName: string): readonly [SampleWorksheet, SampleWorksheet] {
  const place = ladderPosition(levelName) ?? FALLBACK_SAMPLE_LEVEL;
  const level = SAMPLE_LEVELS.findLast((one) => one <= place) ?? FALLBACK_SAMPLE_LEVEL;
  return REPORT_SAMPLE_WORKSHEETS[String(level)];
}
