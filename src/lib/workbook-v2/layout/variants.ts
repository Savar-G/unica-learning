import { CONTENT_WIDTH, contentLeft, isExampleTemplate, OPEN_TEMPLATE_SUFFIX, PRINT_RULES, type Rect, type Side } from "../contract";
import { deepFrozen } from "./copies";
import type { ItemPlace, PageTemplate, TemplateSide } from "./templates";

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

export const DENSE_FRACTION_PANEL_HEIGHT = 47;
/** The panel of a worked story: two lines of story, its method, then the sum with its answer sentence. */
export const STORY_PANEL_HEIGHT = 99;
const PANEL_HEIGHTS = { fact: 57, fraction: 67, "dense-fraction": DENSE_FRACTION_PANEL_HEIGHT, story: STORY_PANEL_HEIGHT } as const;
export type CompactPanel = keyof typeof PANEL_HEIGHTS;

export function exampleBox(side: Side, compact?: CompactPanel): Rect {
  const edge = PRINT_RULES.example.outline;
  return { x: contentLeft(side) + edge / 2, y: compact ? 88 : PRINT_RULES.example.top, w: CONTENT_WIDTH - edge, h: compact ? PANEL_HEIGHTS[compact] : PRINT_RULES.example.h };
}

export function withExample<P extends ItemPlace>(base: PageTemplate<P>, id: string): PageTemplate<P> {
  if (!isExampleTemplate(id)) throw new Error(`the example sheet "${id}" must have an id that says it is one`);
  const side = (s: Side): TemplateSide<P> => {
    const { frame, places } = base.sides[s];
    const example = exampleBox(s);
    const kept = places.filter((p) => p.slot.y >= example.y + example.h + PRINT_RULES.frame.gap);
    const parted = kept.map((p) => (("forms" in p || "fields" in p) && p.rule && !kept.some((o) => o !== p && near(o.slot.x, p.slot.x) && o.slot.y < p.slot.y) ? { ...p, rule: null } : p));
    return { frame, places: parted, example, noteSpan: { x: example.x, w: example.w } };
  };
  return deepFrozen({ ...base, id, sides: { front: side("front"), back: side("back") } });
}

export const openVariant = <P extends ItemPlace>(base: PageTemplate<P>): PageTemplate<P> => deepFrozen({ ...base, id: `${base.id}${OPEN_TEMPLATE_SUFFIX}`, open: true });

export function movedDown<T>(value: T, dy: number): T {
  if (Array.isArray(value)) return value.map((v) => movedDown(v, dy)) as T;
  if (value === null || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  if (typeof record.x === "number" && typeof record.y === "number" && typeof record.w === "number" && typeof record.h === "number") return { ...record, y: record.y + dy } as T;
  return Object.fromEntries(Object.entries(record).map(([k, v]) => [k, movedDown(v, dy)])) as T;
}
