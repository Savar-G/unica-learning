import type { TestStep } from "./types";

export const breakDue = (step: TestStep): boolean => step.status === "question" && step.number === step.breakAfter + 1;
