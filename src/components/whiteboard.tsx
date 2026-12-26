"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { WORK_IMAGE_MAX_BYTES, WORK_TEXT_MAX } from "@/lib/test-api";
import {
  DRAFT_ROOT,
  decodeDraft,
  encodeDraft,
  exportFrame,
  hasDrawing,
  newPalmGuard,
  pointerDown,
  pointerUp,
  type BoardEvent,
  type BoardState,
  type Stroke,
} from "@/lib/whiteboard";
import { paint } from "./board-paint";
import "./test-base.css";
import "./whiteboard.css";

const PENCIL_W = 3.2;
const ERASER_W = 26;

export interface BoardSize {
  width: number;
  height: number;
}

export interface WhiteboardProps {
  board: BoardState;
  onChange: (board: BoardState) => void;
  typing: boolean;
  onSize?: (size: BoardSize) => void;
  startMode?: "draw" | "type";
  onHide?: () => void;
}

function hasInk(ctx: CanvasRenderingContext2D, width: number, height: number): boolean {
  const alpha = ctx.getImageData(0, 0, width, height).data;
  for (let i = 3; i < alpha.length; i += 4) if (alpha[i] > 0) return true;
  return false;
}

const toBlob = (canvas: HTMLCanvasElement) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
const toBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:image\/png;base64,/, ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

export async function boardImage(strokes: readonly Stroke[], size: BoardSize): Promise<string | null> {
  if (!hasDrawing(strokes)) return null;
  const boardWidth = size.width > 0 ? size.width : 800;
  const frame = exportFrame(strokes, boardWidth);
  let blob: Blob | null = null;
  for (const [attempt, perWidth] of [1200, 900, 600].entries()) {
    const width = Math.max(1, Math.round(frame.w * perWidth));
    const height = Math.max(1, Math.round(frame.h * perWidth));
    const ink = document.createElement("canvas");
    ink.width = width;
    ink.height = height;
    const inkCtx = ink.getContext("2d");
    const out = document.createElement("canvas");
    out.width = width;
    out.height = height;
    const outCtx = out.getContext("2d");
    if (!inkCtx || !outCtx) throw new Error("No 2D canvas");
    inkCtx.translate(-frame.x * perWidth, -frame.y * perWidth);
    for (const s of strokes) paint(inkCtx, s, perWidth, perWidth / boardWidth);
    if (attempt === 0 && !hasInk(inkCtx, width, height)) return null;
    outCtx.fillStyle = "#fff";
    outCtx.fillRect(0, 0, width, height);
    outCtx.drawImage(ink, 0, 0);
    blob = await toBlob(out);
    if (blob && blob.size <= WORK_IMAGE_MAX_BYTES) break;
  }
  if (!blob) throw new Error("The drawing could not be saved as a PNG");
  return toBase64(blob);
}

// External (Browsers): localStorage/sessionStorage throws QuotaExceededError or SecurityError in private browsing or full storage.

export function loadDraft(key: string): BoardState | null {
  try {
    return decodeDraft(window.localStorage.getItem(key), performance.timeOrigin);
  } catch {
    return null;
  }
}

export function saveDraft(key: string, board: BoardState, encode: (board: BoardState, timeOrigin: number) => string = encodeDraft): void {
  try {
    if (board.strokes.length === 0 && board.text === "" && board.log.length === 0) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, encode(board, performance.timeOrigin));
  } catch {
  }
}

export function clearDrafts(drop: (key: string) => boolean): void {
  try {
    const keys = Array.from({ length: window.localStorage.length }, (_, i) => window.localStorage.key(i)).filter((k): k is string => k !== null);
    for (const k of keys) if (k.startsWith(DRAFT_ROOT) && drop(k)) window.localStorage.removeItem(k);
  } catch {
  }
}

