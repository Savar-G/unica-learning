"use client";

import type { PrototypeProps, VariantDefinition } from "../types";
import { SolExperience } from "./experience";
import "./sol.css";

function Folio(props: PrototypeProps) { return <SolExperience {...props} design={1} />; }
function ClearSpace(props: PrototypeProps) { return <SolExperience {...props} design={2} />; }
function SideBySide(props: PrototypeProps) { return <SolExperience {...props} design={3} />; }
function FieldNotes(props: PrototypeProps) { return <SolExperience {...props} design={4} />; }

export const SOL_VARIANTS: readonly VariantDefinition[] = [
  { id: "sol-1", model: "GPT-6.1 Sol High", shortLabel: "Sol 1", name: "The Folio", summary: "An editorial page with a chapter rail, central question and separate right-hand number pad.", Component: Folio },
  { id: "sol-2", model: "GPT-6.1 Sol High", shortLabel: "Sol 2", name: "Clear Space", summary: "A single central question above a low, wide answer dock. Progress follows the top edge.", Component: ClearSpace },
  { id: "sol-3", model: "GPT-6.1 Sol High", shortLabel: "Sol 3", name: "Side by Side", summary: "Two full-height panes separate reading from answering, with a vertical progress seam and calculator-style keys.", Component: SideBySide },
  { id: "sol-4", model: "GPT-6.1 Sol High", shortLabel: "Sol 4", name: "Field Notes", summary: "A numbered working page with a segmented progress ruler and a horizontal answer tray.", Component: FieldNotes },
];
