import { reduceRegistration } from "../fraction-reduce-registration";

/** The greatest common factor at once. */
export const reduceOnceRegistration = reduceRegistration("frac.reduce-once", (top, bottom, factor) => [
  `${top} ÷ ${factor} = ${top / factor}`, `${bottom} ÷ ${factor} = ${bottom / factor}`, `${top}/${bottom} = ${top / factor}/${bottom / factor}`,
], ["24 ÷ 12 = 2", "36 ÷ 12 = 3", "24/36 = 2/3"]);
