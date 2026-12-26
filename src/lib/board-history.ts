import { addChildInk, applyBatch, boardView, createScene, type Batch, type BoardPath, type Refusal, type Scene } from "@/lib/board";
import { fitView, frameAt, SVG_UNITS, type FrameStroke, type PlayStep, type Timeline } from "@/lib/board-svg";
import type { BoardSnapshot, PenHolder } from "@/lib/board-protocol";
import type { StrokeRecording, TimedPoint } from "@/lib/strokes";

export type { PenHolder } from "@/lib/board-protocol";

export interface InkStroke {
  erase: boolean;
  w: number;
  boardWidth: number;
  page: number;
  pts: TimedPoint[];
}

export type HistoryEvent =
  | { kind: "maya"; t: number; batchId: string; commands: unknown[] }
  | ({ kind: "stroke" } & InkStroke)
  | ({ kind: "recovered"; t: number } & InkStroke)
  | { kind: "undo"; t: number }
  | { kind: "clear"; t: number }
  | { kind: "skipped"; t: number; batchId: string }
  | { kind: "pen"; t: number; to: PenHolder };

export interface BoardHistory {
  readonly delivery?: BoardSnapshot;
  readonly v: 1;
  readonly revision: number;
  readonly events: readonly HistoryEvent[];
}

export type Refused = { ok: false; code: "pen_with_maya" | "pen_with_child" | "invalid_stroke" | "nothing_to_undo" | "full"; reason: string } | { ok: false; code: "refused"; reason: string; refusal: Refusal };
export type Change = { ok: true; history: BoardHistory } | Refused;

export const MAX_EVENTS = 4000;
const MAX_LOG = 2 * MAX_EVENTS;
export const MAX_POINTS = 2000;

export const createHistory = (): BoardHistory => ({ v: 1, revision: 0, events: [] });

export function penHolder(h: BoardHistory): PenHolder {
  const last = h.events.findLast((e) => e.kind === "pen");
  return last?.kind === "pen" ? last.to : "maya";
}

export const penHasMoved = (h: BoardHistory): boolean => h.events.some((e) => e.kind === "pen");

export function historyLength(h: BoardHistory): number {
  let end = 0;
  for (const e of h.events) end = Math.max(end, e.kind === "stroke" ? e.pts[e.pts.length - 1][2] : e.t);
  return end;
}

const round4 = (n: number) => Math.round(n * 10_000) / 10_000;
const round2 = (n: number) => Math.round(n * 100) / 100;

function push(h: BoardHistory, event: HistoryEvent): Change {
  const ink = event.kind === "stroke" || event.kind === "recovered" || event.kind === "maya";
  if (h.events.length >= (ink ? MAX_EVENTS : MAX_LOG)) return { ok: false, code: "full", reason: "The board is full. Clear it or start a new question." };
  return { ok: true, history: { v: 1, revision: h.revision + 1, events: [...h.events, event] } };
}

const at = (h: BoardHistory, t: number) => Math.max(historyLength(h), Number.isFinite(t) ? Math.round(t) : 0);

export function boardScene(h: BoardHistory): Scene {
  return replayScene(h.events) ?? createScene();
}

function replayScene(events: readonly HistoryEvent[]): Scene | null {
  let scene = createScene();
  for (const e of events) {
    if (e.kind === "maya") {
      const r = applyBatch(scene, { transactionId: e.batchId, commands: e.commands });
      if (!r.ok) return null;
      scene = r.scene;
    } else if (e.kind === "stroke" || e.kind === "recovered") {
      try {
        scene = addChildInk(scene, { page: e.page, stroke: { erase: e.erase, w: e.w, pts: e.pts.map(([x, y]) => [x, y]) }, boardWidth: e.boardWidth }).scene;
      } catch {
        return null;
      }
    }
  }
  return scene;
}

export function mayaWrites(h: BoardHistory, batch: Batch, t: number): Change {
  if (penHolder(h) !== "maya") return { ok: false, code: "pen_with_child", reason: "The child has the pen: Maya waits until it comes back." };
  const r = applyBatch(boardScene(h), batch);
  if (!r.ok) return { ok: false, code: "refused", reason: r.refusal.reason, refusal: r.refusal };
  return push(h, { kind: "maya", t: at(h, t), batchId: batch.transactionId, commands: [...batch.commands] });
}

