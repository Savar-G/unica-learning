import type { OperationLimits } from "@/lib/question-package";

export const TEACHING_SOURCE = "maya-teaching";

export const MAYA_TEACHING_LIMITS: OperationLimits = Object.freeze({ wholeResult: 999_999, divisor: 999, placeValue: true, templateShown: true, comparison: true });

export function teachingLimits(raw: unknown): OperationLimits | undefined {
  return typeof raw === "object" && raw !== null && (raw as { operationSource?: unknown }).operationSource === TEACHING_SOURCE ? MAYA_TEACHING_LIMITS : undefined;
}
