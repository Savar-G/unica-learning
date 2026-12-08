// The child's pen on Maya's board in a voice call (UNI-392): the screen's part of src/lib/voice-pen.ts. It measures the
// board so the child's layer sits exactly over Maya's (child-ink-svg.ts canvasViewBox), takes pointer events with the
// whiteboard's palm rejection (whiteboard.ts), keeps the stroke in progress, and hands each finished stroke to the pen.
// Maya comes first: she waits for at most one stroke (board-pen-wait.ts), so a stroke ends itself MAX_STROKE_MS after it
// started, moving or not. The stroke in progress lives in a ref (its state only paints it), and it ends exactly once.
import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from "react";
import { addPoint, boardWidthOf, CAPTURE_MAX, canvasViewBox, capturedPoints, parseViewBox, startCapture, toBoard, type Box, type Capture, type ViewBox } from "@/lib/child-ink-svg";
import type { VoicePen } from "@/lib/voice-pen";
import { newPalmGuard, pointerDown, pointerUp } from "@/lib/whiteboard";

/** The pen's width, in CSS pixels (as on "Our board"). */
export const VOICE_PEN_W = 5;
/** Points closer than this (CSS pixels) to the last one kept are dropped while drawing. */
const MIN_GAP_PX = 0.6;
/** A stroke ends itself this long after it started (ms), well inside the time Maya waits for the pen (PEN_WAIT_MS). */
export const MAX_STROKE_MS = 2000;
/** How long a note stays (ms). */
const NOTE_MS = 2600;
/** What the board says to a stroke while Maya is writing. */
export const WAIT_NOTE = "Maya is writing. Draw when she stops.";
/** What the board says when it cannot keep a stroke, so a line never disappears without a word. */
export const LOST_NOTE = "That line could not be kept. Please draw it again.";

const box = (r: DOMRect): Box => ({ left: r.left, top: r.top, width: r.width, height: r.height });

interface Live {
  pointer: number;
  capture: Capture;
  boardWidth: number;
  timer: ReturnType<typeof setTimeout>;
}

/** `live`: the call is live (the pen works only then). `viewKey`: Maya's board view, measured again when it changes. */
export function useVoiceInk(pen: VoicePen, live: boolean, viewKey: string) {
  const view = useSyncExternalStore(pen.subscribe, pen.view, pen.view);
  const canvas = useRef<HTMLDivElement>(null);
  const [camera, setCamera] = useState<{ view: ViewBox; boardWidth: number } | null>(null);
  const [chosen, setChosen] = useState(false);
  /** The stroke in progress, for painting only. The ref below is the stroke itself. */
  const [painted, setPainted] = useState<Capture | null>(null);
  const stroke = useRef<Live | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const guard = useRef(newPalmGuard());
  const noteTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const on = chosen && live && view.offered;

  const say = (text: string) => {
    setNote(text);
    clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => setNote(null), NOTE_MS);
  };
  /** The stroke ends, once: its ink goes on the board (`keep`), or it is dropped; the pen goes back either way. */
  const end = (keep: boolean) => {
    const s = stroke.current;
    if (!s) return;
    stroke.current = null;
    clearTimeout(s.timer);
    setPainted(null);
    if (!keep) return pen.drop();
    const pts = capturedPoints(s.capture).map(([x, y]): [number, number] => [x, y]);
    if (!pen.finish({ erase: false, w: VOICE_PEN_W, pts }, s.boardWidth)) say(LOST_NOTE);
  };
  const endRef = useRef(end);
  useEffect(() => { endRef.current = end; });

  // The child's layer sits exactly over Maya's board: measure both whenever either changes size or Maya's view moves.
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const measure = () => {
      const maya = el.querySelector<SVGSVGElement>("svg.maya-board");
      const viewBox = maya ? parseViewBox(maya.getAttribute("viewBox") ?? "") : null;
      const at = box(el.getBoundingClientRect());
      const v = canvasViewBox(at, maya && viewBox ? { viewBox, shown: box(maya.getBoundingClientRect()) } : null);
      setCamera({ view: v, boardWidth: boardWidthOf(v, at) });
    };
    if (typeof ResizeObserver === "undefined") return measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    const maya = el.querySelector("svg.maya-board");
    if (maya) observer.observe(maya);
    measure();
    return () => observer.disconnect();
  }, [viewKey]);
  // The call stops being live, the pen is put away or no longer offered: a stroke under way is dropped.
  useEffect(() => {
    if (on) return;
    endRef.current(false);
    guard.current = newPalmGuard();
  }, [on]);
  // The board goes: a stroke under way gives the pen back, and no timer is left.
  useEffect(() => () => {
    endRef.current(false);
    clearTimeout(noteTimer.current);
  }, []);

  const pointAt = (e: { clientX: number; clientY: number }): [number, number] | null => {
    if (!canvas.current || !camera) return null;
    return toBoard(camera.view, box(canvas.current.getBoundingClientRect()), e.clientX, e.clientY);
  };

  const down = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!on || !camera || (e.button !== 0 && e.pointerType === "mouse")) return;
    const [next, decision] = pointerDown(guard.current, { id: e.pointerId, kind: e.pointerType, time: e.timeStamp, width: e.width, height: e.height });
    guard.current = next;
    if (decision === "ignore") return;
    // The pen takes over from a touch stroke already in progress (a palm that landed first): that stroke is dropped.
    if (decision === "replace") end(false);
    const p = pointAt(e);
    if (!p || !pen.start()) {
      guard.current = pointerUp(guard.current, { id: e.pointerId, kind: e.pointerType, time: e.timeStamp })[0];
      if (p) say(WAIT_NOTE);
      return;
    }
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const capture = startCapture([p[0], p[1], e.timeStamp]);
    // Held still or moving, the stroke ends on time: Maya never waits on a finger that rests on the board.
    stroke.current = { pointer: e.pointerId, capture, boardWidth: camera.boardWidth, timer: setTimeout(() => endRef.current(true), MAX_STROKE_MS) };
    setPainted(capture);
  };

  // Only the pointer that started the stroke feeds it: a second finger is ignored.
  const move = (e: ReactPointerEvent<SVGSVGElement>) => {
    const s = stroke.current;
    if (!s || s.pointer !== e.pointerId) return;
    let { capture } = s;
    let full = false;
    const events = e.nativeEvent.getCoalescedEvents?.() ?? [];
    for (const ev of events.length ? events : [e.nativeEvent]) {
      const p = pointAt(ev);
      if (!p || full) continue;
      ({ capture, full } = addPoint(capture, [p[0], p[1], ev.timeStamp], MIN_GAP_PX / s.boardWidth));
    }
    s.capture = capture;
    // A stroke at its longest ends here: the child lifts and draws on.
    if (full || capture.count >= CAPTURE_MAX) return end(true);
    setPainted(capture);
  };

  const up = (e: ReactPointerEvent<SVGSVGElement>) => {
    const [next, ended] = pointerUp(guard.current, { id: e.pointerId, kind: e.pointerType, time: e.timeStamp });
    guard.current = next;
    if (ended && stroke.current?.pointer === e.pointerId) end(e.type !== "pointercancel");
  };

  const toggle = () => {
    if (chosen) end(false);
    setChosen(!chosen);
  };

  return { canvas, view, camera, on, stroke: on ? painted : null, note, down, move, up, toggle };
}