export const mayaSkipped = (h: BoardHistory, batchId: string, t: number): Change => push(h, { kind: "skipped", t: at(h, t), batchId });

function movePen(h: BoardHistory, to: PenHolder, t: number): Change {
  if (penHolder(h) === to) return { ok: true, history: h };
  return push(h, { kind: "pen", t: at(h, t), to });
}

export const takePen = (h: BoardHistory, t: number): Change => movePen(h, "child", t);

export const givePen = (h: BoardHistory, t: number): Change => movePen(h, "maya", t);

export const mayaWritingEnds = (h: BoardHistory): number => replayOf(h).maya.durationMs;

export const mayaFinished = (h: BoardHistory, t: number): Change => movePen(h, "child", Math.max(t, mayaWritingEnds(h)));

const withMaya: Refused = { ok: false, code: "pen_with_maya", reason: "Maya has the pen. Take the pen to write." };

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

export function drawStroke(h: BoardHistory, stroke: InkStroke): Change {
  if (penHolder(h) !== "child") return withMaya;
  const invalid: Refused = { ok: false, code: "invalid_stroke", reason: "That is not a stroke the board can keep." };
  if (!(stroke.w > 0 && stroke.w <= 100) || !(stroke.boardWidth > 0 && stroke.boardWidth <= 100_000)) return invalid;
  const pts = stroke.pts.filter(([x, y, t]) => finite(x) && finite(y) && finite(t) && Math.abs(x) <= 100 && Math.abs(y) <= 100);
  if (pts.length === 0 || pts.length > MAX_POINTS) return invalid;
  const taken = h.events.findLast((e) => e.kind === "pen");
  if (taken?.kind === "pen" && Math.round(pts[0][2]) < taken.t) return withMaya;
  const pages = stroke.page === 1 ? createScene() : boardScene(h);
  if (!Number.isInteger(stroke.page) || stroke.page < 1) return invalid;
  try {
    addChildInk(pages, { page: stroke.page, stroke: { erase: stroke.erase, w: stroke.w, pts: [] }, boardWidth: stroke.boardWidth });
  } catch {
    return invalid;
  }
  let last = historyLength(h);
  const timed: TimedPoint[] = pts.map(([x, y, t]) => {
    last = Math.max(last, Math.round(t));
    return [round4(x), round4(y), last];
  });
  return push(h, { kind: "stroke", erase: stroke.erase, w: round2(stroke.w), boardWidth: round2(stroke.boardWidth), page: stroke.page, pts: timed });
}

export function childStrokes(h: BoardHistory): InkStroke[] {
  return childAt(h.events, Infinity);
}

export function undo(h: BoardHistory, t: number): Change {
  if (penHolder(h) !== "child") return withMaya;
  if (childStrokes(h).length === 0) return { ok: false, code: "nothing_to_undo", reason: "There is nothing of yours to take back." };
  return push(h, { kind: "undo", t: at(h, t) });
}

export function clear(h: BoardHistory, t: number): Change {
  if (penHolder(h) !== "child") return withMaya;
  if (childStrokes(h).length === 0) return { ok: false, code: "nothing_to_undo", reason: "There is nothing of yours to clear." };
  return push(h, { kind: "clear", t: at(h, t) });
}

export interface KeptStroke {
  stroke: InkStroke;
  penHeld: true;
  startedAt: number;
}

export const keptStroke = (stroke: InkStroke): KeptStroke => ({ stroke, penHeld: true, startedAt: stroke.pts[0]?.[2] ?? 0 });

export function restoreKept(h: BoardHistory, kept: readonly KeptStroke[], t: number): { history: BoardHistory; refused: KeptStroke[] } {
  let history = h;
  let originalScene: Scene | undefined;
  const refused: KeptStroke[] = [];
  for (const k of kept) {
    const s = k.stroke;
    const valid =
      k.penHeld === true &&
      s.w > 0 && s.w <= 100 && s.boardWidth > 0 && s.boardWidth <= 100_000 &&
      s.pts.length > 0 && s.pts.length <= MAX_POINTS &&
      s.pts.every(([x, y, pt], i) => finite(x) && finite(y) && Math.abs(x) <= 100 && Math.abs(y) <= 100 && Number.isInteger(pt) && pt >= 0 && (i === 0 || pt >= s.pts[i - 1][2]));
    if (!valid || !Number.isInteger(s.page) || s.page < 1) {
      refused.push(k);
      continue;
    }
    try {
      const pages = s.page === 1 ? createScene() : (originalScene ??= boardScene(h));
      addChildInk(pages, { page: s.page, stroke: { erase: s.erase, w: s.w, pts: [] }, boardWidth: s.boardWidth });
    } catch {
      refused.push(k);
      continue;
    }
    const added = push(history, { kind: "recovered", t: at(history, t), erase: s.erase, w: s.w, boardWidth: s.boardWidth, page: s.page, pts: s.pts.map(([x, y, pt]): TimedPoint => [x, y, pt]) });
    if (added.ok) history = added.history;
    else refused.push(k);
  }
  return { history, refused };
}

