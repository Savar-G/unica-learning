"use client";

import type { VariantDefinition } from "../types";
import { NotebookSpreadVariant } from "./variant-notebook";
import { QuietStageVariant } from "./variant-stage";
import { PencilRailVariant } from "./variant-rail";
import { TactileBoardVariant } from "./variant-board";
import "./neon.css";

export const NEON_VARIANTS: readonly VariantDefinition[] = [
  {
    id: "neon-1",
    model: "Neon High",
    shortLabel: "Neon 1",
    name: "Notebook Spread",
    summary:
      "Tactile open-book paper sheet on the left paired with a sculpted 3×4 calculator deck on the right and a top margin ribbon.",
    Component: NotebookSpreadVariant,
  },
  {
    id: "neon-2",
    model: "Neon High",
    shortLabel: "Neon 2",
    name: "Quiet Stage",
    summary:
      "Distraction-free single-column white studio with a horizon progress hairline and a wide horizontal 1–0 bottom answer dock.",
    Component: QuietStageVariant,
  },
  {
    id: "neon-3",
    model: "Neon High",
    shortLabel: "Neon 3",
    name: "Pencil Rail",
    summary:
      "Persistent left orientation rail with phase progress, a centered slate with labelled slot tabs, and a right calculator column.",
    Component: PencilRailVariant,
  },
  {
    id: "neon-4",
    model: "Neon High",
    shortLabel: "Neon 4",
    name: "Tactile Board",
    summary:
      "Geometric card workshop with a 10-block progress meter, equation showcase over an elevated answer tile, and a 5×2 + action cluster tray.",
    Component: TactileBoardVariant,
  },
];
