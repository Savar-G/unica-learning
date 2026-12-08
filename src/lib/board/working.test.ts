import { describe, expect, it } from "vitest";
import { addChildInk, applyBatch, boardPaths, boardTargets, createScene, sameTarget, type ApplyResult, type Scene, type Target } from "@/lib/board";

// UNI-392's two primitives: lines of working with their equals signs in one column, and the cancellation slash. These
// tests use only the public API.

let tx = 0;
const run = (scene: Scene, ...commands: unknown[]): ApplyResult => applyBatch(scene, { transactionId: `w${++tx}`, commands });
function ok(scene: Scene, ...commands: unknown[]): Scene {
  const r = run(scene, ...commands);
  if (!r.ok) throw new Error(`refused: ${r.refusal.code}: ${r.refusal.reason}`);
  return r.scene;
}
const refusal = (scene: Scene, ...commands: unknown[]) => {
  const r = run(scene, ...commands);
  return r.ok ? null : r.refusal.code;
};
const line = (k: number): Target => ({ objectId: "eq", part: "row", rowId: `line${k}` });
const working = (text: string, extra: Record<string, unknown> = {}) => ({ op: "working", id: "eq", text, place: { region: "main" }, ...extra });
const put = (target: Target, value?: string) => ({ op: "put", target, ...(value === undefined ? {} : { value }) });
const info = (scene: Scene, target: Target) => boardTargets(scene).find((t) => sameTarget(t.target, target))!;
/** The x of the "=" glyph's strokes on a line. */
const equalsX = (scene: Scene, k: number) => {
  const pts = boardPaths(scene).filter((p) => p.glyph === "=" && p.target !== null && sameTarget(p.target, line(k))).flatMap((p) => p.pts.map(([x]) => x));
  return (Math.min(...pts) + Math.max(...pts)) / 2;
};

describe("lines of working", () => {
  it("writes each next line under the one before, with the equals signs in one column", () => {
    let scene = ok(createScene(), working("3 × (4 + 2) = 3 × 6"));
    scene = ok(scene, put(line(2), "= 18"));
    scene = ok(scene, put(line(3), "3 × 6 = 18"));
    expect(info(scene, line(1)).value).toBe("3 × (4 + 2) = 3 × 6");
    expect(info(scene, line(2)).value).toBe("= 18");
    expect(equalsX(scene, 2)).toBeCloseTo(equalsX(scene, 1), 6);
    expect(equalsX(scene, 3)).toBeCloseTo(equalsX(scene, 1), 6);
    const top = (k: number) => Math.min(...boardPaths(scene).filter((p) => p.target !== null && sameTarget(p.target, line(k))).flatMap((p) => p.pts.map(([, y]) => y)));
    expect(top(2)).toBeGreaterThan(top(1));
    expect(top(3)).toBeGreaterThan(top(2));
  });

  it("goes one line at a time, never writes a line twice, and has only its reserved rows", () => {
    const scene = ok(createScene(), working("12 + 9 = 21", { rows: 2 }));
    expect(info(scene, line(2)).writable).toBe(true);
    expect(refusal(scene, put(line(3), "= 21"))).toBe("unknown_target");
    const two = ok(scene, put(line(2), "= 21"));
    expect(refusal(two, put(line(2), "= 21"))).toBe("already_written");
    const four = ok(createScene(), working("12 + 9 = 21"));
    expect(refusal(four, put(line(3), "= 21"))).toBe("not_allowed");
  });

  it("refuses a line with no \"=\" or two, one wider than the column allows, and a put with no text", () => {
    expect(refusal(createScene(), working("12 + 9"))).toBe("invalid_command");
    expect(refusal(createScene(), working("1 = 1 = 1"))).toBe("invalid_command");
    expect(refusal(createScene(), working("x = 5", { rows: 9 }))).toBe("invalid_command");
    const scene = ok(createScene(), working("x + 1 = 5"));
    expect(refusal(scene, put(line(2), "x + 1 + 0 = 5"))).toBe("no_room");
    expect(refusal(scene, put(line(2)))).toBe("invalid_command");
    expect(refusal(scene, put(line(2), "x = 4"))).toBeNull();
  });

  it("\"rows\" belongs to lines of working only: a place chart with it is refused, as before", () => {
    expect(refusal(createScene(), { op: "place_chart", id: "pc", number: "48", place: { region: "main" } })).toBeNull();
    expect(refusal(createScene(), { op: "place_chart", id: "pc", number: "48", rows: 2, place: { region: "main" } })).toBe("invalid_command");
  });

  it("never writes over the child's ink", () => {
    let scene = ok(createScene(), working("20 − 5 = 15"));
    const pts = boardPaths(scene).flatMap((p) => p.pts);
    // Where line 2's "=" goes: under line 1's, one row (1/24 of the board) down.
    const [x, y] = [equalsX(scene, 1), Math.max(...pts.map(([, py]) => py)) + 0.02];
    scene = addChildInk(scene, { page: 1, stroke: { erase: false, w: 3, pts: [[x, y], [x + 0.08, y + 0.01]] }, boardWidth: 800 }).scene;
    expect(refusal(scene, put(line(2), "15 = 15"))).toBe("protected_ink");
  });
});

describe("the cancellation slash", () => {
  const fraction = { op: "fraction", id: "f", numerator: "6", denominator: "8", place: { region: "main" } };
  const cancel = (part: string, id = `c-${part}`) => ({ op: "mark", id, target: { objectId: "f", part }, style: "cancel" });

  it("crosses a fraction part with one slash past its edges, in red", () => {
    const scene = ok(createScene(), fraction, cancel("numerator"), cancel("denominator"));
    const slashes = boardPaths(scene).filter((p) => p.kind === "slash");
    expect(slashes).toHaveLength(2);
    expect(slashes.every((p) => p.ink === "red" && p.pts.length === 2 && p.layer === "annotation")).toBe(true);
    const numerator = boardPaths(scene).filter((p) => p.objectId === "f" && p.target !== null && sameTarget(p.target, { objectId: "f", part: "numerator" }));
    const [s] = slashes.filter((p) => p.objectId === "c-numerator");
    expect(Math.min(...s.pts.map(([x]) => x))).toBeLessThan(Math.min(...numerator.flatMap((p) => p.pts.map(([x]) => x))));
    expect(s.pts[0][1]).toBeGreaterThan(s.pts[1][1]);
  });

  it("is refused on an unknown target and over the child's ink", () => {
    const scene = ok(createScene(), fraction);
    expect(refusal(scene, { op: "mark", id: "c", target: { objectId: "nope", part: "whole" }, style: "cancel" })).toBe("unknown_target");
    const pts = boardPaths(scene).flatMap((p) => p.pts);
    const [x, y] = [Math.max(...pts.map(([px]) => px)) + 0.004, Math.min(...pts.map(([, py]) => py)) - 0.004];
    const inked = addChildInk(scene, { page: 1, stroke: { erase: false, w: 3, pts: [[x, y], [x + 0.002, y - 0.002]] }, boardWidth: 800 }).scene;
    expect(refusal(inked, cancel("whole"))).toBe("protected_ink");
  });
});
