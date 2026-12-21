import type { Lesson } from "./lesson";

export const styles = ["pen", "objects", "adaptive"] as const;
export type Style = (typeof styles)[number];
export const isStyle = (v: unknown): v is Style => styles.some((s) => s === v);
export type Visual = "none" | "clear" | "ones" | "tens" | "exchange" | "dots" | "equation" | "jumps" | "objects";
export type Observation =
  | { kind: "ink"; count: number; touched?: number; zone: "left" | "middle" | "right" }
  | { kind: "jump" | "group"; value: number };

export function readObservation(v: unknown): Observation | null {
  if (!v || typeof v !== "object" || !("kind" in v)) return null;
  if (
    v.kind === "ink" &&
    "count" in v &&
    "zone" in v &&
    typeof v.count === "number" &&
    Number.isInteger(v.count) &&
    v.count >= 0 &&
    v.count <= 100 &&
    (v.zone === "left" || v.zone === "middle" || v.zone === "right")
  ) {
    const touched = "touched" in v ? v.touched : undefined;
    if (
      touched !== undefined &&
      (typeof touched !== "number" || !Number.isInteger(touched) || touched < 0 || touched > 19)
    )
      return null;
    return { kind: "ink", count: v.count, zone: v.zone, touched };
  }
  if (
    (v.kind === "jump" || v.kind === "group") &&
    "value" in v &&
    typeof v.value === "number" &&
    Number.isInteger(v.value) &&
    v.value >= 0 &&
    v.value <= 19
  )
    return { kind: v.kind, value: v.value };
  return null;
}
export function toolsFor(style: Style, s: Lesson): Visual[] {
  if (s.solved || s.quiet || s.spoken !== undefined) return [];
  const common: Visual[] = ["none", "clear", "ones", "tens", "exchange"];
  if (style !== "objects") common.push("dots", "equation", "jumps");
  if (style !== "pen") common.push("objects");
  return common;
}
export function surface(style: Style, s: Lesson, visual: Visual) {
  if (style === "objects") return "objects";
  if (visual === "jumps") return "jumps";
  if (style === "pen") return "pen";
  if (visual === "objects") return "objects";
  if (visual === "dots" || visual === "equation" || visual === "clear") return "pen";
  if (s.focus === "example") return "pen";
  if (s.slow || s.focus === "trade" || s.focus === "ones" || s.ones.length + s.tens.length > 0) return "objects";
  return "pen";
}
export function bridge(s: Lesson) {
  const start = (s.left % 10) + (s.add ? 0 : 10);
  const first = 10 - start;
  const second = (s.right % 10) * (s.add ? 1 : -1) - first;
  return { start, first, second, finish: 10 + second };
}
export function spokenVisual(words: string): Visual | undefined {
  const hits = words
    .toLowerCase()
    .match(
      /\b(?:number line|jump(?:s|ing)?|hop(?:s|ping)?|blocks|counters|dots|circles|equation|trade|bundle|exchange|ones|tens)\b/g,
    );
  const last = hits?.at(-1);
  if (!last) return;
  if (last === "tens" || last === "ones" || last === "equation") return last;
  if (last === "blocks" || last === "counters") return "objects";
  if (last === "dots" || last === "circles") return "dots";
  if (last === "trade" || last === "exchange" || last === "bundle") return "exchange";
  return "jumps";
}