const startOf = (e: HistoryEvent) => (e.kind === "stroke" ? e.pts[0][2] : e.t);

function childAt(events: readonly HistoryEvent[], t: number): InkStroke[] {
  let ink: InkStroke[] = [];
  for (const e of events) {
    if (startOf(e) > t) break;
    if (e.kind === "undo") ink = ink.slice(0, -1);
    else if (e.kind === "clear") ink = [];
    else if (e.kind === "stroke") {
      const drawn = e.pts.findIndex((p) => p[2] > t);
      const { kind, ...stroke } = e;
      void kind;
      ink.push(drawn === -1 ? stroke : { ...stroke, pts: stroke.pts.slice(0, drawn) });
    } else if (e.kind === "recovered") {
      const { kind, t: at, ...stroke } = e;
      void kind;
      void at;
      ink.push(stroke);
    }
  }
  return ink;
}

export interface ReplayFrame {
  maya: FrameStroke[];
  child: InkStroke[];
  pen: PenHolder;
  page: number;
}

function mayaTimeline(events: readonly HistoryEvent[]): Timeline {
  const strokes: { path: BoardPath; startMs: number; endMs: number; erasedMs: number | null }[] = [];
  const pages: { fromMs: number; page: number }[] = [{ fromMs: 0, page: 1 }];
  let scene = createScene();
  let end = 0;
  const marks: { fromMs: number; page: number }[] = [];
  for (const e of events) {
    if (e.kind === "stroke" || e.kind === "recovered") {
      try {
        scene = addChildInk(scene, { page: e.page, stroke: { erase: e.erase, w: e.w, pts: e.pts.map(([x, y]) => [x, y]) }, boardWidth: e.boardWidth }).scene;
      } catch {
      }
      marks.push({ fromMs: startOf(e), page: e.page });
      continue;
    }
    if (e.kind !== "maya") continue;
    const r = applyBatch(scene, { transactionId: e.batchId, commands: e.commands });
    if (!r.ok) continue;
    scene = r.scene;
    const offset = Math.max(e.t, end);
    const erased = new Set(r.erased);
    for (const s of strokes) if (erased.has(s.path.id) && s.erasedMs === null) s.erasedMs = offset;
    for (const p of [...r.drawn].sort((a, b) => a.startMs - b.startMs)) {
      const { startMs, ...path } = p;
      strokes.push({ path, startMs: offset + startMs, endMs: offset + startMs + p.durationMs, erasedMs: null });
      marks.push({ fromMs: offset + startMs, page: p.page });
      end = Math.max(end, offset + startMs + p.durationMs);
    }
    end = Math.max(end, offset);
    marks.push({ fromMs: end, page: boardView(scene).page });
  }
  for (const m of marks.sort((a, b) => a.fromMs - b.fromMs)) if (m.page !== pages.at(-1)!.page) pages.push(m);
  return { strokes, pages, durationMs: end };
}

export interface Replay {
  readonly events: readonly HistoryEvent[];
  readonly maya: Timeline;
  readonly durationMs: number;
}

export function replayOf(h: BoardHistory): Replay {
  const maya = mayaTimeline(h.events);
  return { events: h.events, maya, durationMs: Math.max(maya.durationMs, historyLength(h)) };
}

export function replayFrame(r: Replay, t: number): ReplayFrame {
  const page = (r.maya.pages.findLast((p) => p.fromMs <= t) ?? r.maya.pages[0]).page;
  const pen = r.events.filter((e) => e.kind === "pen" && e.t <= t).at(-1);
  return {
    maya: frameAt(r.maya, t).filter((s) => s.path.page === page),
    child: childAt(r.events, t).filter((s) => s.page === page),
    pen: pen?.kind === "pen" ? pen.to : "maya",
    page,
  };
}

