// The child's pen on Maya's board in a voice call (UNI-392, slice A), apart from React and LiveKit: who may draw now,
// a finished stroke onto the call's board receiver (src/lib/board-protocol.ts), and the child's own undo and clear.
//
// The rules:
// - Per stroke, never during Maya's drawing: a stroke starts only while the call is live and Maya has no staged
//   batches. It takes the pen (in the receiver's current speech scope, so nothing of Maya's is cancelled), and its end
//   adds the ink and gives the pen back at once. A lesson with no child ink goes exactly as before.
// - The ink travels in the board log, so it is saved with the call (voice-board-history.ts) and restored on a reconnect
//   or a reload. Maya never covers it (the core refuses `protected_ink`), and learns only where it is (UNI-9: free ink
//   is never read, graded or understood; src/lib/maya/child-ink-places.ts).
// - The board core has no undo or clear for the child's ink, and its log only grows (scene.ts: child ink is never
//   removed). So "Clear my ink" is one eraser stroke over the whole page, and "Undo my ink" is that eraser followed by the
//   page's strokes since the last clear, less the newest, drawn again as they were. Both are ordinary ink events: they
//   replay, save and restore as any stroke does. The eraser paints only over the child's ink drawn before it
//   (child-ink-svg.ts inkLayers), never Maya's.
import { boardView, childInk } from "@/lib/board";
import type { BoardReceiver } from "@/lib/board-protocol";
import type { Stroke } from "@/lib/whiteboard";

/** A stroke of the child's on the page in view, as the ink layer paints it. */
export interface PenStroke {
  stroke: Stroke;
  boardWidth: number;
}

export interface PenView {
  /** The board page in view: the page the child draws on. */
  page: number;
  /** The child's strokes on that page, in order, eraser strokes too. */
  ink: readonly PenStroke[];
  /** Maya has nothing staged: a stroke may start now, while the call is live. */
  quiet: boolean;
  /** The page has ink of the child's since the last clear: undo and clear have something to take back. */
  own: boolean;
}

export interface VoicePen {
  /**
   * The call's receiver, with its `changed` (save the board and tell the screen) and whether the call is live. Returns
   * the `changed` to give the RPC handler: it also tells this pen's screen.
   */
  attach(receiver: BoardReceiver, changed: (restored?: boolean) => void, live: () => boolean): (restored?: boolean) => void;
  subscribe(listener: () => void): () => void;
  view(): PenView;
  /** A stroke starts: true when the child now holds the pen. */
  start(): boolean;
  /** The stroke ended: its ink goes on the board, and the pen goes back to Maya. False when the board did not keep it. */
  finish(stroke: Stroke, boardWidth: number): boolean;
  /** The stroke was dropped (a palm, a cancelled pointer): the pen goes back with no ink. */
  drop(): void;
  undo(): boolean;
  clear(): boolean;
}

/** An eraser this wide (in board widths), down the whole page, clears it: no page is wider than one board width. */
const CLEAR_WIDTHS = 4;
/** How far down (in board widths) the clearing eraser reaches: past the bottom of any board page. */
const CLEAR_DOWN = 8;

/** The eraser stroke that clears a page of the child's ink. */
export const clearStroke = (boardWidth: number): Stroke => ({ erase: true, w: CLEAR_WIDTHS * boardWidth, pts: [[0.5, -1], [0.5, CLEAR_DOWN]] });

/** The page's strokes since its last eraser (in a voice call every eraser is a clear): what undo and clear act on. */
export const sinceClear = (ink: readonly PenStroke[]): PenStroke[] => ink.slice(ink.findLastIndex((s) => s.stroke.erase) + 1);

const CLOSED: PenView = { page: 1, ink: [], quiet: false, own: false };

export function createVoicePen(): VoicePen {
  let receiver: BoardReceiver | null = null;
  let live = () => false;
  let notify = () => {};
  let current = CLOSED;
  let holding = false;
  const listeners = new Set<() => void>();

  const read = (): PenView => {
    if (!receiver) return CLOSED;
    const scene = receiver.scene();
    const page = boardView(scene).page;
    const ink = childInk(scene).filter((c) => c.page === page).map(({ stroke, boardWidth }) => ({ stroke, boardWidth }));
    return { page, ink, quiet: receiver.staged().length === 0, own: sinceClear(ink).length > 0 };
  };
  /** Tells the screen when what it shows changed. A new receiver (a new call or room) always tells it. */
  const refresh = (force = false) => {
    const next = read();
    if (!force && next.page === current.page && next.quiet === current.quiet && next.own === current.own && next.ink.length === current.ink.length) return;
    current = next;
    for (const listener of listeners) listener();
  };
  /** Takes the pen, adds the strokes in order, gives it back: one change of the board for the screen. */
  const write = (strokes: readonly PenStroke[], page: number): boolean => {
    if (!receiver) return false;
    let ok = true;
    for (const s of strokes) if (ok) ok = receiver.addInk({ page, stroke: s.stroke, boardWidth: s.boardWidth }).ok;
    return ok;
  };
  const hold = (): boolean => {
    if (!receiver || holding || !live() || !read().quiet) return false;
    receiver.takePen(receiver.scope());
    holding = true;
    return true;
  };
  const release = () => {
    if (!holding) return;
    holding = false;
    receiver?.givePen();
    notify();
  };
  /** Clears the page, then draws again the strokes `keep` keeps: undo and clear. */
  const redo = (keep: (strokes: PenStroke[]) => PenStroke[]): boolean => {
    const { page, ink } = read();
    const since = sinceClear(ink);
    if (since.length === 0 || !hold()) return false;
    const boardWidth = since.at(-1)!.boardWidth;
    const ok = write([{ stroke: clearStroke(boardWidth), boardWidth }, ...keep(since)], page);
    release();
    return ok;
  };

  return {
    attach(next, changed, isLive) {
      receiver = next;
      live = isLive;
      holding = false;
      const told = (restored = false) => {
        changed(restored);
        refresh();
      };
      notify = () => told();
      refresh(true);
      return told;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    view: () => current,
    start: hold,
    finish(stroke, boardWidth) {
      if (!holding) return false;
      const ok = stroke.pts.length > 0 && write([{ stroke, boardWidth }], read().page);
      release();
      return ok;
    },
    drop: release,
    undo: () => redo((since) => since.slice(0, -1)),
    clear: () => redo(() => []),
  };
}
