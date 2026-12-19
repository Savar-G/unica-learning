import { EXAMPLE_WORKING_MIXED, WORKING_MIXED, type Face, type Side } from "../contract";
import { ROWS_BOTTOM } from "./beside-frame";
import { TRIPLE_REWRITE_TEMPLATE, rewriteTerms } from "./fraction-rewrite-place";
import { frame } from "./page-frame";
import type { ColumnPlace, ItemPlace, PageTemplate, TokenPlace } from "./template-types";
import { exampleBox, movedDown } from "./variants";

export function mixedWorkingPlaces(samples: readonly ItemPlace[], faces: readonly Face[], singleColumn = false, top = 90): ItemPlace[] {
  const columns = samples.filter((place): place is ColumnPlace => "topCells" in place);
  const triple = samples.find(place => "rewrite" in place);
  const arithmetic = samples.find(place => "forms" in place);
  if (columns.length !== 2 || !triple || !arithmetic?.work) throw new Error("Mixed worksheet places are incomplete");

  const rows: ItemPlace[][] = [];
  for (let i = 0; i < faces.length; i++) {
    const face = faces[i];
    if (face.kind === "column") {
      if (!singleColumn && faces[i + 1]?.kind === "column") {
        rows.push(columns);
        i++;
      } else rows.push(columns.slice(0, 1));
    } else rows.push([rewriteTerms(face)?.length === 3 ? triple : arithmetic]);
  }
  const heights = rows.map(([first]) => "topCells" in first ? first.slot.h : "rewrite" in first ? 80 : 86);
  const extra = (ROWS_BOTTOM - top - heights.reduce((sum, height) => sum + height, 0)) / rows.length;
  let y = top;
  return rows.flatMap((row, index) => {
    const height = heights[index] + extra;
    const placed = row.map(place => {
      const moved = movedDown(place, y - place.slot.y);
      const slot = { ...moved.slot, h: height };
      if ("work" in moved && moved.work) return { ...moved, slot, work: { ...moved.work, h: y + height - moved.work.y } };
      return { ...moved, slot };
    });
    y += height;
    return placed;
  });
}

export function mixedWorkingTemplate(columns: PageTemplate<ColumnPlace>, layouts: readonly PageTemplate[], arithmetic: PageTemplate<TokenPlace>, withSolution = false): PageTemplate {
  const triples = layouts.find(layout => layout.id === TRIPLE_REWRITE_TEMPLATE);
  if (!triples) throw new Error("Missing three-fraction rewrite worksheet");
  const side = (s: Side) => {
    const places = [...columns.sides[s].places.slice(0, 2), ...triples.sides[s].places.slice(2, 4), ...arithmetic.sides[s].places.slice(4)];
    return { frame: frame(s), places, ...(withSolution && { example: exampleBox(s, "fraction") }) };
  };
  return {
    id: withSolution ? EXAMPLE_WORKING_MIXED : WORKING_MIXED, faces: ["column", "equation"], sides: { front: side("front"), back: side("back") },
    holds: { ...arithmetic.holds, "places in its line": 15, "digit places": 5, "characters in a stack answer": 7 },
  };
}
