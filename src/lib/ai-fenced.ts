// External (LLM output): without constrained response_format, models occasionally wrap JSON responses in Markdown code fences.

const fenced = new WeakSet<object>();

export function noteFenced(value: unknown): void {
  if (typeof value === "object" && value !== null) fenced.add(value);
}

export const readFromFence = (value: unknown): boolean => typeof value === "object" && value !== null && fenced.has(value);
