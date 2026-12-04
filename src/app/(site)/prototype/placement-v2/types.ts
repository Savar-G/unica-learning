// Throwaway UI prototype contract for UNI-320 (A15 — Design pass for Placement Test v2 screens).
// Twelve structurally distinct interactive variations across 3 models (Neon High, Opus 5.5 High, GPT-6.1 Sol High),
// switchable via ?variant=<id>&screen=<screen>&viewport=<desktop|phone> on /prototype/placement-v2.

import type { ComponentType } from "react";

export type PrototypeScreen =
  | "start"
  | "rules"
  | "facts"
  | "question-fraction"
  | "question-remainder"
  | "end-email"
  | "region-goals";

export type PrototypeViewport = "desktop" | "phone";

export type ModelAuthor = "Neon High" | "Opus 5.5 High" | "GPT-6.1 Sol High";

export interface PrototypeProps {
  screen: PrototypeScreen;
  onNavigate: (next: PrototypeScreen) => void;
  viewport: PrototypeViewport;
  childName: string;
  onChildNameChange: (name: string) => void;
  grade: number;
  onGradeChange: (grade: number) => void;
}

export interface VariantDefinition {
  id: string;
  model: ModelAuthor;
  shortLabel: string;
  name: string;
  summary: string;
  Component: ComponentType<PrototypeProps>;
}

export const SCREEN_ORDER: readonly { id: PrototypeScreen; label: string }[] = [
  { id: "start", label: "Start" },
  { id: "rules", label: "Rules" },
  { id: "facts", label: "Facts (2m)" },
  { id: "question-fraction", label: "Fraction Q" },
  { id: "question-remainder", label: "Remainder Q" },
  { id: "end-email", label: "End + Email" },
  { id: "region-goals", label: "Region + Goals" },
] as const;

export const GRADES = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;

export const SAMPLE_FACTS = [
  { prompt: "7 × 8", answer: "56" },
  { prompt: "15 − 9", answer: "6" },
  { prompt: "54 ÷ 6", answer: "9" },
  { prompt: "8 + 7", answer: "15" },
  { prompt: "9 × 6", answer: "54" },
  { prompt: "48 ÷ 8", answer: "6" },
] as const;

export const SAMPLE_FRACTION_QUESTION = {
  eyebrow: "Level 5 · Fractions",
  prompt: "Add. Give your answer as a fraction.",
  leftNum: "3",
  leftDen: "4",
  operator: "+",
  rightNum: "1",
  rightDen: "8",
  progressLabel: "about 18 questions left",
  progressPercent: 42,
} as const;

export const SAMPLE_REMAINDER_QUESTION = {
  eyebrow: "Level 4 · Division",
  prompt: "Divide. Give the quotient and remainder.",
  expression: "47 ÷ 6 =",
  progressLabel: "about 14 questions left",
  progressPercent: 58,
} as const;

export const REQUIRED_COPY = {
  deviceNote: "Best on a computer or tablet.",
  rulesMain:
    "Do this on your own, with no help and no outside tools (AI or a calculator). If you do not take this test properly, you will be placed at the wrong level.",
  rulesScrapPaper: "Use scrap paper or work it out in your head.",
  endHeading: "You did it.",
  finishLater: "Email me a link to finish later",
} as const;

export const CANADA_PROVINCES = [
  "Alberta",
  "British Columbia",
  "Manitoba",
  "New Brunswick",
  "Newfoundland and Labrador",
  "Nova Scotia",
  "Ontario",
  "Prince Edward Island",
  "Quebec",
  "Saskatchewan",
] as const;

export const US_STATES = [
  "California",
  "Colorado",
  "Florida",
  "Illinois",
  "Massachusetts",
  "New York",
  "Oregon",
  "Texas",
  "Virginia",
  "Washington",
] as const;

export const GOAL_QUESTIONS = [
  {
    id: "main-goal",
    question: "What is your main goal for math this year?",
    options: [
      "Catch up on missed fundamentals",
      "Stay confident with school math",
      "Move ahead of grade level",
      "Build speed and accuracy with daily practice",
    ],
  },
  {
    id: "homework-feel",
    question: "How does math homework usually go at home?",
    options: [
      "Smooth most days",
      "Takes a lot of reminders and help",
      "Often ends in frustration",
      "Finishes fast and needs more challenge",
    ],
  },
  {
    id: "daily-rhythm",
    question: "How much daily math practice fits your family's routine?",
    options: [
      "About 15 minutes a day",
      "About 20 to 25 minutes a day",
      "30 minutes or more a day",
    ],
  },
] as const;
