import { WORK_TEXT_MAX } from "@/lib/test-api";

export interface Stroke {
  erase: boolean;
  w: number;
  pts: [number, number][];
}

export type BoardEvent =
  | { kind: "stroke"; stroke: Stroke; times: number[] | null }
  | { kind: "undo"; at: number }
  | { kind: "clear"; at: number };

export interface BoardState {
  strokes: Stroke[];
  text: string;
  log: BoardEvent[];
  shownAt?: number;
}

export const emptyBoard = (): BoardState => ({ strokes: [], text: "", log: [] });

export const hasDrawing = (strokes: readonly Stroke[]) => strokes.some((s) => !s.erase && s.pts.length > 0);

export const openMode = (board: Pick<BoardState, "strokes" | "text">, typing: boolean): "draw" | "type" =>
  typing && board.text !== "" && !hasDrawing(board.strokes) ? "type" : "draw";

export const PALM_AFTER_PEN_MS = 3000;
// External (Tablet digitizers): emit palm touch events milliseconds before stylus pen arrival and report wide palm contact radii.
export const PALM_SIZE = 40;

export interface PalmGuard {
  active: { id: number; kind: string } | null;
  penAt: number;
}

export const newPalmGuard = (): PalmGuard => ({ active: null, penAt: -Infinity });

export interface PointerInfo {
  id: number;
  kind: string;
  time: number;
  width?: number;
  height?: number;
}

export type DownDecision = "draw" | "ignore" | "replace";

export function pointerDown(guard: PalmGuard, p: PointerInfo): [PalmGuard, DownDecision] {
  if (p.kind === "pen") {
    const penAt = p.time;
    if (!guard.active) return [{ active: { id: p.id, kind: p.kind }, penAt }, "draw"];
    if (guard.active.kind === "touch") return [{ active: { id: p.id, kind: p.kind }, penAt }, "replace"];
    return [{ ...guard, penAt }, "ignore"];
  }
  if (guard.active) return [guard, "ignore"];
  if (p.kind === "touch") {
    const palmSized = (p.width ?? 0) >= PALM_SIZE || (p.height ?? 0) >= PALM_SIZE;
    if (palmSized || p.time - guard.penAt < PALM_AFTER_PEN_MS) return [guard, "ignore"];
  }
  return [{ ...guard, active: { id: p.id, kind: p.kind } }, "draw"];
}

export function pointerUp(guard: PalmGuard, p: PointerInfo): [PalmGuard, boolean] {
  const penAt = p.kind === "pen" ? p.time : guard.penAt;
  if (guard.active?.id !== p.id) return [{ ...guard, penAt }, false];
  return [{ active: null, penAt }, true];
}

const MARGIN = 0.04;
const MIN_SIDE = 0.2;
const MAX_DOWN = 2;

export interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function exportFrame(strokes: readonly Stroke[], boardWidth: number): Frame {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const s of strokes) {
    if (s.erase) continue;
    const r = s.w / 2 / boardWidth;
    for (const [x, y] of s.pts) [x0, y0, x1, y1] = [Math.min(x0, x - r), Math.min(y0, y - r), Math.max(x1, x + r), Math.max(y1, y + r)];
  }
  if (x0 > x1) return { x: 0, y: 0, w: 1, h: 0.75 };
  const grow = (lo: number, hi: number, max: number): [number, number] => {
    [lo, hi] = [lo - MARGIN, hi + MARGIN];
    const short = MIN_SIDE - (hi - lo);
    if (short > 0) [lo, hi] = [lo - short / 2, hi + short / 2];
    if (lo < 0) [lo, hi] = [0, Math.min(max, hi - lo)];
    if (hi > max) [lo, hi] = [Math.max(0, lo - (hi - max)), max];
    return [lo, hi];
  };
  const [x, xEnd] = grow(x0, x1, 1);
  const [y, yEnd] = grow(y0, y1, MAX_DOWN);
  return { x, y, w: xEnd - x, h: yEnd - y };
}

export const DRAFT_ROOT = "unica-work:";
export const draftKey = (testId: string, questionId: string) => `${DRAFT_ROOT}${testId}:${questionId}`;
export const draftPrefix = (testId: string) => `${DRAFT_ROOT}${testId}:`;

