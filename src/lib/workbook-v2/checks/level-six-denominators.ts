/** Ceilings from the Level 6 source exercises, by introductory, practice and review stage. */
const CEILINGS: Record<string, readonly [number, number, number]> = {
  "6-1": [10, 10, 95],
  "6-2": [42, 54, 56],
  "6-3": [21, 25, 28],
  "6-4": [24, 60, 60],
  "6-5": [30, 60, 120],
  "6-6": [60, 60, 60],
  "6-7": [9, 10, 10],
  "6-8": [9, 10, 10],
  "6-9": [9, 12, 30],
  "6-10": [17, 20, 28],
  "6-11": [21, 25, 30],
  "6-12": [24, 24, 24],
  "6-13": [12, 24, 30],
  "6-14": [8, 12, 16],
  "6-15": [9, 9, 11],
  "6-16": [10, 21, 24],
  "6-17": [20, 36, 84],
  "6-18": [24, 36, 60],
  "6-20": [100, 1000, 1000],
};

export function levelSixDenominatorCap(topic: string, firstPage: number, shape: string): number | undefined {
  const stage = Math.floor((firstPage - 1) / 2) % 10;
  if (topic === "6-4" && shape === "lcm.three") return stage < 3 ? 60 : 90;
  if (topic === "6-4" && shape === "frac.rewrite-three") return 90;
  return CEILINGS[topic]?.[stage < 3 ? 0 : stage < 7 ? 1 : 2];
}
