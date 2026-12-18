export const UPLOAD_SLOTS = 2;

export const UPLOAD_TIMEOUT_MS = 90_000;
export const REQUEST_TIMEOUT_MS = 20_000;

const QUICK_TRIES = 20;
const QUICK_MS = 1_500;
const HELD_MS = [5_000, 10_000, 15_000] as const;

export function busyWait(tries: number): { delayMs: number; held: boolean } {
  if (tries < QUICK_TRIES) return { delayMs: QUICK_MS, held: false };
  return { delayMs: HELD_MS[Math.min(tries - QUICK_TRIES, HELD_MS.length - 1)], held: true };
}

const FREQUENCY_MS = 30_000;

export const waitsForRoom = (code: string) => code === "busy" || code === "frequency";

export function roomWait(code: string, tries: number): { delayMs: number; held: boolean } {
  return code === "frequency" ? { delayMs: FREQUENCY_MS, held: true } : busyWait(tries);
}

export function nextUploads(uploads: readonly { key: string; status: string }[], running: ReadonlySet<string>, slots = UPLOAD_SLOTS): string[] {
  const free = slots - [...running].filter((key) => uploads.some((u) => u.key === key)).length;
  if (free <= 0) return [];
  return uploads.filter((u) => u.status === "waiting" && !running.has(u.key)).slice(0, free).map((u) => u.key);
}
