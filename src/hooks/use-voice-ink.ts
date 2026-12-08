// The child's pen on Maya's board in a voice call (UNI-392): the screen's part of src/lib/voice-pen.ts. It measures the
// board so the child's layer sits exactly over Maya's (child-ink-svg.ts canvasViewBox), takes pointer events with the
// whiteboard's palm rejection (whiteboard.ts), keeps the stroke in progress, and hands each finished stroke to the pen.
// The pen is per stroke: Maya waits for at most one stroke (board-pen-wait.ts), so a stroke held too long ends itself.
import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from "react";
import { addPoint, boardWidthOf, CAPTURE_MAX, canvasViewBox, capturedPoints, parseViewBox, startCapture, toBoard, type Box, type Capture, type ViewBox } from "@/lib/child-ink-svg";
import type { VoicePen } from "@/lib/voice-pen";
import { newPalmGuard, pointerDown, pointerUp } from "@/lib/whiteboard";

/** The pen's width, in CSS pixels (as on "Our board"). */
export const VOICE_PEN_W = 5;
/** Points closer than this (CSS pixels) to the last one kept are dropped while drawing. */
const MIN_GAP_PX = 0.6;
/** A stroke ends itself after this long (ms), well inside the time Maya waits for the pen (PEN_WAIT_MS). */
export const MAX_STROKE_MS = 2500;
/** How long a note stays (ms). */
const NOTE_MS = 2600;
/** What the board says to a stroke while Maya is writing. */
export const WAIT_NOTE = "Maya is writing. Draw when she stops.";
/** What the board says when it cannot keep a stroke, so a line never disappears without a word. */
export const LOST_NOTE = "That line could not be kept. Please draw it again.";

const box = (r: DOMRect): Box => ({ left: r.left, top: r.top, width: r.width, height: r.height });

/** `live`: the call is live (the pen works only then). `viewKey`: Maya's board view, measured again when it changes. */
export function useVoiceInk(pen: VoicePen, live: boolean, viewKey: string) {
  const view = useSyncExternalStore(pen.subscribe, pen.view, pen.view);
  const canvas = useRef<HTMLDivElement>(null);
  const [camera, setCamera] = useState<{ view: ViewBox; boardWidth: number } | null>(null);
  const [chosen, setChosen] = useState(false);
  const [stroke, setStroke] = useState<{ pointer: number; capture: Capture; startedAt: number } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const guard = useRef(newPalmGuard());
  const noteTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const on = chosen && live;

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
  useEffect(() => () => clearTimeout(noteTimer.current), []);
  // The call stops being live, the pen is put away, or the board goes: a stroke under way gives the pen back to Maya.
  useEffect(() => {
    if (on) return;
    pen.drop();
    guard.current = newPalmGuard();
  }, [on, pen]);
  useEffect(() => () => pen.drop(), [pen]);

  const say = (text: string) => {
    setNote(text);
    clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => setNote(null), NOTE_MS);
  };
  const pointAt = (e: { clientX: number; clientY: number }): [number, number] | null => {
    if (!canvas.current || !camera) return null;
    return toBoard(camera.view, box(canvas.current.getBoundingClientRect()), e.clientX, e.clientY);
  };
  /** The stroke ends: its ink goes on the board (`keep`), or it is dropped; the pen goes back either way. */
  const end = (keep: boolean) => {
    if (!stroke) return;
    setStroke(null);
    if (!keep || !camera) return pen.drop();
    const pts = capturedPoints(stroke.capture).map(([x, y]): [number, number] => [x, y]);
    if (!pen.finish({ erase: false, w: VOICE_PEN_W, pts }, camera.boardWidth)) say(LOST_NOTE);
  };

  const down = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!on || (e.button !== 0 && e.pointerType === "mouse")) return;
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
    setStroke({ pointer: e.pointerId, capture: startCapture([p[0], p[1], e.timeStamp]), startedAt: e.timeStamp });
  };

  // Only the pointer that started the stroke feeds it: a second finger is ignored.
  const move = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!stroke || stroke.pointer !== e.pointerId || !camera) return;
    let capture = stroke.capture;
    let full = false;
    const events = e.nativeEvent.getCoalescedEvents?.() ?? [];
    for (const ev of events.length ? events : [e.nativeEvent]) {
      const p = pointAt(ev);
      if (!p || full) continue;
      ({ capture, full } = addPoint(capture, [p[0], p[1], ev.timeStamp], MIN_GAP_PX / camera.boardWidth));
    }
    // A stroke at its longest ends here: the child lifts and draws on.
    if (full || capture.count >= CAPTURE_MAX || e.timeStamp - stroke.startedAt > MAX_STROKE_MS) {
      setStroke(null);
      const pts = capturedPoints(capture).map(([x, y]): [number, number] => [x, y]);
      if (!pen.finish({ erase: false, w: VOICE_PEN_W, pts }, camera.boardWidth)) say(LOST_NOTE);
      return;
    }
    if (capture !== stroke.capture) setStroke({ ...stroke, capture });
  };

  const up = (e: ReactPointerEvent<SVGSVGElement>) => {
    const [next, ended] = pointerUp(guard.current, { id: e.pointerId, kind: e.pointerType, time: e.timeStamp });
    guard.current = next;
    if (ended && stroke?.pointer === e.pointerId) end(e.type !== "pointercancel");
  };

  const toggle = () => {
    if (chosen) end(false);
    setChosen(!chosen);
  };
  const undo = () => { if (!pen.undo()) say(WAIT_NOTE); };
  const clear = () => { if (!pen.clear()) say(WAIT_NOTE); };

  return { canvas, view, camera, on, stroke: on ? stroke : null, note, down, move, up, toggle, undo, clear };
}