export function historyFromRecording(rec: StrokeRecording): BoardHistory {
  const events: HistoryEvent[] = [{ kind: "pen", t: 0, to: "child" }];
  for (const e of rec.events) {
    if (e.kind === "stroke") events.push({ kind: "stroke", erase: e.erase, w: e.w, boardWidth: rec.width, page: 1, pts: e.pts });
    else events.push({ kind: e.kind, t: e.t });
  }
  return { v: 1, revision: events.length, events };
}

export function mayaSteps(h: BoardHistory): PlayStep[] {
  let scene = createScene();
  const steps: PlayStep[] = [];
  for (const e of h.events) {
    if (e.kind === "maya") {
      const r = applyBatch(scene, { transactionId: e.batchId, commands: e.commands });
      if (!r.ok) continue;
      scene = r.scene;
      steps.push({ drawn: r.drawn, erased: r.erased, view: boardView(r.scene) });
    } else if (e.kind === "stroke" || e.kind === "recovered") {
      try {
        scene = addChildInk(scene, { page: e.page, stroke: { erase: e.erase, w: e.w, pts: e.pts.map(([x, y]) => [x, y]) }, boardWidth: e.boardWidth }).scene;
      } catch {
      }
    }
  }
  return steps;
}

export function chatBoardView(h: BoardHistory, pad = 0.06): string {
  const [x, y, w, height] = fitView(mayaSteps(h).flatMap((s) => s.drawn), pad).split(" ").map(Number);
  let [left, top, right, bottom] = [x, y, x + w, y + height];
  for (const s of childStrokes(h)) {
    if (s.erase) continue;
    const room = (s.w / s.boardWidth + pad) * SVG_UNITS;
    for (const [px, py] of s.pts) {
      left = Math.min(left, px * SVG_UNITS - room);
      top = Math.min(top, py * SVG_UNITS - room);
      right = Math.max(right, px * SVG_UNITS + room);
      bottom = Math.max(bottom, py * SVG_UNITS + room);
    }
  }
  return [left, top, right - left, bottom - top].map((n) => Math.round(n * 10) / 10).join(" ");
}

function timed(e: HistoryEvent, at: (t: number) => number): HistoryEvent {
  if (e.kind === "stroke") return { ...e, pts: e.pts.map(([x, y, t]): TimedPoint => [x, y, at(t)]) };
  if (e.kind === "recovered") return { ...e, t: at(e.t), pts: e.pts.map(([x, y, t]): TimedPoint => [x, y, at(t)]) };
  return { ...e, t: at(e.t) };
}

const childSide = (e: HistoryEvent) => e.kind !== "maya" && e.kind !== "skipped";