export function Whiteboard({ board, onChange, typing, onSize, startMode = "draw", onHide }: WhiteboardProps) {
  const surface = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const size = useRef<BoardSize>({ width: 0, height: 0 });
  const strokes = useRef(board.strokes);
  const log = useRef(board.log);
  const current = useRef<{ id: number; stroke: Stroke; times: number[] } | null>(null);
  const guard = useRef(newPalmGuard());
  const [tool, setTool] = useState<"pencil" | "eraser">("pencil");
  const [mode, setMode] = useState<"draw" | "type">(startMode);
  const [chose, setChose] = useState(false);
  const textBox = useRef<HTMLTextAreaElement>(null);
  const sizeListener = useRef(onSize);
  useEffect(() => {
    sizeListener.current = onSize;
  });

  const redraw = useCallback(() => {
    const c = canvas.current;
    const { width, height } = size.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx || !width) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    for (const s of strokes.current) paint(ctx, s, width);
    if (current.current) paint(ctx, current.current.stroke, width);
  }, []);

  useLayoutEffect(() => {
    const el = surface.current;
    const c = canvas.current;
    if (!el || !c) return;
    const fit = () => {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const dpr = window.devicePixelRatio || 1;
      size.current = { width: r.width, height: r.height };
      c.width = Math.round(r.width * dpr);
      c.height = Math.round(r.height * dpr);
      c.style.width = `${r.width}px`;
      c.style.height = `${r.height}px`;
      redraw();
      sizeListener.current?.(size.current);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [redraw]);

  useEffect(() => {
    strokes.current = board.strokes;
    redraw();
  }, [board.strokes, redraw]);
  useEffect(() => {
    log.current = board.log;
  }, [board.log]);

  const at = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = canvas.current!.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.width];
  };

  const down = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const [next, decision] = pointerDown(guard.current, { id: e.pointerId, kind: e.pointerType, time: e.timeStamp, width: e.width, height: e.height });
    guard.current = next;
    if (decision === "ignore") return;
    e.preventDefault();
    if (decision === "replace") current.current = null;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // External (Pointer Events): setPointerCapture throws NotFoundError if the pointer already ended before the handler runs.
    }
    const w = tool === "eraser" ? ERASER_W : e.pointerType === "pen" ? 2 + (e.pressure || 0.5) * 3 : PENCIL_W;
    current.current = { id: e.pointerId, stroke: { erase: tool === "eraser", w, pts: [at(e)] }, times: [e.timeStamp] };
    redraw();
  };

  const move = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const cur = current.current;
    if (!cur || cur.id !== e.pointerId) return;
    const from = cur.stroke.pts.length;
    const native = e.nativeEvent;
    const events = typeof native.getCoalescedEvents === "function" ? native.getCoalescedEvents() : [];
    for (const ev of events.length ? events : [native]) {
      cur.stroke.pts.push(at(ev));
      cur.times.push(ev.timeStamp);
    }
    const ctx = canvas.current?.getContext("2d");
    if (ctx) paint(ctx, cur.stroke, size.current.width, 1, from);
  };

  const up = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const [next, ended] = pointerUp(guard.current, { id: e.pointerId, kind: e.pointerType, time: e.timeStamp });
    guard.current = next;
    const cur = current.current;
    if (!ended || !cur || cur.id !== e.pointerId) return;
    current.current = null;
    strokes.current = [...strokes.current, cur.stroke];
    log.current = [...log.current, { kind: "stroke", stroke: cur.stroke, times: cur.times }];
    onChange({ ...board, strokes: strokes.current, log: log.current });
  };

  const edit = (kind: Exclude<BoardEvent["kind"], "stroke">) => {
    log.current = [...log.current, { kind, at: performance.now() }];
    strokes.current = kind === "undo" ? strokes.current.slice(0, -1) : [];
    onChange({ ...board, strokes: strokes.current, log: log.current });
  };

  const empty = board.strokes.length === 0;
  const typingNow = typing && mode === "type";
  const hint = typing ? "Draw or write here" : "Draw here";

  return (
    <section className="wb" data-mode={typingNow ? "type" : "draw"} aria-label="Whiteboard">
      <div className="wb-head">
        <h2>My work</h2>
        <p>Use it if it helps</p>
        {onHide && (
          <button type="button" className="wb-hide" aria-expanded="true" aria-controls="test-board" onClick={onHide}>Hide board</button>
        )}
      </div>
      <div className="wb-body">
        <div className={`wb-surface${tool === "eraser" && !typingNow ? " is-eraser" : ""}`} ref={surface}>
          <canvas
            ref={canvas}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
            role="img"
            aria-label={empty ? "Drawing area, empty" : "Drawing area with your work"}
          />
          {empty && !typingNow && <p className="wb-hint" aria-hidden>{hint}</p>}
          {typingNow && (
            <textarea
              ref={textBox}
              className="wb-text"
              value={board.text}
              maxLength={WORK_TEXT_MAX}
              onChange={(e) => onChange({ ...board, text: e.target.value })}
              placeholder="Type how you worked it out"
              aria-label="Type your work"
              autoFocus={chose}
            />
          )}
        </div>
        <div className="wb-rail" role="toolbar" aria-label="Whiteboard tools" aria-orientation="vertical">
          {typing && (
            <div className="wb-modes" role="group" aria-label="Draw or type">
              <button type="button" aria-pressed={!typingNow} onClick={() => setMode("draw")}><PencilIcon /> Draw</button>
              <button type="button" aria-pressed={typingNow} onClick={() => { setChose(true); setMode("type"); textBox.current?.focus(); }}><span aria-hidden className="wb-aa">Aa</span> Type</button>
            </div>
          )}
          {!typingNow && (
            <div className="wb-tools">
              <button type="button" className="wb-tool" aria-pressed={tool === "pencil"} onClick={() => setTool("pencil")} aria-label="Pencil"><PencilIcon /></button>
              <button type="button" className="wb-tool" aria-pressed={tool === "eraser"} onClick={() => setTool("eraser")} aria-label="Eraser"><EraserIcon /></button>
              <button type="button" className="wb-tool" onClick={() => edit("undo")} disabled={empty} aria-label="Undo"><UndoIcon /></button>
              <button type="button" className="wb-tool wb-clear" onClick={() => edit("clear")} disabled={empty}>Clear</button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function PencilIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 20l4-1 11-11-3-3L5 16l-1 4z" />
      <path d="M14 6l3 3" />
    </svg>
  );
}

function EraserIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M8 20h12" />
      <path d="M4.5 15.5l9-9a2 2 0 012.8 0l3.2 3.2a2 2 0 010 2.8L13 19H8.5l-4-4z" />
    </svg>
  );
}

function UndoIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M9 14L4 9l5-5" />
      <path d="M4 9h10a6 6 0 010 12h-3" />
    </svg>
  );
}
