import { STROKES_MAX_BYTES } from "@/lib/test-api";
import type { BoardEvent, BoardState } from "@/lib/whiteboard";

export type TimedPoint = [x: number, y: number, t: number];

export type StrokeEvent =
  | { kind: "stroke"; erase: boolean; w: number; pts: TimedPoint[] }
  | { kind: "undo"; t: number }
  | { kind: "clear"; t: number };

export interface StrokeRecording {
  v: 1;
  width: number;
  height: number;
  events: StrokeEvent[];
}

export const STROKE_TIME_MAX_MS = 24 * 60 * 60_000;

const round4 = (n: number) => Math.round(n * 10_000) / 10_000;
const round2 = (n: number) => Math.round(n * 100) / 100;

export function recordStrokes(log: readonly BoardEvent[], shownAt: number, size: { width: number; height: number }): StrokeRecording | null {
  let last = 0;
  const since = (at: number) => {
    const t = Number.isFinite(at) ? Math.min(STROKE_TIME_MAX_MS, Math.max(0, Math.round(at - shownAt))) : last;
    last = Math.max(last, t);
    return last;
  };
  const events: StrokeEvent[] = [];
  for (const e of log) {
    if (e.kind !== "stroke") {
      events.push({ kind: e.kind, t: since(e.at) });
      continue;
    }
    const pts: TimedPoint[] = [];
    e.stroke.pts.forEach(([x, y], i) => {
      if (Number.isFinite(x) && Number.isFinite(y)) pts.push([round4(x), round4(y), e.times ? since(e.times[i]) : last]);
    });
    if (pts.length > 0 && e.stroke.w > 0) events.push({ kind: "stroke", erase: e.stroke.erase, w: round2(Math.min(e.stroke.w, 100)), pts });
  }
  if (!events.some((e) => e.kind === "stroke")) return null;
  const width = size.width > 0 ? Math.round(size.width) : 800;
  const height = size.height > 0 ? Math.round(size.height) : Math.round(width * 0.75);
  return { v: 1, width, height, events };
}

export const encodeStrokes = (recording: StrokeRecording): string => JSON.stringify(recording);

const THIN_STEPS = [0, 0.001, 0.002, 0.004, 0.008, 0.016];

export function fitStrokes(recording: StrokeRecording, maxBytes = STROKES_MAX_BYTES): StrokeRecording | null {
  for (const step of THIN_STEPS) {
    const fitted = step === 0 ? recording : { ...recording, events: recording.events.map((e) => (e.kind === "stroke" ? { ...e, pts: thin(e.pts, step) } : e)) };
    if (encodeStrokes(fitted).length <= maxBytes) return fitted;
  }
  return null;
}

const isRecord = (raw: unknown): raw is Record<string, unknown> => typeof raw === "object" && raw !== null && !Array.isArray(raw);
const isTime = (t: unknown): t is number => Number.isInteger(t) && (t as number) >= 0 && (t as number) <= STROKE_TIME_MAX_MS;
const isCoordinate = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= 100;
const isSide = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0 && n <= 10_000;

function readEvent(raw: unknown): StrokeEvent | null {
  if (!isRecord(raw)) return null;
  if (raw.kind === "undo" || raw.kind === "clear") return isTime(raw.t) ? { kind: raw.kind, t: raw.t } : null;
  if (raw.kind !== "stroke" || typeof raw.erase !== "boolean" || typeof raw.w !== "number" || !(raw.w > 0 && raw.w <= 100)) return null;
  if (!Array.isArray(raw.pts) || raw.pts.length === 0) return null;
  const pts: TimedPoint[] = [];
  for (const p of raw.pts) {
    if (!Array.isArray(p) || p.length !== 3 || !isCoordinate(p[0]) || !isCoordinate(p[1]) || !isTime(p[2])) return null;
    pts.push([p[0], p[1], p[2]]);
  }
  return { kind: "stroke", erase: raw.erase, w: raw.w, pts };
}

export function readStrokes(raw: unknown): StrokeRecording | null {
  if (!isRecord(raw) || raw.v !== 1 || !isSide(raw.width) || !isSide(raw.height) || !Array.isArray(raw.events)) return null;
  const events: StrokeEvent[] = [];
  for (const e of raw.events) {
    const event = readEvent(e);
    if (!event) return null;
    events.push(event);
  }
  if (!events.some((e) => e.kind === "stroke")) return null;
  return { v: 1, width: raw.width, height: raw.height, events };
}

export function parseStrokes(raw: unknown): { strokes: string | null; dropped?: "invalid" | "too_big" } {
  if (raw === undefined || raw === null) return { strokes: null };
  const recording = readStrokes(raw);
  if (!recording) return { strokes: null, dropped: "invalid" };
  const json = encodeStrokes(recording);
  return json.length <= STROKES_MAX_BYTES ? { strokes: json } : { strokes: null, dropped: "too_big" };
}

export type ReplayStroke = Omit<Extract<StrokeEvent, { kind: "stroke" }>, "kind">;

const startOf = (e: StrokeEvent) => (e.kind === "stroke" ? e.pts[0][2] : e.t);

export function boardAt(recording: StrokeRecording, t: number): ReplayStroke[] {
  let board: ReplayStroke[] = [];
  for (const e of recording.events) {
    if (startOf(e) > t) break;
    if (e.kind === "undo") board = board.slice(0, -1);
    else if (e.kind === "clear") board = [];
    else {
      const drawn = e.pts.findIndex((p) => p[2] > t);
      board.push({ erase: e.erase, w: e.w, pts: drawn === -1 ? e.pts : e.pts.slice(0, drawn) });
    }
  }
  return board;
}

export function replayLength(recording: StrokeRecording): number {
  let end = 0;
  for (const e of recording.events) end = Math.max(end, e.kind === "stroke" ? e.pts[e.pts.length - 1][2] : e.t);
  return end;
}

export interface StoredWork {
  strokes?: StrokeRecording;
  text?: string;
}

export function storedBoard(work: StoredWork, now: number): BoardState {
  const text = work.text ?? "";
  if (!work.strokes) return { strokes: [], text, log: [], shownAt: now };
  const shownAt = now - replayLength(work.strokes);
  const strokes = boardAt(work.strokes, Infinity).map(({ erase, w, pts }) => ({ erase, w, pts: pts.map(([x, y]): [number, number] => [x, y]) }));
  const log: BoardEvent[] = work.strokes.events.map((e) => e.kind === "stroke"
    ? { kind: "stroke", stroke: { erase: e.erase, w: e.w, pts: e.pts.map(([x, y]): [number, number] => [x, y]) }, times: e.pts.map(([, , t]) => shownAt + t) }
    : { kind: e.kind, at: shownAt + e.t });
  return { strokes, text, log, shownAt };
}

function thin(pts: TimedPoint[], step: number): TimedPoint[] {
  if (pts.length <= 2) return pts;
  const kept = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const [x, y] = kept[kept.length - 1];
    if (Math.hypot(pts[i][0] - x, pts[i][1] - y) >= step) kept.push(pts[i]);
  }
  kept.push(pts[pts.length - 1]);
  return kept;
}