export function withChildInk(call: BoardHistory, desk: BoardHistory | null, options: { endMs?: number } = {}): BoardHistory {
  if (!desk || !desk.events.some(childSide)) return call;
  const recorded = new Map(call.events.flatMap((e) => (e.kind === "maya" ? [[e.batchId, e] as const] : [])));
  const order = call.events.flatMap((e) => (e.kind === "maya" ? [e.batchId] : []));
  const taken = new Set<HistoryEvent>();
  for (const e of desk.events) if ((e.kind === "maya" || e.kind === "skipped") && e.batchId === order[taken.size]) taken.add(e);
  const delivered = (e: HistoryEvent): e is Extract<HistoryEvent, { kind: "maya" | "skipped" }> => taken.has(e);
  const anchor = desk.events.find(delivered);
  const by = anchor ? recorded.get(anchor.batchId)!.t - anchor.t : 0;
  const end = Math.max(options.endMs ?? Infinity, historyLength(call));
  const inCall = (t: number) => Math.min(end, Math.max(0, Math.round(t + by)));
  const lastDelivered = desk.events.findLastIndex(delivered);
  const seen = new Set(desk.events.filter(delivered).map((e) => e.batchId));
  type Item = { e: HistoryEvent; maya: boolean };
  const asDelivered = (e: Extract<HistoryEvent, { kind: "maya" | "skipped" }>): Item => {
    const r = recorded.get(e.batchId)!;
    const t = Math.min(end, Math.max(r.t, inCall(e.t)));
    return { e: { ...r, t }, maya: true };
  };
  const ordered: Item[] = [];
  desk.events.slice(0, lastDelivered + 1).forEach((e) => {
    if (delivered(e)) ordered.push(asDelivered(e));
    else if (childSide(e)) ordered.push({ e: timed(e, inCall), maya: false });
  });
  const rest = [
    ...desk.events.slice(lastDelivered + 1).filter(childSide).map((e, i) => ({ e: timed(e, inCall), maya: false, side: 1, i })),
    ...call.events.filter((e) => e.kind === "maya" && !seen.has(e.batchId)).map((e, i) => ({ e, maya: true, side: 0, i })),
  ].sort((a, b) => startOf(a.e) - startOf(b.e) || b.side - a.side || a.i - b.i);
  ordered.push(...rest);
  let mayaAt = 0;
  for (const item of ordered) {
    if (!item.maya) continue;
    const t = Math.max(mayaAt, (item.e as { t: number }).t);
    if (t !== (item.e as { t: number }).t) item.e = { ...item.e, t } as HistoryEvent;
    mayaAt = t;
  }
  const nextMaya: number[] = [];
  let next = Infinity;
  for (let i = ordered.length - 1; i >= 0; i--) {
    nextMaya[i] = next;
    if (ordered[i].maya) next = (ordered[i].e as { t: number }).t;
  }
  const events: HistoryEvent[] = [];
  let last = 0;
  ordered.forEach(({ e, maya }, i) => {
    const kept = maya ? e : timed(e, (t) => Math.min(Math.max(last, nextMaya[i]), Math.max(last, t)));
    events.push(kept);
    last = kept.kind === "stroke" ? kept.pts[kept.pts.length - 1][2] : kept.t;
  });
  const childCount = desk.events.filter(childSide).length;
  return readHistory(JSON.parse(encodeHistory({ v: 1, revision: call.revision + childCount, events }))) ?? call;
}

export function refusedBatches(h: BoardHistory): string[] {
  let scene = createScene();
  const refused: string[] = [];
  for (const e of h.events) {
    if (e.kind === "skipped") refused.push(e.batchId);
    else if (e.kind === "maya") {
      const r = applyBatch(scene, { transactionId: e.batchId, commands: e.commands });
      if (r.ok) scene = r.scene;
      else refused.push(e.batchId);
    } else if (e.kind === "stroke" || e.kind === "recovered") {
      try {
        scene = addChildInk(scene, { page: e.page, stroke: { erase: e.erase, w: e.w, pts: e.pts.map(([x, y]) => [x, y]) }, boardWidth: e.boardWidth }).scene;
      } catch {
      }
    }
  }
  return refused;
}


export type InkEvent = Exclude<HistoryEvent, { kind: "maya" | "skipped" }> | { kind: "delivered"; t: number; batchId: string };

export function inkLog(h: BoardHistory): InkEvent[] {
  return h.events.map((e): InkEvent => (e.kind === "maya" || e.kind === "skipped" ? { kind: "delivered", t: e.t, batchId: e.batchId } : e));
}

export function readInkEvent(raw: unknown): InkEvent | null {
  if (isRecord(raw) && raw.kind === "delivered") return isTime(raw.t) && typeof raw.batchId === "string" && raw.batchId.length <= 200 ? { kind: "delivered", t: raw.t, batchId: raw.batchId } : null;
  const e = readEvent(raw);
  return e && e.kind !== "maya" && e.kind !== "skipped" ? e : null;
}

function logEvents(log: readonly InkEvent[], batches: ReadonlyMap<string, Batch>): HistoryEvent[] {
  let scene = createScene();
  const events: HistoryEvent[] = [];
  let last = 0;
  for (const raw of log) {
    const by = last - (raw.kind === "delivered" ? raw.t : startOf(raw));
    const e: InkEvent = by <= 0 ? raw : raw.kind === "delivered" ? { ...raw, t: last } : (timed(raw, (t) => t + by) as InkEvent);
    last = e.kind === "stroke" ? e.pts[e.pts.length - 1][2] : e.t;
    if (e.kind !== "delivered") {
      events.push(e);
      if (e.kind === "stroke" || e.kind === "recovered") {
        try {
          scene = addChildInk(scene, { page: e.page, stroke: { erase: e.erase, w: e.w, pts: e.pts.map(([x, y]) => [x, y]) }, boardWidth: e.boardWidth }).scene;
        } catch {
        }
      }
      continue;
    }
    const batch = batches.get(e.batchId);
    const r = batch ? applyBatch(scene, batch) : null;
    if (r?.ok && batch) {
      scene = r.scene;
      events.push({ kind: "maya", t: e.t, batchId: e.batchId, commands: [...batch.commands] });
    } else events.push({ kind: "skipped", t: e.t, batchId: e.batchId });
  }
  return events;
}

