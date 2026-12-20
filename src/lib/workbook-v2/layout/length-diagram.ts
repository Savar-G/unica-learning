import type { Ink, Rect } from "../contract";
import { notationText, type Notation } from "../notation";
import { PRINTED_ROLES as ROLE } from "../type-roles";
import { roleTextWidth } from "./text-width";

type Point = readonly [number, number];
type Segment = readonly [Point, Point];
export interface LengthDiagram {
  segments: readonly Segment[];
  labels: readonly { at: Point; text: string }[];
}

export const diagramLabel = (at: Point, edge: string, value: number | string) => ({
  at, text: edge + " = " + value,
});

export function diagramInk(area: Rect, diagram: LengthDiagram): Ink[] {
  const ink: Ink[] = [];
  for (const [[x1, y1], [x2, y2]] of diagram.segments) {
    const slices = x1 === x2 || y1 === y2 ? 1 : Math.ceil(Math.abs(x2 - x1) / 0.6);
    for (let i = 0; i < slices; i++) {
      const x = x1 + (x2 - x1) * i / slices;
      const y = y1 + (y2 - y1) * i / slices;
      const nextX = x1 + (x2 - x1) * (i + 1) / slices;
      const nextY = y1 + (y2 - y1) * (i + 1) / slices;
      ink.push({ kind: "fill", rect: {
        x: area.x + Math.min(x, nextX), y: area.y + Math.min(y, nextY),
        w: Math.max(1, Math.abs(nextX - x)), h: Math.max(1, Math.abs(nextY - y)),
      }, color: "black" });
    }
  }
  for (const { at: [x, y], text } of diagram.labels) {
    const radical = /^([A-Z])([A-Z]) = √([1-9]\d*)$/.exec(text);
    const w = Math.max(text.includes(" = ") ? 62 : 14, roleTextWidth(text, ROLE.graphNumber));
    const h = radical ? 14 : 11;
    const rect = { x: area.x + x + (84 - w) / 2, y: area.y + y + (11 - h) / 2, w, h };
    if (radical) {
      const [, from, to, digits] = radical;
      const notation: Notation = { kind: "row", items: [
        { kind: "var", name: from }, { kind: "var", name: to }, { kind: "sign", sign: "=" },
        { kind: "root", index: null, radicand: { kind: "num", text: digits } },
      ] };
      ink.push({ kind: "math", rect, role: ROLE.graphNumber, notation, align: "center" });
    } else ink.push({ kind: "text", rect, role: ROLE.graphNumber, text, align: "center" });
  }
  return ink;
}

export function diagramValues(ink: readonly Ink[]): Map<string, string> {
  return new Map(ink.flatMap(mark => {
    const text = mark.kind === "text" ? mark.text : mark.kind === "math" ? notationText(mark.notation) : "";
    const match = /^([A-Z] ?[A-Z]) = (.+)$/.exec(text);
    return match ? [[match[1].replace(" ", ""), match[2].replace(/^√\((\d+)\)$/, "√$1")]] : [];
  }));
}
