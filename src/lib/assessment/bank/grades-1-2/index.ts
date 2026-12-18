import { keepSumsTogether, type TaggedTemplate } from "../kit";
import { LEVEL_K } from "./level-k";
import { LEVEL_1 } from "./level-1";
import { LEVEL_2 } from "./level-2";
import { LEVEL_3 } from "./level-3";

export const GRADE_1_2_BANK: readonly TaggedTemplate[] = [...LEVEL_K, ...LEVEL_1, ...LEVEL_2, ...LEVEL_3].map(keepSumsTogether);