export function historyFromLog(log: readonly InkEvent[], batches: readonly Batch[]): BoardHistory | null {
  const events = logEvents(log, new Map(batches.map((b) => [b.transactionId, b])));
  return decodeHistory(encodeHistory({ v: 1, revision: events.length, events }));
}

const strokeIdentity = (s: InkStroke): string => JSON.stringify([s.page, s.erase, s.w, s.boardWidth, s.pts.map(([x, y]) => [x, y])]);
const inkIdentity = (e: InkEvent): string => {
  if (e.kind === "stroke" || e.kind === "recovered") return `ink:${strokeIdentity(e)}`;
  if (e.kind === "delivered") return `delivered:${e.batchId}`;
  return e.kind === "pen" ? `pen:${e.to}` : e.kind;
};
const sharedInk = (a: readonly (InkEvent | null)[], b: readonly InkEvent[]): number => {
  let n = 0;
  while (n < a.length && n < b.length && (a[n] === null || a[n] === b[n] || inkIdentity(a[n] as InkEvent) === inkIdentity(b[n]))) n++;
  return n;
};
function notHeld<T>(items: readonly T[], held: readonly string[], identity: (item: T) => string): T[] {
  const counts = new Map<string, number>();
  for (const id of held) counts.set(id, (counts.get(id) ?? 0) + 1);
  return items.filter((item) => {
    const id = identity(item);
    const left = counts.get(id) ?? 0;
    if (left === 0) return true;
    counts.set(id, left - 1);
    return false;
  });
}

export function growInkLog<T extends InkEvent | null>(log: T[], board: InkEvent[]): (T | InkEvent)[] {
  const shared = sharedInk(log, board);
  if (shared === log.length) return board;
  if (shared === board.length) return log;
  const after = log.slice(shared).flatMap((e) => (e ? [inkIdentity(e)] : []));
  return [...log, ...notHeld(board.slice(shared), after, inkIdentity)];
}

export function startingChatBoard(call: BoardHistory | null, draft: BoardHistory | null): BoardHistory | null {
  if (!call || !draft) return call ?? draft;
  const held = inkLog(call);
  const device = inkLog(draft);
  const shared = sharedInk(held, device);
  if (shared === held.length) return draft;
  if (shared === device.length) return call;
  const own = notHeld(childStrokes(draft), childStrokes(call).map(strokeIdentity), strokeIdentity);
  return restoreKept(call, own.map(keptStroke), historyLength(call) + 1).history;
}

export const holdsInk = (h: BoardHistory, other: BoardHistory): boolean => {
  const theirs = inkLog(other);
  return sharedInk(theirs, inkLog(h)) === theirs.length;
};

export function withInkLog(call: BoardHistory, log: readonly InkEvent[], options: { endMs?: number } = {}): BoardHistory {
  const events = log.map((e): HistoryEvent => (e.kind === "delivered" ? { kind: "skipped", t: e.t, batchId: e.batchId } : e));
  return withChildInk(call, { v: 1, revision: events.length, events }, options);
}

export const chatViewKey = (h: BoardHistory): string =>
  h.events.flatMap((e) => (e.kind === "maya" || e.kind === "skipped" ? [e.batchId] : e.kind === "recovered" ? [`ink@${e.t}`] : [])).join("\n");

export const encodeHistory = (h: BoardHistory): string => JSON.stringify({ v: h.v, revision: h.revision, events: h.events });

const isRecord = (raw: unknown): raw is Record<string, unknown> => typeof raw === "object" && raw !== null && !Array.isArray(raw);
const isTime = (t: unknown): t is number => Number.isInteger(t) && (t as number) >= 0;

