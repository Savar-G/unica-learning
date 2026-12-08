"use client";

// The child's pen on Maya's board in a voice call (UNI-392, slice A): the ink layer over her drawing and the pen tools
// (Pen, Undo, Clear). The rules are in src/lib/voice-pen.ts (who may draw, undo and clear of the child's own ink only)
// and the screen's part in src/hooks/use-voice-ink.ts. The ink is the child's own: nothing reads what it says (UNI-9).
// Nothing here moves on its own: the ink is drawn as the child draws it, so reduced motion changes nothing here.
import { useId, useMemo, type ReactNode } from "react";
import { capturedPoints, eraserLine, inkLayers, inkOutline, type InkLayer } from "@/lib/child-ink-svg";
import type { VoicePen } from "@/lib/voice-pen";
import { useVoiceInk, VOICE_PEN_W } from "@/hooks/use-voice-ink";
import { Icon } from "@/components/desk-icons";

type Piece = { key: string; erase: boolean; width: number; d: string };
const paint = (p: Piece) => (p.erase ? null : <path key={p.key} d={p.d} />);

/** The ink in groups: an eraser clears the child's ink drawn before it (a mask), never what comes after or Maya's. */
function Layer({ layer, id, depth }: { layer: InkLayer<Piece>; id: string; depth: number }): ReactNode {
  if (!("under" in layer)) return layer.ink.map(paint);
  const mask = `${id}-erase-${depth}`;
  return (
    <>
      <mask id={mask} maskUnits="userSpaceOnUse" x={-1e5} y={-1e5} width={2e5} height={2e5}>
        <rect x={-1e5} y={-1e5} width={2e5} height={2e5} fill="#fff" />
        {layer.erasers.map((p) => <path key={p.key} d={p.d} fill="none" stroke="#000" strokeWidth={p.width * 1000} strokeLinecap="round" strokeLinejoin="round" />)}
      </mask>
      <g mask={`url(#${mask})`}><Layer layer={layer.under} id={id} depth={depth + 1} /></g>
      {layer.ink.map(paint)}
    </>
  );
}

/**
 * Maya's board (`children`) with the child's ink over it and the pen tools beside it. `live`: the call is live, so the
 * pen works. `viewKey`: Maya's view of the board, so the child's layer is measured again when it moves.
 */
export function VoiceInk({ pen, live, viewKey, caption, children }: { pen: VoicePen; live: boolean; viewKey: string; caption: ReactNode; children: ReactNode }) {
  const { canvas, view, camera, stroke, on, note, down, move, up, toggle, undo, clear } = useVoiceInk(pen, live, viewKey);
  const maskId = useId();
  // Each kept stroke is outlined once per change of the board, never on a pointer move.
  const kept = useMemo(() => view.ink.map((s, i): Piece => {
    const width = s.stroke.w / s.boardWidth;
    return { key: `ink-${i}`, erase: s.stroke.erase, width, d: s.stroke.erase ? eraserLine(s.stroke.pts) : inkOutline(s.stroke.pts, width, true) };
  }), [view.ink]);
  const pieces = [...kept];
  if (stroke && camera) {
    const width = VOICE_PEN_W / camera.boardWidth;
    pieces.push({ key: "live", erase: false, width, d: inkOutline(capturedPoints(stroke.capture), width, false) });
  }
  const lines = view.ink.filter((s) => !s.stroke.erase).length;
  return (
    <>
      <div ref={canvas} className="desk-canvas" data-pen={on ? "child" : "maya"}>
        {children}
        <svg
          className="child-ink"
          viewBox={camera ? camera.view.join(" ") : undefined}
          preserveAspectRatio="none"
          role="img"
          aria-label={lines ? `Your writing on the board: ${lines} lines` : "Your writing on the board"}
          // With the pen put away the board is only looked at: a finger scrolls the page.
          style={on ? undefined : { pointerEvents: "none" }}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          // The drawing pointer lost its capture (the window lost focus, say): the stroke ends as if it lifted.
          onLostPointerCapture={up}
        >
          <g className="child-ink-strokes">{camera ? <Layer layer={inkLayers(pieces)} id={maskId} depth={0} /> : null}</g>
        </svg>
        <p className="desk-caption">{caption}</p>
        {note && <p className="desk-board-note" role="status">{note}</p>}
      </div>
      <div className="desk-tools" role="group" aria-label="Your pen">
        <button type="button" disabled={!live} aria-pressed={on} aria-label="Pen" onClick={toggle}><Icon name="pen" /></button>
        <button type="button" disabled={!live || !view.own} aria-label="Undo my ink" onClick={undo}><Icon name="undo" /></button>
        <button type="button" disabled={!live || !view.own} className="desk-clear" aria-label="Clear my ink" onClick={clear}>Clear</button>
        <span className="desk-ink you"><i />You</span>
      </div>
    </>
  );
}
