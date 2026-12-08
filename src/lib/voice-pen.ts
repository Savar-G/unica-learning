// The child's pen on Maya's board in a voice call (UNI-392, slice A), apart from React and LiveKit: who may draw now, and
// a finished stroke onto the call's board receiver (src/lib/board-protocol.ts).
//
// The rules: Maya always comes first, a lesson with no child ink goes exactly as before, and nothing the pen does may end
// a call.
// - Only with a worker that says it takes the pen (its participant attribute PEN_ATTRIBUTE): with an older worker the
//   pen is not offered at all.
// - Per stroke, never during Maya's drawing: a stroke starts only while the call is live, Maya has no staged batches, and
//   her worker has not touched the board for MAYA_BUSY_MS (every request it makes, a status read too, starts that
//   window again). It takes the pen in the receiver's current speech scope, so nothing of Maya's is cancelled, and its
//   end adds the ink and gives the pen back at once. The screen ends a stroke held too long (use-voice-ink.ts).
// - The ink travels in the board log, so it is saved with the call (voice-board-history.ts) and restored on a reconnect
//   or a reload. Maya never covers it (the core refuses `protected_ink`), and learns only where it is (UNI-9: free ink
//   is never read, graded or understood; src/lib/maya/child-ink-places.ts).
// - No undo or clear in this slice: the board core keeps every stroke of the child's protected, erased or not.
import { boardView, childInk } from "@/lib/board";
import type { BoardReceiver } from "@/lib/board-protocol";
import type { Stroke } from "@/lib/whiteboard";

/** The worker's participant attribute that says it takes the child's pen (board-pen-wait.ts). */
export const PEN_ATTRIBUTE = "maya.pen";
/** The RPC the child's screen tells the worker on how many strokes the board log holds, after each kept stroke. */
export const INK_RPC = "maya.ink";
/** After Maya's worker touches the board, no new stroke starts for this long (ms). */
export const MAYA_BUSY_MS = 1500;

/** A stroke of the child's on the page in view, as the ink layer paints it. */
export interface PenStroke {
  stroke: Stroke;
  boardWidth: number;
}

export interface PenView {
  /** The worker takes the pen: the screen offers it. */
  offered: boolean;
  /** The board page in view: the page the child draws on. */
  page: number;
  /** The child's strokes on that page, in order. */
  ink: readonly PenStroke[];
}

export interface PenSeams {
  /** The call is live. */
  live(): boolean;
  /** The worker that holds the board takes the pen (PEN_ATTRIBUTE). */
  offered(): boolean;
  /** After each kept stroke: how many strokes of the child's the board log holds (the worker reads the board on it). */
  kept?(count: number): void;
  now?(): number;
}

export interface VoicePen {
  /**
   * The call's receiver, with its `changed` (save the board and tell the screen). Returns the `changed` to give the RPC
   * handler: it is called on every request Maya's worker makes, so it also starts her busy window and tells the screen.
   */
  attach(receiver: BoardReceiver, changed: (restored?: boolean) => void, seams: PenSeams): (restored?: boolean) => void;
  subscribe(listener: () => void): () => void;
  view(): PenView;
  /** A stroke starts: true when the child now holds the pen. */
  start(): boolean;
  /** The stroke ended: its ink goes on the board, and the pen goes back to Maya. False when the board did not keep it. */
  finish(stroke: Stroke, boardWidth: number): boolean;
  /** The stroke was dropped (a palm, a cancelled pointer, the call left): the pen goes back with no ink. */
  drop(): void;
}

const CLOSED: PenView = { offered: false, page: 1, ink: [] };
const NONE: PenSeams = { live: () => false, offered: () => false };

export function createVoicePen(): VoicePen {
  let receiver: BoardReceiver | null = null;
  let seams = NONE;
  let notify = () => {};
  let current = CLOSED;
  let holding = false;
  let mayaAt = -Infinity;
  const listeners = new Set<() => void>();
  const now = () => (seams.now ?? Date.now)();

  const read = (): PenView => {
    if (!receiver) return CLOSED;
    const scene = receiver.scene();
    const page = boardView(scene).page;
    const ink = childInk(scene).filter((c) => c.page === page).map(({ stroke, boardWidth }) => ({ stroke, boardWidth }));
    return { offered: seams.offered(), page, ink };
  };
  /** Tells the screen when what it shows changed. A new receiver (a new call or room) always tells it. */
  const refresh = (force = false) => {
    const next = read();
    if (!force && next.offered === current.offered && next.page === current.page && next.ink.length === current.ink.length) return;
    current = next;
    for (const listener of listeners) listener();
  };
  const release = () => {
    if (!holding) return;
    holding = false;
    receiver?.givePen();
    notify();
  };

  return {
    attach(next, changed, given) {
      receiver = next;
      seams = given;
      holding = false;
      mayaAt = -Infinity;
      const told = (restored = false) => {
        changed(restored);
        refresh();
      };
      notify = () => told();
      refresh(true);
      return (restored = false) => {
        mayaAt = now();
        told(restored);
      };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    view: () => current,
    start() {
      if (!receiver || holding || !seams.live() || !seams.offered() || receiver.staged().length > 0 || now() - mayaAt < MAYA_BUSY_MS) return false;
      receiver.takePen(receiver.scope());
      holding = true;
      return true;
    },
    finish(stroke, boardWidth) {
      if (!holding || !receiver) return false;
      const ok = stroke.pts.length > 0 && receiver.addInk({ page: read().page, stroke, boardWidth }).ok;
      release();
      if (ok) seams.kept?.(receiver.snapshot().events.filter((e) => e.kind === "ink").length);
      return ok;
    },
    drop: release,
  };
}