function readEvent(raw: unknown): HistoryEvent | null {
  if (!isRecord(raw)) return null;
  switch (raw.kind) {
    case "undo":
    case "clear":
      return isTime(raw.t) ? { kind: raw.kind, t: raw.t } : null;
    case "pen":
      return isTime(raw.t) && (raw.to === "maya" || raw.to === "child") ? { kind: "pen", t: raw.t, to: raw.to } : null;
    case "skipped":
      return isTime(raw.t) && typeof raw.batchId === "string" ? { kind: "skipped", t: raw.t, batchId: raw.batchId } : null;
    case "maya":
      return isTime(raw.t) && typeof raw.batchId === "string" && Array.isArray(raw.commands) ? { kind: "maya", t: raw.t, batchId: raw.batchId, commands: raw.commands } : null;
    case "recovered":
    case "stroke": {
      const { erase, w, boardWidth, page, pts } = raw;
      if (typeof erase !== "boolean" || !finite(w) || !(w > 0 && w <= 100) || !finite(boardWidth) || !(boardWidth > 0 && boardWidth <= 100_000)) return null;
      if (!Number.isInteger(page) || (page as number) < 1 || !Array.isArray(pts) || pts.length === 0 || pts.length > MAX_POINTS) return null;
      const out: TimedPoint[] = [];
      for (const p of pts) {
        if (!Array.isArray(p) || p.length !== 3 || !finite(p[0]) || !finite(p[1]) || Math.abs(p[0]) > 100 || Math.abs(p[1]) > 100 || !isTime(p[2])) return null;
        out.push([p[0], p[1], p[2]]);
      }
      const stroke = { erase, w, boardWidth, page: page as number, pts: out };
      if (raw.kind === "stroke") return { kind: "stroke", ...stroke };
      return isTime(raw.t) ? { kind: "recovered", t: raw.t, ...stroke } : null;
    }
    default:
      return null;
  }
}

export function decodeHistory(raw: string | null): BoardHistory | null {
  if (!raw) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  const read = readHistory(data);
  return read && replayScene(read.events) ? read : null;
}

function readHistory(data: unknown): BoardHistory | null {
  if (!isRecord(data) || data.v !== 1 || !Number.isInteger(data.revision) || (data.revision as number) < 0 || !Array.isArray(data.events) || data.events.length > MAX_LOG) return null;
  const events: HistoryEvent[] = [];
  let last = 0;
  for (const raw of data.events) {
    const e = readEvent(raw);
    if (!e || startOf(e) < last) return null;
    last = e.kind === "stroke" ? e.pts[e.pts.length - 1][2] : e.t;
    if ((e.kind === "stroke" || e.kind === "recovered") && e.pts.some(([, , t], i) => i > 0 && t < e.pts[i - 1][2])) return null;
    events.push(e);
  }
  return { v: 1, revision: data.revision as number, events };
}

export function newestHistory(copies: readonly (string | null)[]): BoardHistory | null {
  let best: BoardHistory | null = null;
  for (const c of copies) {
    const h = decodeHistory(c);
    if (h && (!best || h.revision > best.revision)) best = h;
  }
  return best;
}

export interface DraftStore {
  read(key: string): string | null;
  write(key: string, value: string): boolean;
  remove(key: string): void;
  keys(): string[];
}

export const BOARD_DRAFT_ROOT = "unica-board:";
export const boardDraftKey = (book: string, page: number, question: number | null) => `${BOARD_DRAFT_ROOT}${book}:${page}:${question ?? "none"}`;
export const chatBoardKey = (chatId: string) => `${BOARD_DRAFT_ROOT}chat:${chatId}`;
export const OPEN_ROOT = "unica-board-open:";
export const MAX_DRAFTS = 30;
export const HARD_MAX_DRAFTS = 60;
export const RECENT_MS = 24 * 60 * 60_000;
export const OPEN_MS = 5 * 60_000;

const STAMP = "@";

const stampOf = (raw: string | null) => Number(raw?.split(STAMP, 1)[0]) || 0;

function decodeDraft(raw: string | null): BoardHistory | null {
  if (!raw) return null;
  const cut = raw.indexOf(STAMP);
  return cut < 0 ? null : decodeHistory(raw.slice(cut + 1));
}

export const loadDraft = (store: DraftStore, key: string): BoardHistory | null => decodeDraft(store.read(key));

export function markOpen(store: DraftStore, key: string, now: number): void {
  store.write(`${OPEN_ROOT}${key}`, String(Math.round(now)));
}

