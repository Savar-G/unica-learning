import type { BoardPath, TimedPath, View } from "@/lib/board";

export const SVG_UNITS = 1000;

const unit = (n: number) => Math.round(n * SVG_UNITS * 10) / 10;

export function pathData(pts: readonly (readonly [number, number])[]): string {
  if (pts.length === 0) return "";
  const line = pts.length === 1 ? [pts[0], pts[0]] : pts;
  return line.map(([x, y], i) => `${i === 0 ? "M" : "L"}${unit(x)} ${unit(y)}`).join("");
}

export function fitView(paths: readonly BoardPath[], pad: number): string {
  const [x0, y0, x1, y1] = paths.reduce(
    ([a, b, c, d], p) => {
      const r = p.width / 2;
      for (const [x, y] of p.pts) [a, b, c, d] = [Math.min(a, x - r), Math.min(b, y - r), Math.max(c, x + r), Math.max(d, y + r)];
      return [a, b, c, d];
    },
    [Infinity, Infinity, -Infinity, -Infinity],
  );
  if (x0 > x1) return `0 0 ${SVG_UNITS} ${SVG_UNITS}`;
  return [x0 - pad, y0 - pad, x1 - x0 + 2 * pad, y1 - y0 + 2 * pad].map(unit).join(" ");
}

export interface PlayStep {
  drawn: readonly TimedPath[];
  erased?: readonly string[];
  view?: View;
}

interface Scheduled {
  path: BoardPath;
  startMs: number;
  endMs: number;
  erasedMs: number | null;
}

export interface Timeline {
  readonly strokes: readonly Scheduled[];
  readonly pages: readonly { fromMs: number; page: number }[];
  readonly durationMs: number;
}

export const BATCH_GAP_MS = 500;

export function timeline(steps: readonly PlayStep[], options: { gapMs?: number } = {}): Timeline {
  const gap = options.gapMs ?? BATCH_GAP_MS;
  const strokes: Scheduled[] = [];
  const pages = [{ fromMs: 0, page: 1 }];
  let end = 0;
  steps.forEach((step, i) => {
    const offset = i === 0 ? 0 : end + gap;
    const turn = (fromMs: number, page: number) => {
      if (page !== pages.at(-1)!.page) pages.push({ fromMs, page });
    };
    const erased = new Set(step.erased ?? []);
    for (const s of strokes) if (erased.has(s.path.id) && s.erasedMs === null) s.erasedMs = offset;
    end = offset;
    for (const p of [...step.drawn].sort((a, b) => a.startMs - b.startMs)) {
      const { startMs, ...path } = p;
      turn(offset + startMs, p.page);
      strokes.push({ path, startMs: offset + startMs, endMs: offset + startMs + p.durationMs, erasedMs: null });
      end = Math.max(end, offset + startMs + p.durationMs);
    }
    if (step.view) turn(end, step.view.page);
  });
  return { strokes, pages, durationMs: end };
}

export function pageAt(t: Timeline, elapsedMs: number): number {
  return (t.pages.findLast((p) => p.fromMs <= elapsedMs) ?? t.pages[0]).page;
}

export interface FrameStroke {
  path: BoardPath;
  progress: number;
}

const LAYERS: Record<BoardPath["layer"], number> = { behind: 0, math: 1, annotation: 2 };

export function frameAt(t: Timeline, elapsedMs: number): FrameStroke[] {
  const out: (FrameStroke & { order: number })[] = [];
  const page = pageAt(t, elapsedMs);
  t.strokes.forEach((s, order) => {
    if (s.path.page !== page || elapsedMs <= s.startMs || (s.erasedMs !== null && elapsedMs >= s.erasedMs)) return;
    const progress = s.endMs <= s.startMs ? 1 : Math.min(1, (elapsedMs - s.startMs) / (s.endMs - s.startMs));
    out.push({ path: s.path, progress, order });
  });
  out.sort((a, b) => LAYERS[a.path.layer] - LAYERS[b.path.layer] || a.path.order - b.path.order || a.order - b.order);
  return out.map(({ path, progress }) => ({ path, progress }));
}

export function finishedFrame(paths: readonly BoardPath[], page: number): FrameStroke[] {
  return frameAt(timeline([{ drawn: paths.map((p) => ({ ...p, startMs: 0 })), view: { page, target: null } }]), Infinity);
}

export function reveal(path: BoardPath, progress: number): { dasharray: string; dashoffset: number } | null {
  if (progress >= 1) return null;
  const length = unit(path.length);
  return { dasharray: `${length} ${length}`, dashoffset: unit(path.length * (1 - progress)) };
}
