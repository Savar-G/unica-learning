export interface SpokenLine {
  speaker: "maya" | "child" | "note";
  text: string;
  second: number;
}

export interface NewLines {
  from: number;
  lines: SpokenLine[];
  sum: number;
}

// External (LiveKit): a reliable data message can carry about 15 KB, so a longer text is left for the browser to read.
const MAX_BYTES = 12_000;
const MAX_LINES = 2_000;

const same = (a: SpokenLine, b: SpokenLine) => a.speaker === b.speaker && a.text === b.text && a.second === b.second;

export function linesSum(lines: readonly SpokenLine[]): number {
  let sum = 0x811c9dc5;
  for (const { speaker, text, second } of lines) {
    for (const char of `${speaker}\n${second}\n${text}\n`) sum = Math.imul(sum ^ char.codePointAt(0)!, 0x01000193);
  }
  return sum >>> 0;
}

export function newLines(told: readonly SpokenLine[], now: readonly SpokenLine[]): NewLines | null {
  let from = 0;
  while (from < told.length && from < now.length && same(told[from], now[from])) from++;
  if (from === told.length && from === now.length) return null;
  return { from, lines: now.slice(from), sum: linesSum(now) };
}

export const fitsMessage = (more: NewLines) => new TextEncoder().encode(JSON.stringify(more)).length <= MAX_BYTES;

export function readNewLines(raw: unknown): NewLines | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { from, lines, sum } = raw as Partial<NewLines>;
  if (!Number.isSafeInteger(from) || from! < 0 || !Number.isSafeInteger(sum) || !Array.isArray(lines) || lines.length > MAX_LINES) return null;
  const good = lines.every((x) => typeof x === "object" && x !== null && (x.speaker === "maya" || x.speaker === "child") && typeof x.text === "string" && Number.isFinite(x.second));
  return good ? { from: from!, lines: lines.map(({ speaker, text, second }) => ({ speaker, text, second })), sum: sum! } : null;
}

export function withNewLines(held: readonly SpokenLine[], more: NewLines): SpokenLine[] | null {
  if (more.from > held.length) return null;
  const lines = [...held.slice(0, more.from), ...more.lines];
  return linesSum(lines) === more.sum ? lines : null;
}

export function oneAtATime(run: () => Promise<void>): () => Promise<void> {
  let now: Promise<void> | null = null;
  let next: Promise<void> | null = null;
  const start = () => {
    const mine = run().finally(() => { if (now === mine) now = null; });
    now = mine;
    return mine;
  };
  return () => {
    if (!now) return start();
    next ??= now.catch(() => {}).then(() => { next = null; return start(); });
    return next;
  };
}