export const markClosed = (store: DraftStore, key: string): void => store.remove(`${OPEN_ROOT}${key}`);

function evict(store: DraftStore, key: string, now: number): void {
  const keys = store.keys();
  const open = (k: string) => now - (Number(store.read(`${OPEN_ROOT}${k}`)) || 0) < OPEN_MS;
  const drafts = keys
    .filter((k) => k.startsWith(BOARD_DRAFT_ROOT) && k !== key)
    .map((k) => ({ k, stamp: stampOf(store.read(k)), open: open(k) }))
    .filter((d) => !d.open)
    .sort((a, b) => a.stamp - b.stamp);
  let total = keys.filter((k) => k.startsWith(BOARD_DRAFT_ROOT) && k !== key).length + 1;
  const drop = (k: string) => {
    store.remove(k);
    store.remove(`${OPEN_ROOT}${k}`);
    total--;
  };
  for (const d of drafts.filter((d) => now - d.stamp >= RECENT_MS)) if (total > MAX_DRAFTS) drop(d.k);
  for (const d of drafts) if (total > HARD_MAX_DRAFTS && store.read(d.k) !== null) drop(d.k);
  for (const k of keys) if (k.startsWith(OPEN_ROOT) && !open(k.slice(OPEN_ROOT.length)) && store.read(k.slice(OPEN_ROOT.length)) === null) store.remove(k);
}

export type SaveResult = { status: "saved"; history: BoardHistory } | { status: "reload"; history: BoardHistory | null } | { status: "failed" };

interface VerifiedDraft {
  key: string;
  raw: string;
  end: number;
  count: number;
}

const verifiedDrafts = new WeakMap<DraftStore, WeakMap<BoardHistory, VerifiedDraft>>();

function verifyStrokeAppend(previous: VerifiedDraft, raw: string): VerifiedDraft | null {
  if (previous.count === 0 || previous.count >= MAX_LOG) return null;
  const events = previous.raw.slice(previous.raw.indexOf("[", previous.raw.indexOf(STAMP)) + 1, -2);
  const start = raw.indexOf("[") + 1;
  const comma = start + events.length;
  if (!raw.startsWith(',{"kind":"stroke",', comma) || raw.slice(start, comma) !== events) return null;
  const tail = raw.slice(raw.indexOf(STAMP) + 1, start) + raw.slice(comma + 1);
  const single = decodeHistory(tail);
  const stroke = single?.events[0];
  if (!single || single.events.length !== 1 || stroke?.kind !== "stroke" || stroke.page !== 1 || startOf(stroke) < previous.end || encodeHistory(single) !== tail) return null;
  return { key: previous.key, raw, end: historyLength(single), count: previous.count + 1 };
}

export function saveDraft(store: DraftStore, key: string, h: BoardHistory, base: BoardHistory | null, now: number): SaveResult {
  const raw = store.read(key);
  const last = base && verifiedDrafts.get(store)?.get(base);
  verifiedDrafts.delete(store);
  let previous: VerifiedDraft | null = null;
  if (base && last && last.key === key && last.raw === raw) {
    if (encodeHistory(base) !== raw.slice(raw.indexOf(STAMP) + 1)) return { status: "reload", history: decodeDraft(raw) };
    previous = last;
  } else {
    const held = decodeDraft(raw);
    if (held && raw) {
      if (!base) return { status: "reload", history: held };
      const encoded = encodeHistory(held);
      if (encoded !== encodeHistory(base)) return { status: "reload", history: held };
      if (encoded === raw.slice(raw.indexOf(STAMP) + 1)) previous = { key, raw, count: held.events.length, end: historyLength(held) };
    }
  }
  const count = h.events.length;
  if (count === 0) {
    store.remove(key);
    return { status: "saved", history: h };
  }
  evict(store, key, now);
  const value = `${Math.round(now)}${STAMP}${encodeHistory(h)}`;
  if (!store.write(key, value)) return { status: "failed" };
  if (store.read(key) !== value) return { status: "reload", history: loadDraft(store, key) };
  if (previous && count === previous.count + 1) {
    const next = verifyStrokeAppend(previous, value);
    if (next) verifiedDrafts.set(store, new WeakMap([[h, next]]));
  }
  return { status: "saved", history: h };
}
