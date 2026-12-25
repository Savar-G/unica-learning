import {
  childStrokes,
  clear,
  drawStroke,
  givePen,
  historyLength,
  holdsInk,
  mayaFinished,
  mayaWritingEnds,
  penHasMoved,
  keptStroke,
  mayaSkipped,
  mayaWrites,
  penHolder,
  restoreKept,
  takePen,
  undo,
  type BoardHistory,
  type Change,
  type InkStroke,
  type KeptStroke,
} from "@/lib/board-history";
import type { Batch } from "@/lib/board";
import type { BoardTab, TabRole } from "@/lib/board-tab";
import { addPoint, capturedPoints, startCapture, type Capture } from "@/lib/child-ink-svg";
import type { TimedPoint } from "@/lib/strokes";

export type SessionNote =
  | "pen_with_maya"
  | "elsewhere"
  | "moved"
  | "other_tab"
  | "lost_line"
  | "full"
  | "not_added";

export type EndReason =
  | "handover"
  | "forced"
  | "lost"
  | "pagehide"
  | "close";

export type SessionTab = Pick<BoardTab, "owns" | "save" | "stored">;

export interface SessionView {
  history: BoardHistory;
  role: TabRole | "opening";
  live: { erase: boolean; capture: Capture; pointer: number } | null;
  kept: readonly InkStroke[];
}

export interface SessionOptions {
  initial: BoardHistory;
  restored: boolean;
  clock(): number;
  wall(): number;
  still?: boolean;
  pen?: { w: number; eraserW: number; minGapPx: number };
  noStore?: boolean;
  appendOnly?: boolean;
}

export interface BoardSession {
  view(): SessionView;
  subscribe(fn: () => void): () => void;
  onNote(fn: (note: SessionNote) => void): () => void;
  now(): number;
  attach(tab: SessionTab, role: TabRole, stored: BoardHistory | null): void;
  holds(): boolean;
  penDown(point: readonly [number, number], erase: boolean, boardWidth: number, pointer?: number): boolean;
  penMove(points: readonly (readonly [number, number])[], pointer?: number): void;
  penUp(pointer?: number): void;
  penCancel(pointer?: number): void;
  take(): void;
  giveBack(): void;
  undo(): void;
  clear(): void;
  mayaDone(): void;
  mayaReply(batches: readonly Batch[]): number;
  handBack(): void;
  endHolding(reason: EndReason): void;
  tabChanged(role: TabRole, stored: BoardHistory | null): void;
}

const PEN = { w: 5, eraserW: 28, minGapPx: 0.6 };

type Live = { erase: boolean; capture: Capture; boardWidth: number; pointer: number };
const key = (s: InkStroke) => JSON.stringify(s);

