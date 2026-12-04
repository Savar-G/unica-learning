"use client";

import type { VariantDefinition } from "../types";
import { CalmDesk } from "./v1-desk";
import { WorkbookPage } from "./v2-page";
import { Spotlight } from "./v3-spotlight";
import { SideRail } from "./v4-rail";

export const OPUS_VARIANTS: readonly VariantDefinition[] = [
  {
    id: "opus-1",
    model: "Opus 5.5 High",
    shortLabel: "Opus 1",
    name: "Calm Desk",
    summary:
      "Two-pane desk: question on a soft left pane, phone-order keypad (1-2-3 on top) on the right, full-width tangerine progress band. Phone stacks the question over a thumb-zone pad.",
    Component: CalmDesk,
  },
  {
    id: "opus-2",
    model: "Opus 5.5 High",
    shortLabel: "Opus 2",
    name: "Workbook Page",
    summary:
      "Every screen is one paper sheet like the mailed workbook. Progress is the pencil thread down the margin; the pad is a 13-key ruler strip docked on the sheet. Warm-up is a worksheet column.",
    Component: WorkbookPage,
  },
  {
    id: "opus-3",
    model: "Opus 5.5 High",
    shortLabel: "Opus 3",
    name: "Spotlight",
    summary:
      "No panes, no cards: one giant centred expression, a ring progress meter in the header, and a floating two-row keypad dock with Submit built in. Parent questions run one at a time.",
    Component: Spotlight,
  },
  {
    id: "opus-4",
    model: "Opus 5.5 High",
    shortLabel: "Opus 4",
    name: "Side Rail",
    summary:
      "Three-column workspace: a left rail with the child, five phases, and a tall vertical meter; one centre card; a right tool column with a calculator-order keypad (7-8-9 on top) or the parent panel.",
    Component: SideRail,
  },
];
