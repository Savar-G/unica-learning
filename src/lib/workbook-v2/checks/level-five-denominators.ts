/**
 * Denominator limits by source sheet. Each row lists the ten sheet ceilings for one topic.
 * Unphotographed sheets use the neighboring source examples for the same teaching step.
 * A continuation can recall a smaller denominator. A larger denominator must fit its own sheet.
 */
const COMMON_CAPS: Record<string, readonly number[]> = {
  "5-2": [11, 13, 13, 15, 17, 17, 20, 20, 20, 20],
  "5-3": [13, 13, 15, 16, 18, 18, 20, 20, 20, 20],
  "5-4": [10, 12, 12, 14, 14, 16, 18, 20, 20, 20],
  // Sheet 1 is the authored bridge. E45a supplies the LCM forms on sheets 2–5.
  // Sheet 2 uses its exact-multiple subset. E50a supplies the rewrites and sums on sheets 6–10.
  "5-5": [36, 20, 60, 60, 60, 42, 42, 42, 42, 42],
  "5-6": [40, 40, 42, 60, 70, 70, 70, 70, 70, 70],
  "5-7": [30, 35, 42, 56, 70, 70, 72, 77, 80, 80],
  "5-8": [12, 18, 24, 36, 48, 50, 60, 72, 80, 80],
  "5-9": [48, 48, 48, 50, 50, 54, 60, 66, 70, 70],
  "5-10": [40, 42, 48, 50, 50, 60, 70, 80, 90, 90],
  "5-11": [9, 10, 12, 12, 15, 16, 18, 20, 24, 24],
  "5-12": [7, 8, 9, 10, 11, 12, 15, 18, 24, 24],
  "5-13": [15, 18, 20, 21, 24, 24, 28, 30, 36, 36],
  "5-14": [24, 30, 36, 48, 60, 60, 60, 70, 70, 70],
  "5-15": [8, 9, 9, 9, 9, 9, 9, 9, 9, 9],
  "5-16": [17, 18, 18, 18, 18, 20, 20, 20, 20, 20],
  "5-17": [8, 10, 10, 10, 10, 12, 16, 18, 20, 20],
  "5-18": [15, 15, 16, 18, 18, 18, 20, 20, 20, 20],
  "5-19": [10, 15, 18, 20, 20, 24, 25, 25, 25, 30],
  "5-20": [30, 30, 30, 30, 30, 36, 36, 42, 42, 42],
};

export function levelFiveDenominatorCap(topic: string, firstPage: number, shape: string): number | undefined {
  if (topic === "5-5" && shape === "lcm.pair" && firstPage === 91) return 60;
  // The single-fraction rewrites in 5-4 are separate practice from the sums.
  if (topic === "5-4" && shape === "frac.rewrite") return 20;
  return COMMON_CAPS[topic]?.[Math.floor((firstPage - 1) / 2) % 10];
}

/** The LCM pairs on E45a reach 20. The fraction operands on E50a reach 15. */
export function levelFiveOperandCap(topic: string, firstPage: number, shape: string): number | undefined {
  if (topic !== "5-5") return undefined;
  return firstPage < 91 || shape === "lcm.pair" ? 20 : 15;
}

/** Lower bounds on the median denominator of practice sheets. Review rows may use earlier material. */
const PRACTICE_FLOORS: Record<string, readonly [number, number, number]> = {
  "5-2": [5, 9, 13],
  "5-3": [6, 9, 13],
  "5-4": [4, 8, 12],
  "5-5": [12, 18, 24],
  "5-6": [12, 24, 30],
  "5-7": [12, 20, 24],
  "5-8": [8, 12, 24],
  "5-9": [10, 14, 20],
  "5-10": [18, 24, 28],
  "5-11": [5, 8, 12],
  "5-12": [5, 6, 9],
  "5-13": [5, 8, 12],
  "5-14": [8, 12, 15],
  "5-15": [5, 6, 7],
  "5-16": [5, 8, 10],
  "5-17": [4, 6, 8],
  "5-18": [4, 6, 8],
  "5-19": [5, 6, 8],
  "5-20": [6, 9, 12],
};

export function levelFiveDenominatorFloor(topic: string, firstPage: number, shape: string): number | undefined {
  const sheet = Math.floor((firstPage - 1) / 2) % 10;
  if (topic === "5-5" && shape !== "lcm.pair") return shape === "frac.rewrite" ? 12 : 18;
  // With simplest operands of denominator at most 20, an LCD of 24 offers no reducible unlike sums.
  if (topic === "5-6" && (sheet === 3 || sheet === 4) && shape === "frac.add") return 18;
  if (shape === "frac.to-improper" || shape === "frac.rewrite" || !PRACTICE_FLOORS[topic]) return undefined;
  return PRACTICE_FLOORS[topic][sheet < 3 ? 0 : sheet < 7 ? 1 : 2];
}
