export const RATE = 24_000;
export const FRAME = 480;
export const FRAME_MS = 20;
export const HOLE_MS = 60;

export const samplesIn = (ms: number) => Math.round((RATE * ms) / 1000);
export const msOf = (pcm: Int16Array) => (pcm.length * 1000) / RATE;
export const silence = (ms: number) => new Int16Array(samplesIn(ms));
const clamp = (x: number) => Math.max(-32_768, Math.min(32_767, Math.round(x)));

export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let x = Math.imul(state ^ (state >>> 15), state | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export const rms = (pcm: Int16Array) => Math.sqrt(pcm.reduce((sum, x) => sum + x * x, 0) / Math.max(1, pcm.length));

export function atLevel(pcm: Int16Array, level: number): Int16Array {
  const now = rms(pcm);
  return now ? pcm.map((x) => clamp((x * level) / now)) : pcm;
}

export function joined(...parts: readonly Int16Array[]): Int16Array {
  const out = new Int16Array(parts.reduce((sum, x) => sum + x.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

export function mixed(under: Int16Array, over: Int16Array, fromMs = 0): Int16Array {
  const from = samplesIn(fromMs);
  const out = new Int16Array(Math.max(under.length, from + over.length));
  out.set(under);
  over.forEach((x, i) => { out[from + i] = clamp(out[from + i] + x); });
  return out;
}

const syllables = (i: number, length: number) => {
  const edge = Math.min(1, i / samplesIn(25), (length - i) / samplesIn(25));
  return edge * (0.7 + 0.3 * Math.cos((2 * Math.PI * 4 * i) / RATE));
};

export function toneWord(hz: number, ms: number, level: number): Int16Array {
  const length = samplesIn(ms);
  return atLevel(Int16Array.from({ length }, (_, i) => 8000 * syllables(i, length) * Math.sin((2 * Math.PI * hz * i) / RATE)), level);
}

export function television(ms: number, level: number, seed = 1): Int16Array {
  const next = seeded(seed);
  let low = 0;
  const length = samplesIn(ms);
  return atLevel(Int16Array.from({ length }, (_, i) => {
    low += 0.25 * (next() * 2 - 1 - low);
    return 12_000 * low * (0.75 + 0.25 * Math.sin((2 * Math.PI * 3 * i) / RATE));
  }), level);
}

export function echoey(pcm: Int16Array, seed = 1): Int16Array {
  const next = seeded(seed);
  const paths = Array.from({ length: 12 }, (_, i) => ({ after: samplesIn(12 + i * 24 + next() * 12), gain: 0.5 * Math.exp(-i / 4) * (next() < 0.5 ? -1 : 1) }));
  const out = new Float64Array(pcm.length + samplesIn(400));
  pcm.forEach((x, i) => { out[i] += x; for (const { after, gain } of paths) out[i + after] += x * gain; });
  return Int16Array.from(out, clamp);
}

export function withHoles(pcm: Int16Array, everyMs: number): Int16Array {
  const out = pcm.slice();
  for (let i = samplesIn(everyMs / 2); i < out.length; i += samplesIn(everyMs)) out.fill(0, i, i + samplesIn(HOLE_MS));
  return out;
}

export function higher(pcm: Int16Array, by: number): Int16Array {
  return Int16Array.from({ length: Math.floor((pcm.length - 1) / by) }, (_, i) => {
    const at = i * by, left = Math.floor(at);
    return clamp(pcm[left] + (at - left) * (pcm[left + 1] - pcm[left]));
  });
}

export function trimmed(pcm: Int16Array): Int16Array {
  const heard = (x: number) => Math.abs(x) > 200;
  return pcm.slice(Math.max(0, pcm.findIndex(heard)), pcm.findLastIndex(heard) + 1);
}

export function wav(pcm: Int16Array): Buffer {
  const head = Buffer.alloc(44);
  head.write("RIFF", 0); head.writeUInt32LE(36 + pcm.length * 2, 4); head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(RATE, 24);
  head.writeUInt32LE(RATE * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write("data", 36); head.writeUInt32LE(pcm.length * 2, 40);
  return Buffer.concat([head, Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)]);
}
