import { R2_NEON_VARIANTS } from "./r2-neon";
import { R2_OPUS_VARIANTS } from "./r2-opus";
import { R2_SOL_VARIANTS } from "./r2-sol";
import type { VariantDefinition } from "../types";

const byId = (list: readonly VariantDefinition[], id: string) =>
  list.find((v) => v.id === id) ?? list[0];

// Row 1: Warm Split Desk hybrids (r2-1, r2-2). Row 2: Open Centered + Horizontal Dock hybrids (r2-3, r2-4).
export const ROUND2_SPLIT_VARIANTS: readonly VariantDefinition[] = [
  byId(R2_OPUS_VARIANTS, "r2-1"),
  byId(R2_NEON_VARIANTS, "r2-2"),
];

export const ROUND2_CENTERED_VARIANTS: readonly VariantDefinition[] = [
  byId(R2_OPUS_VARIANTS, "r2-3"),
  byId(R2_SOL_VARIANTS, "r2-4"),
];

export const ROUND2_VARIANTS: readonly VariantDefinition[] = [
  ...ROUND2_SPLIT_VARIANTS,
  ...ROUND2_CENTERED_VARIANTS,
];
