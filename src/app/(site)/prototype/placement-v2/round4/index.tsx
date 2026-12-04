"use client";

// UNI-320 Round 4: one flow built from the Round 3 picks, screen by screen.
// White Desk (r4d-*) for Start, Rules and End + Email. Spotlight (r4o-*) for Facts, Questions and Region + Goals.
// The four variants differ only in the Rules look and the question progress look (A to D).

import type { PrototypeProps, VariantDefinition } from "../types";
import { EndEmailScreen, RulesScreen, StartScreen, type RulesLook } from "./r4-desk";
import { S3Facts, S3Question, S3Region, rootClass, type ProgressLook } from "./r4-spotlight";

type Look = RulesLook & ProgressLook;

function DeskFrame({ p, parent, children }: { p: PrototypeProps; parent?: boolean; children: React.ReactNode }) {
  const cls = ["r4d-root", parent && "r4d-parent-surface", p.viewport === "phone" && "r4d-phone"].filter(Boolean).join(" ");
  return <div className={cls}>{children}</div>;
}

function SpotFrame({ p, children }: { p: PrototypeProps; children: React.ReactNode }) {
  return <div className={rootClass("r4o3", p)}>{children}</div>;
}

function Round4Flow({ rules, progress, ...p }: PrototypeProps & { rules: RulesLook; progress: ProgressLook }) {
  const { screen } = p;
  if (screen === "start") return <DeskFrame p={p}><StartScreen {...p} /></DeskFrame>;
  if (screen === "rules") return <DeskFrame p={p}><RulesScreen {...p} look={rules} /></DeskFrame>;
  if (screen === "end-email") return <DeskFrame p={p} parent><EndEmailScreen {...p} /></DeskFrame>;
  return (
    <SpotFrame p={p}>
      {screen === "facts" && <S3Facts {...p} />}
      {screen === "question-fraction" && <S3Question key="f" kind="fraction" look={progress} {...p} />}
      {screen === "question-remainder" && <S3Question key="r" kind="remainder" look={progress} {...p} />}
      {screen === "region-goals" && <S3Region childName={p.childName} grade={p.grade} />}
    </SpotFrame>
  );
}

const LOOKS: readonly { look: Look; rules: string; progress: string }[] = [
  { look: "a", rules: "numbered card (Round 3)", progress: "12 segments + pill (Round 3)" },
  { look: "b", rules: "two icon tiles", progress: "thin line + \"About 18 to go\"" },
  { look: "c", rules: "tick both to start", progress: "12 dots + \"18 questions left\"" },
  { look: "d", rules: "statement + sticky note", progress: "trail to a finish flag" },
];

const COMPONENTS: Record<Look, (p: PrototypeProps) => React.ReactElement> = {
  a: (p) => <Round4Flow {...p} rules="a" progress="a" />,
  b: (p) => <Round4Flow {...p} rules="b" progress="b" />,
  c: (p) => <Round4Flow {...p} rules="c" progress="c" />,
  d: (p) => <Round4Flow {...p} rules="d" progress="d" />,
};

const FinalFlow = (p: PrototypeProps) => <Round4Flow {...p} rules="a" progress="c" />;

export const ROUND4_FINAL: VariantDefinition = {
  id: "r4-final",
  model: "Opus 5.5 High",
  shortLabel: "Final",
  name: "Final design",
  summary: "Your picks: Rules look A (plain numbered card, no orange box, no corner) and progress look C (12 dots + \"18 questions left\"). No pills in the top bars.",
  Component: FinalFlow,
};

export const ROUND4_LOOKS: readonly VariantDefinition[] = LOOKS.map(({ look, rules, progress }) => ({
  id: `r4-${look}`,
  model: "Opus 5.5 High",
  shortLabel: `R4 · ${look.toUpperCase()}`,
  name: `Look ${look.toUpperCase()}`,
  summary: `Your per-screen picks in one flow. Rules: ${rules}. Question progress: ${progress}. Start, End + Email and Region + Goals are the same in all four.`,
  Component: COMPONENTS[look],
}));

export const ROUND4_VARIANTS: readonly VariantDefinition[] = [ROUND4_FINAL, ...ROUND4_LOOKS];