const round = (n: number) => Math.round(n * 10_000) / 10_000;

const draftStroke = (s: Stroke): Stroke => ({ erase: s.erase, w: round(s.w), pts: s.pts.map(([x, y]) => [round(x), round(y)]) });
const draftTimes = (times: number[] | null, timeOrigin: number) => times?.map((t) => t + timeOrigin) ?? null;

export function encodeDraft(board: Pick<BoardState, "strokes" | "text"> & Partial<Pick<BoardState, "log" | "shownAt">>, timeOrigin = 0): string {
  return JSON.stringify({
    strokes: board.strokes.map(draftStroke),
    text: board.text,
    ...(board.log ? {
      v: 2,
      shownAt: (board.shownAt ?? 0) + timeOrigin,
      log: board.log.map((e) => e.kind === "stroke"
        ? { kind: e.kind, stroke: draftStroke(e.stroke), times: draftTimes(e.times, timeOrigin) }
        : { kind: e.kind, at: e.at + timeOrigin }),
    } : {}),
  });
}

export function createQuestionDraftEncoder() {
  const completedStrokes = new WeakMap<Stroke, string>();
  const completedEvents = new WeakMap<BoardEvent, { timeOrigin: number; json: string }>();

  function strokeJSON(stroke: Stroke) {
    const saved = completedStrokes.get(stroke);
    if (saved !== undefined) return saved;
    const json = JSON.stringify(draftStroke(stroke));
    completedStrokes.set(stroke, json);
    return json;
  }

  return (board: BoardState, timeOrigin = 0) => {
    const strokes = board.strokes.map(strokeJSON).join(",");
    const log = board.log.map((event) => {
      const saved = completedEvents.get(event);
      if (saved && saved.timeOrigin === timeOrigin) return saved.json;
      const json = event.kind === "stroke"
        ? `{"kind":"stroke","stroke":${strokeJSON(event.stroke)},"times":${JSON.stringify(draftTimes(event.times, timeOrigin))}}`
        : JSON.stringify({ kind: event.kind, at: event.at + timeOrigin });
      completedEvents.set(event, { timeOrigin, json });
      return json;
    }).join(",");
    const shownAt = JSON.stringify((board.shownAt ?? 0) + timeOrigin);
    return `{"strokes":[${strokes}],"text":${JSON.stringify(board.text)},"v":2,"shownAt":${shownAt},"log":[${log}]}`;
  };
}

const isPoint = (p: unknown): p is [number, number] =>
  Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]);

const isStroke = (s: unknown): s is Stroke => {
  if (!s || typeof s !== "object") return false;
  const { erase, w, pts } = s as Partial<Stroke>;
  return typeof erase === "boolean" && typeof w === "number" && w > 0 && w <= 100 && Array.isArray(pts) && pts.length > 0 && pts.every(isPoint);
};

const isEvent = (e: unknown): e is BoardEvent => {
  if (!e || typeof e !== "object") return false;
  const event = e as Partial<BoardEvent>;
  if (event.kind === "undo" || event.kind === "clear") return Number.isFinite(event.at);
  return event.kind === "stroke" && isStroke(event.stroke) && (event.times === null ||
    (Array.isArray(event.times) && event.times.length === event.stroke.pts.length && event.times.every(Number.isFinite)));
};

export function decodeDraft(raw: string | null, timeOrigin = 0): BoardState | null {
  if (!raw) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const { strokes, text, v, shownAt, log } = data as { strokes?: unknown; text?: unknown; v?: unknown; shownAt?: unknown; log?: unknown };
  if (!Array.isArray(strokes) || !strokes.every(isStroke) || typeof text !== "string" || [...text].length > WORK_TEXT_MAX) return null;
  if (v === 2 && typeof shownAt === "number" && Number.isFinite(shownAt) && Array.isArray(log) && log.every(isEvent)) {
    return {
      strokes, text, shownAt: shownAt - timeOrigin,
      log: log.map((e) => e.kind === "stroke"
        ? { kind: e.kind, stroke: draftStroke(e.stroke), times: e.times?.map((t) => t - timeOrigin) ?? null }
        : { kind: e.kind, at: e.at - timeOrigin }),
    };
  }
  return { strokes, text, log: strokes.map((stroke) => ({ kind: "stroke", stroke, times: null })) };
}
