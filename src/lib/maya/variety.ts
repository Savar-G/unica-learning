export type WordingId = string;
export type WordingHistory = Record<WordingId, number>;

export interface Variety {
  rng: number;
  seq: number;
  heard: Record<WordingId, [number, number]>;
  history: WordingHistory;
  name: string | null;
  nameAt: number | null;
}

export const NAME_GAP = 3;

export function newVariety(input: { random: number; history?: WordingHistory; name?: string | null }): Variety {
  const history: WordingHistory = {};
  for (const [id, at] of Object.entries(input.history ?? {})) if (Number.isFinite(at)) history[id] = at;
  const name = typeof input.name === "string" && input.name.trim() !== "" ? input.name.trim() : null;
  return { rng: input.random >>> 0, seq: 0, heard: {}, history, name, nameAt: null };
}

export function nextRandom(v: Variety): number {
  v.rng = (v.rng + 0x6d2b79f5) >>> 0;
  let t = v.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function chooseWording(v: Variety, ids: readonly WordingId[], at: number): number {
  const call = (id: WordingId) => (Object.hasOwn(v.heard, id) ? v.heard[id][0] : -1);
  const past = (id: WordingId) => (Object.hasOwn(v.history, id) ? v.history[id] : -Infinity);
  const firstCall = Math.min(...ids.map(call));
  let pool = ids.map((id, i) => [id, i] as const).filter(([id]) => call(id) === firstCall);
  const oldest = Math.min(...pool.map(([id]) => past(id)));
  pool = pool.filter(([id]) => past(id) === oldest);
  const [id, index] = pool[Math.floor(nextRandom(v) * pool.length)];
  v.seq += 1;
  v.heard[id] = [v.seq, at];
  return index;
}

export function nameNow(v: Variety, turn: number): boolean {
  if (v.name === null || (v.nameAt !== null && turn - v.nameAt < NAME_GAP)) return false;
  return nextRandom(v) < 0.5;
}

export function withName(text: string, name: string | null): string {
  return name === null ? text.replace(/,? ?\{name\}/g, "") : text.replace(/\{name\}/g, name);
}

export const heardInCall = (v: Variety): WordingHistory => Object.fromEntries(Object.entries(v.heard).map(([id, [, at]]) => [id, at]));
