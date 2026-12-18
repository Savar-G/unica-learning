import { markingRegions, type RegionQuestion } from "@/lib/scan-marking-regions";
import { DRAWING_REGION } from "@/lib/workbook-v2/line-graph";

export function cropRegions(question: RegionQuestion, v2: boolean) {
  if (!v2) return markingRegions(question);
  const { package: item, regions } = question;
  if (!item || !regions) return [];
  const answers = regions.filter(region => region.kind !== DRAWING_REGION);
  const boxes = answers.flatMap(({ id, kind, box, reach }) => kind === "box" && box ? [{ id, kind: "box" as const, box, reach }] : []);
  if (boxes.length !== answers.length) return [];
  if (boxes.every(box => box.reach !== undefined)) return boxes;
  const marking = new Map(markingRegions(question).map(region => [region.id, region]));
  return boxes.map(box => box.reach === undefined ? marking.get(box.id) ?? box : box);
}
