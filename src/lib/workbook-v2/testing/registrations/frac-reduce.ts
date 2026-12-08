import { reduceRegistration } from "../fraction-reduce-registration";

/** One common prime a step, the smallest first. */
export const reduceStepsRegistration = reduceRegistration("frac.reduce", (top, bottom, factor) => {
  const lines: string[] = [];
  let [t, b, rest] = [top, bottom, factor];
  for (let p = 2; rest > 1; ) {
    if (rest % p !== 0) { p++; continue; }
    lines.push(`${t}/${b} = ${t / p}/${b / p}`);
    [t, b, rest] = [t / p, b / p, rest / p];
  }
  return lines;
}, ["24/36 = 12/18", "12/18 = 6/9", "6/9 = 2/3"]);
