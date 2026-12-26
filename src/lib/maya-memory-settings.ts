import type { insightFor, MemorySource } from "@/lib/maya-memory";

export const MEMORY_VERSION = "2026-12-20-learning-outcomes";
export const memoryAvailable = (value: string | undefined) => value === undefined || value === "on";
export const preferences = {
  auto: "Let Maya choose",
  try: "Let my child try first",
  brief: "Use shorter explanations",
  picture: "Offer a drawing",
  words: "Use words without drawing",
  example: "Offer a worked example",
  slow: "Go one step at a time",
} satisfies Record<MemorySource["preference"], string>;

export type Preference = keyof typeof preferences;
export const isPreference = (value: unknown): value is Preference => typeof value === "string" && Object.hasOwn(preferences, value);
export type MemoryPanel = {
  revision: number;
  enabled: boolean;
  notice: boolean;
  preference: Preference;
  insights: ReturnType<typeof insightFor>[];
};
export type MemoryAction = "enable" | "clear" | "disable" | "preference";

export function savedRevision(value: unknown, prior: number): number | null {
  if (!value || typeof value !== "object" || !("ok" in value) || value.ok !== true || !("revision" in value)) return null;
  return typeof value.revision === "number" && Number.isSafeInteger(value.revision) && value.revision > prior ? value.revision : null;
}