export function createBoardSession(o: SessionOptions): BoardSession {
  const pen = o.pen ?? PEN;
  let history = o.initial;
  let role: SessionView["role"] = o.noStore ? "holder" : "opening";
  let tab: SessionTab | null = null;
  let live: Live | null = null;
  let kept: readonly KeptStroke[] = [];
  let viewedKept = kept;
  let saved = history;
  let clock: { origin: number; base: number } | null = null;
  let view: SessionView = { history, role, live: null, kept: [] };
  const listeners = new Set<() => void>();
  const notes = new Set<(note: SessionNote) => void>();

  if (!o.restored) clock = { origin: o.clock(), base: o.still ? mayaWritingEnds(history) : 1 };

  const emit = () => {
    const keptInk = kept === viewedKept ? view.kept : kept.map((k) => k.stroke);
    viewedKept = kept;
    view = { history, role, live: live && { erase: live.erase, capture: live.capture, pointer: live.pointer }, kept: keptInk };
    for (const fn of listeners) fn();
  };
  const say = (note: SessionNote) => notes.forEach((fn) => fn(note));

  const now = () => {
    const t = o.clock();
    clock ??= { origin: t, base: historyLength(saved) + 1 };
    return clock.base + (t - clock.origin);
  };

  const adopt = (h: BoardHistory) => {
    history = h;
    saved = h;
    clock = null;
  };

  const takes = (stored: BoardHistory) => !o.appendOnly || holdsInk(stored, history);

  const persist = () => {
    if (role !== "holder" || !tab || history === saved) return;
    const result = tab.save(history, o.wall());
    if (result.status === "saved") saved = result.history;
    else if (result.status === "reader") end("lost");
    else if (result.status === "reload") {
      if (result.history && takes(result.history)) adopt(result.history);
      say("other_tab");
    }
  };

  const apply = (change: Change) => {
    if (change.ok) history = change.history;
    else if (change.code === "pen_with_maya") say("pen_with_maya");
    else if (change.code === "full") say("full");
    else if (change.code === "invalid_stroke") say("lost_line");
    persist();
    emit();
  };

  const strokeOf = (l: Live): InkStroke => ({
    erase: l.erase,
    w: l.erase ? pen.eraserW : pen.w,
    boardWidth: l.boardWidth,
    page: 1,
    pts: capturedPoints(l.capture).map(([x, y, t]): TimedPoint => [x, y, t]),
  });

  const keep = (strokes: readonly InkStroke[]) => {
    const have = new Set(kept.map((k) => key(k.stroke)));
    kept = [...kept, ...strokes.filter((s) => !have.has(key(s))).map(keptStroke)];
  };

  const unsaved = (): InkStroke[] => {
    const stored = tab?.stored() ?? null;
    const known = new Set((stored ? childStrokes(stored) : []).map(key));
    return childStrokes(history).filter((s) => !known.has(key(s)));
  };

  function end(reason: EndReason) {
    if (role !== "holder") return;
    const l = live;
    live = null;
    const owned = reason !== "forced" && reason !== "lost" && (tab ? tab.owns() : true);
    let homeless: InkStroke | null = null;
    if (l) {
      const s = strokeOf(l);
      const added = drawStroke(history, s);
      if (added.ok) history = added.history;
      else homeless = s;
    }
    if (owned) {
      if (homeless) say("lost_line");
      if (tab && history !== saved) {
        const result = tab.save(history, o.wall());
        if (result.status === "saved") saved = result.history;
      }
      role = "reader";
      emit();
      return;
    }
    role = "reader";
    const lines = [...unsaved(), ...(homeless ? [homeless] : [])];
    if (lines.length > 0) {
      keep(lines);
      say("moved");
    } else say("elsewhere");
    emit();
  }

  function holds() {
    if (role !== "holder") return false;
    if (!tab || tab.owns()) return true;
    end("lost");
    return false;
  }

  let written = false;
  const passPen = () => {
    if (!written || role !== "holder" || penHasMoved(history)) return;
    const passed = mayaFinished(history, now());
    if (passed.ok) {
      history = passed.history;
      persist();
    }
  };

  function penUp(pointer = 0) {
    const l = live;
    if (!l || l.pointer !== pointer) return;
    live = null;
    if (!holds()) {
      keep([strokeOf(l)]);
      say("moved");
      emit();
      return;
    }
    apply(drawStroke(history, strokeOf(l)));
  }

  return {
    view: () => view,
    subscribe(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    onNote(fn) {
      notes.add(fn);
      return () => void notes.delete(fn);
    },
    now,
    attach(t, r, stored) {
      tab = t;
      role = r;
      if (stored && stored !== saved) {
        if (takes(stored)) adopt(stored);
        else if (role === "holder") t.save(history, o.wall());
      }
      passPen();
      emit();
    },
    holds,
    penDown(point, erase, boardWidth, pointer = 0) {
      if (live || role === "opening") return false;
      const wasHolder = role === "holder";
      if (!holds()) {
        if (!wasHolder) say("elsewhere");
        return false;
      }
      if (penHolder(history) !== "child") {
        say("pen_with_maya");
        return false;
      }
      live = { erase, capture: startCapture([point[0], point[1], now()]), boardWidth, pointer };
      emit();
      return true;
    },
    penMove(points, pointer = 0) {
      if (!live || live.pointer !== pointer) return;
      const gap = pen.minGapPx / live.boardWidth;
      for (const [x, y] of points) {
        const added = addPoint(live.capture, [x, y, now()], gap);
        live.capture = added.capture;
        if (added.full) {
          const done: Live = live;
          const last = done.capture.tail[done.capture.tail.length - 1];
          live = { ...done, capture: startCapture(last) };
          apply(drawStroke(history, strokeOf(done)));
          if (!live) return;
        }
      }
      emit();
    },
    penUp,
    penCancel(pointer = 0) {
      if (!live || live.pointer !== pointer) return;
      live = null;
      emit();
    },
    take() {
      if (holds()) apply(takePen(history, now()));
    },
    giveBack() {
      if (!holds()) return;
      if (live) penUp(live.pointer);
      if (role === "holder") apply(givePen(history, now()));
    },
    undo() {
      if (holds()) apply(undo(history, now()));
    },
    clear() {
      if (holds()) apply(clear(history, now()));
    },
    mayaDone() {
      written = true;
      passPen();
      emit();
    },
    mayaReply(batches) {
      if (!holds()) return 0;
      const on = new Set(history.events.flatMap((e) => (e.kind === "maya" || e.kind === "skipped" ? [e.batchId] : [])));
      const missing = batches.filter((b) => !on.has(b.transactionId));
      if (missing.length === 0) return 0;
      if (live) penUp(live.pointer);
      if (role !== "holder") return 0;
      const toMaya = (h: BoardHistory) => {
        const given = penHolder(h) === "child" ? givePen(h, now()) : null;
        return given?.ok ? given.history : h;
      };
      let count = 0;
      const skipped = new Set<string>();
      let trial = toMaya(history);
      const skippedBefore = new Set(history.events.flatMap((e) => (e.kind === "skipped" ? [e.batchId] : [])));
      for (const b of missing) {
        if (b.after?.some((id) => skipped.has(id) || skippedBefore.has(id))) { skipped.add(b.transactionId); continue; }
        const r = mayaWrites(trial, b, now());
        if (r.ok) {
          trial = r.history;
          count++;
        } else if (r.code === "full") {
          say("full");
          break;
        } else skipped.add(b.transactionId);
      }
      let after = count > 0 ? toMaya(history) : history;
      for (const b of missing) {
        const r = skipped.has(b.transactionId) ? mayaSkipped(after, b.transactionId, now()) : count > 0 ? mayaWrites(after, b, now()) : null;
        if (r?.ok) after = r.history;
      }
      history = after;
      persist();
      emit();
      return count;
    },
    handBack() {
      if (holds() && penHolder(history) === "maya") apply(takePen(history, now()));
    },
    endHolding: end,
    tabChanged(r, stored) {
      if (r === "reader") {
        if (role === "holder") end("forced");
        role = "reader";
        if (kept.length === 0 && stored && takes(stored)) adopt(stored);
        emit();
        return;
      }
      role = "holder";
      if (stored && takes(stored)) adopt(stored);
      const on = new Set(childStrokes(history).map(key));
      const back = restoreKept(history, kept.filter((k) => !on.has(key(k.stroke))), now());
      history = back.history;
      kept = back.refused;
      if (kept.length > 0) say("not_added");
      persist();
      passPen();
      emit();
    },
  };
}
