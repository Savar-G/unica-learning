import { R3_DESK_VARIANTS } from "./r3-desk";
import { R3_SPOTLIGHT_VARIANTS } from "./r3-spotlight";
import type { VariantDefinition } from "../types";

// Round 3: one finalist for each layout, with every Round 2 note applied.
export const ROUND3_VARIANTS: readonly VariantDefinition[] = [...R3_DESK_VARIANTS, ...R3_SPOTLIGHT_VARIANTS];
