// Where the child drew on Maya's board in a voice call (UNI-392, slice A): the only thing Maya learns of the child's ink.
// UNI-9: free ink is never read, graded or "understood", and there is no handwriting recognition. So this never looks at
// a stroke's shape, only at which of Maya's board objects it is near: "the tens column of "question"", "the numerator of
// "frac"", or "an empty part of the board". A place names Maya's own objects and their parts, never a value shown in
// them (D-326: the brief never puts the target answer in Maya's mouth through the board).
// Pure: no clock, network or randomness. The session keeps the places for the child's next turn (session.ts childInk).
import { boardPaths, type BoardPath, type Target } from "@/lib/board";
import { restoreScene, type BoardSnapshot } from "@/lib/board-protocol";
import type { Stroke } from "@/lib/whiteboard";

/** A stroke this close (board widths, edge to edge) to one of Maya's strokes is near what that stroke draws. */
export const NEAR = 0.06;
/** The most places one note names: more than this is "all over the board" to a tutor, and the brief stays short. */
export const MAX_PLACES = 3;
export const EMPTY_PLACE = "an empty part of the board";

type Box = { x0: number; y0: number; x1: number; y1: number };

const boxOf = (pts: readonly (readonly [number, number])[], pad: number): Box | null => {
  if (pts.length === 0) return null;
  const xs = pts.map(([x]) => x);
  const ys = pts.map(([, y]) => y);
  return { x0: Math.min(...xs) - pad, y0: Math.min(...ys) - pad, x1: Math.max(...xs) + pad, y1: Math.max(...ys) + pad };
};

const gap = (a: Box, b: Box) => Math.hypot(Math.max(0, a.x0 - b.x1, b.x0 - a.x1), Math.max(0, a.y0 - b.y1, b.y0 - a.y1));

const PART_WORDS: Record<string, string> = { numerator: "the numerator", denominator: "the denominator", bar: "the fraction bar", whole_number: "the whole number" };

/** A part of one of Maya's objects in words, with no value: a number line's point is "a point", never its value. */
export function placeOf(target: Target | null, objectId: string): string {
  const of = `"${objectId}"`;
  if (!target || target.part === "whole") return of;
  switch (target.part) {
    case "column":
    case "cell":
      return `the ${target.column.replace(/_/g, " ")} column of ${of}`;
    case "row":
      return `a row of ${of}`;
    case "word":
      return `a word of ${of}`;
    case "value":
      return `a point on ${of}`;
    case "piece":
      return `a part of ${of}`;
    default:
      return `${PART_WORDS[target.part] ?? "a part"} of ${of}`;
  }
}

/** The place one stroke of the child's is near: the nearest of Maya's strokes on its page, a named part first. */
function placeNear(stroke: Stroke, page: number, boardWidth: number, paths: readonly BoardPath[]): string {
  const own = boxOf(stroke.pts, stroke.w / boardWidth / 2);
  if (!own) return EMPTY_PLACE;
  let best: { d: number; path: BoardPath } | null = null;
  for (const path of paths) {
    if (path.page !== page) continue;
    const box = boxOf(path.pts, path.width / 2);
    if (!box) continue;
    const d = gap(own, box);
    const better = !best || d < best.d - 1e-9 || (Math.abs(d - best.d) <= 1e-9 && !!path.target && path.target.part !== "whole" && (!best.path.target || best.path.target.part === "whole"));
    if (d <= NEAR && better) best = { d, path };
  }
  return best ? placeOf(best.path.target, best.path.objectId) : EMPTY_PLACE;
}

/**
 * The places of the child's strokes in the board log after the first `seen` ink events, and how many ink events the log
 * holds (the next `seen`). An eraser stroke, and a stroke that is the same as one before it, are not new drawing: they
 * move the count on and name no place. (The voice pen draws no erasers; a later undo or clear may.) Null when the log
 * has no ink event after the first `seen`.
 */
export function childInkPlaces(snapshot: BoardSnapshot, seen: number): { count: number; places: string[] } | null {
  const ink = snapshot.events.flatMap((e) => (e.kind === "ink" ? [e] : []));
  if (ink.length <= seen) return null;
  const scene = restoreScene(snapshot);
  const paths = scene ? boardPaths(scene) : [];
  const before = new Set(ink.slice(0, seen).map((e) => JSON.stringify(e.stroke)));
  const places: string[] = [];
  for (const e of ink.slice(seen)) {
    const key = JSON.stringify(e.stroke);
    if (e.stroke.erase || e.stroke.pts.length === 0 || before.has(key)) continue;
    before.add(key);
    const place = placeNear(e.stroke, e.page, e.boardWidth, paths);
    if (!places.includes(place)) places.push(place);
  }
  return { count: ink.length, places: places.slice(0, MAX_PLACES) };
}

/** The brief's line about the child's ink since Maya's last turn, or null when they drew nothing new. */
export function childInkNote(places: readonly string[] | undefined): string | null {
  if (!places?.length) return null;
  return `The child drew on the board near: ${places.join("; ")}. You cannot read their drawing; ask them to say it.`;
}
