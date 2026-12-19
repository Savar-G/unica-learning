import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { setItems } from "@/lib/workbook-v2/bank/set-questions";
import { planPages } from "@/lib/workbook-v2/build/build-book";
import { auditLevelSix, blockingLevelSixHits, type LevelSixReview, type PrintedFace } from "@/lib/workbook-v2/checks/level-six-rules";
import { levelSixPages } from "@/lib/workbook-v2/layout/level-six-pages";
import { bindSheet } from "@/lib/workbook-v2/themes/sheets";
import { SHAPES } from "@/lib/workbook-v2/shapes";

const [bank, pdfFacts, region, ladderFile, reviewFile] = process.argv.slice(2);
assert(region === "CA" || region === "US");
const admitted = validateSnapshot(JSON.parse(readFileSync(bank, "utf8")));
if (!admitted.ok) throw new Error(admitted.problems.join("\n"));
const { snapshot } = admitted;
const printed: PrintedFace[] = JSON.parse(readFileSync(pdfFacts, "utf8"));
const entries = (JSON.parse(readFileSync(ladderFile, "utf8")) as { lines: { unicaPage: number; step: string }[] }).lines;
const ladder = new Map(entries.map(row => [row.unicaPage, row.step]));
assert.equal(ladder.size, 400);
assert.equal(printed.length, 400);
const known = [...snapshot.sheets.values()].sort((a,b) => a.firstPage - b.firstPage);
const prepared = known.map(raw => {
  const sheet = bindSheet(raw, snapshot.stories!, { region, interest: "default", localizeSolutions: true });
  const qr = { front: `https://unicalearning.com/synthetic-${sheet.id}-front`, back: `https://unicalearning.com/synthetic-${sheet.id}-back` };
  return { sheet, items: setItems(sheet, 1)!, attempt: 1, levelName: "6", startsDay: true, qr };
});
const sheets = levelSixPages(prepared);
const items = sheets.flatMap(sheet => sheet.items);
const plan = planPages(sheets, SHAPES);
if (!plan.ok) throw new Error(plan.problems.join("\n"));
assert.equal(plan.pages.length, 400);
const faces = plan.pages.map(model => {
  assert.equal(printed[model.page - 1].page, model.page);
  assert(ladder.has(model.page));
  const example = sheets.find(({ sheet }) => sheet.id === model.sheetId)?.sheet[model.side].authoredExample;
  const solution = example?.placeName ? `${example.placeName.decimal} → ${example.placeName.name}` : example?.equation;
  return { model, items: items.filter(item => item.sheetId === model.sheetId && item.side === model.side),
    printed: printed[model.page - 1], ladder: ladder.get(model.page),
    solution };
});
const result = auditLevelSix(faces, region, snapshot.stories ?? undefined);
assert.equal(result.equalsGaps.rasterRows, result.equalsGaps.measuredRows, "Every mapped equals-to-box gap must have a 300 dpi ink measurement");
const reviews: LevelSixReview[] = reviewFile === undefined ? [] : JSON.parse(readFileSync(reviewFile, "utf8"));
const blocking = blockingLevelSixHits(result.hits, reviews);
console.log(JSON.stringify({ region, canonicalHash: admitted.hash, faces: faces.length, items: items.length, ...result,
  blocking, reviews: reviews.filter(review => review.region === region) }, null, 2));
process.exitCode = blocking.length ? 1 : 0;
