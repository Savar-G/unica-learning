"use client";

import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import type { Ink } from "@/lib/board";
import type { ReplayFrame } from "@/lib/board-history";
import { createInkPathCache, inkLayers, type InkLayer } from "@/lib/child-ink-svg";
import { BATCH_GAP_MS, frameAt, pathData, reveal, SVG_UNITS, timeline, type PlayStep } from "@/lib/board-svg";
import "./maya-board.css";

const INK: Record<Ink, string> = {
  blue: "var(--board-blue)",
  red: "var(--board-red)",
  green: "var(--board-green)",
  yellow: "var(--board-yellow)",
  black: "var(--board-black)",
};

export function MayaBoard({ steps, viewBox, label, instant = false, shown = 0, frame: savedFrame }: { steps: readonly PlayStep[]; viewBox: string; label: string; instant?: boolean; shown?: number; frame?: ReplayFrame }) {
  const t = useMemo(() => timeline(steps), [steps]);
  const offset = useMemo(() => (shown <= 0 ? 0 : shown >= steps.length ? Infinity : timeline(steps.slice(0, shown)).durationMs + BATCH_GAP_MS), [steps, shown]);
  const shapes = useMemo(() => new Map(steps.flatMap((s) => s.drawn.map((p) => [p.id, pathData(p.pts)] as const))), [steps]);
  const [elapsed, setElapsed] = useState(0);
  const controlled = savedFrame !== undefined;
  useEffect(() => {
    if (controlled || instant || offset === Infinity) return;
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      setElapsed(offset + Math.max(0, now - start));
      if (offset + now - start < t.durationMs) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [t, instant, offset, controlled]);

  const strokes = savedFrame?.maya ?? frameAt(t, instant || offset === Infinity ? Infinity : Math.max(elapsed, offset));
  const maskId = useId();
  const finishedPath = useMemo(() => createInkPathCache(), []);
  const child = (savedFrame?.child ?? []).map((s, i) => ({
    key: i, erase: s.erase, width: s.w / s.boardWidth,
    d: finishedPath(s),
  }));
  const layer = (ink: InkLayer<(typeof child)[number]>, depth = 0): ReactNode => {
    if (!("under" in ink)) return ink.ink.map((s) => <path key={s.key} d={s.d} fill="var(--ink, #111)" />);
    const id = `${maskId}-${depth}`;
    return <>
      <mask id={id} maskUnits="userSpaceOnUse" x={-1e5} y={-1e5} width={2e5} height={2e5}>
        <rect x={-1e5} y={-1e5} width={2e5} height={2e5} fill="#fff" />
        {ink.erasers.map((s) => <path key={s.key} d={s.d} fill="none" stroke="#000" strokeWidth={s.width * SVG_UNITS} strokeLinecap="round" strokeLinejoin="round" />)}
      </mask>
      <g mask={`url(#${id})`}>{layer(ink.under, depth + 1)}</g>
      {ink.ink.map((s) => <path key={s.key} d={s.d} fill="var(--ink, #111)" />)}
    </>;
  };
  return (
    <svg className="maya-board" viewBox={viewBox} role="img" aria-label={label}>
      {strokes.map(({ path, progress }) => {
        const dash = reveal(path, progress);
        return (
          <path
            key={path.id}
            d={savedFrame ? pathData(path.pts) : shapes.get(path.id) ?? pathData(path.pts)}
            fill="none"
            stroke={INK[path.ink]}
            strokeOpacity={path.opacity}
            strokeWidth={path.width * SVG_UNITS}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={dash?.dasharray}
            strokeDashoffset={dash?.dashoffset}
          />
        );
      })}
      {child.length > 0 && <g aria-label="Child's writing">{layer(inkLayers(child))}</g>}
    </svg>
  );
}
