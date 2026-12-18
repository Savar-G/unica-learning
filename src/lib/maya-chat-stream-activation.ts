export const MAYA_CHAT_STREAM_NOT_BEFORE = Date.parse("2026-11-16T20:33:36Z");

export function mayaChatStreamEnabled(value: string | undefined, now: number): boolean {
  return value === "on" && Number.isFinite(now) && now >= MAYA_CHAT_STREAM_NOT_BEFORE;
}
