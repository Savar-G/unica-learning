import type { FactsStep } from "@/lib/assessment";
import type { TestError } from "@/lib/test-api";

export type FactsStepResult = { ok: true; step: FactsStep } | { ok: false; error: TestError; step?: FactsStep };

export const FACT_ANSWER_MAX = 3;
export const isFactResponse = (v: unknown): v is string => typeof v === "string" && /^\d{0,3}$/.test(v);
export const isFactTime = (v: unknown): v is number | null => v === null || (typeof v === "number" && Number.isFinite(v) && v >= 0);
