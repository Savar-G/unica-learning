import type { PageModel, RegionRole } from "../../contract";
import { LEVEL_SIX_EQUALS_CLEARANCE } from "../../layout/worksheet-math-ink";
import { groupingTerms, regionalSpellingHits } from "../../themes/regional-spelling";
import { VARIABLE_X } from "../../layout/math-variable-ink";
import { fixedProjectionRegionalSpelling } from "../fixed-projection-answer-leaks";
import { numbers, readableFace, valueKey } from "./numbers";
import type { Bounds, PrintedFace, Region, Report, RuleFace } from "./types";

const ROW_GAP_SPREAD = 2;
const INSTRUCTION_GAP = 6;
const PANEL_CLEARANCE = 4;
// External (approved Level 5 print control): a single mixed-number space measures 3.25 pt.
const STORY_MIXED_NUMBER_GAP = 3;
const center = (bounds: Bounds) => (bounds[1] + bounds[3]) / 2;
const contains = (bounds: Bounds, x: number, y: number) =>
  x >= bounds[0] - 0.5 && x <= bounds[2] + 0.5 && y >= bounds[1] - 0.5 && y <= bounds[3] + 0.5;

function printedLabels(printed: PrintedFace) {
  return printed.lines.flatMap(line => {
    const label = /^\((\d+)\)/.exec(line.text.trim());
    if (!label) return [];
    const span = line.spans?.find(part => /^\(\d+\)/.test(part.text.trim()));
    const bounds = span?.bounds ?? line.bounds;
    return [{ number: Number(label[1]), x: bounds[0], y: center(bounds) }];
  });
}

function pitches(positions: number[]) {
  const sorted = positions.sort((a, b) => a - b);
  return sorted.slice(1).map((y, i) => y - sorted[i]);
}

const spread = (values: number[]) => values.length ? Math.max(...values) - Math.min(...values) : 0;

export function printedAnswerGaps(model: PageModel, printed: PrintedFace) {
  const answers = model.regions.filter(region => region.role === "answer" && region.ink.some(ink => ink.kind === "outline"));
  const boxes = printed.outlines.filter(({ bounds: [x, , right, top], stroke }) => stroke > 0 &&
    answers.some(({ rect }) => Math.abs(rect.x - x) < 0.25 && Math.abs(rect.w - (right - x)) < 0.25 &&
      rect.h > 0 && top > rect.y - 40));
  const labels = printedLabels(printed);
  return printed.equals.flatMap(equals => {
    if (equals.baseline > 710) return [];
    const box = boxes.filter(({ bounds }) => bounds[0] >= equals.x && contains(bounds, bounds[0], equals.baseline))
      .sort((a, b) => a.bounds[0] - b.bounds[0])[0];
    if (!box) return [];
    const [left] = box.bounds;
    if (printed.lines.some(line => line.bounds[0] > equals.advanceRight + 0.5 && line.bounds[0] < left - 0.5 &&
      equals.baseline >= line.bounds[1] && equals.baseline <= line.bounds[3] && /[\d\p{L}]/u.test(line.text))) return [];
    const label = labels.filter(row => row.x < equals.x && Math.abs(row.y - equals.baseline) < 23)
      .sort((a, b) => b.x - a.x)[0];
    const minimum = LEVEL_SIX_EQUALS_CLEARANCE;
    const gap = left - box.stroke / 2 - (equals.inkRight ?? equals.advanceRight);
    return [{ question: label?.number, gap, minimum, centerGap: left - equals.advanceRight, measuredInk: equals.inkRight !== undefined }];
  });
}

function checkPartialProductRows(model: PageModel, items: RuleFace["items"], report: Report) {
  if (model.topicCode !== "6-1") return;
  const started = model.regions.some(region => region.role === "example");
  for (const item of items) {
    if (item.shape !== "mul.column-two-digit" || item.face.kind !== "column") continue;
    const own = (role: RegionRole) => model.regions.filter(region => region.item === item.id && region.role === role);
    const [question] = own("question");
    const [answer] = own("answer");
    const guides = own("guide");
    const rules = (question?.ink ?? []).filter(mark => mark.kind === "fill");
    const [operands] = rules;
    const lines = (guides[0]?.ink ?? []).filter(mark => mark.kind === "fill").sort((a, b) => a.rect.y - b.rect.y);
    const [ones, tens] = lines;
    const aligned = (mark: { rect: { x: number; w: number } }) => question !== undefined &&
      Math.abs(mark.rect.x - question.rect.x) <= 0.01 && Math.abs(mark.rect.w - question.rect.w) <= 0.01;
    if (!question || !answer || guides.length !== 1 || rules.length !== 1 || lines.length !== 2 || !operands || !ones || !tens ||
        ![operands, ones, tens].every(aligned) ||
        (answer.rect.y < tens.rect.y + tens.rect.h - 0.01 && answer.rect.x < question.rect.x + question.rect.w)) {
      report("R6", "column-partial-product-rows", "Both partial-product lines must align below the operands and clear the boxed answer", item.number);
      continue;
    }
    const digitHeight = Math.max(...question.ink.filter(mark => mark.kind === "text").map(mark => mark.rect.h));
    const bands = [[operands, ones], [ones, tens]].map(([above, below]) => below.rect.y - above.rect.y - above.rect.h);
    if (bands.some(band => band < digitHeight - 0.01)) {
      report("R6", "column-writing-row-height", `Writing rows ${bands.map(band => band.toFixed(2)).join(", ")} pt are shorter than the ${digitHeight.toFixed(2)} pt printed digits`, item.number);
    }
    const touching = guides[0].ink.some(mark => mark.kind === "text" &&
      (mark.rect.y <= operands.rect.y + operands.rect.h || mark.rect.y + mark.rect.h >= ones.rect.y));
    if (touching) report("R6", "column-partial-product-cue-touches", "The shown partial product must sit clear of both of its lines", item.number);
    const cue = guides[0].ink.flatMap(mark => mark.kind === "text" && mark.rect.y >= operands.rect.y &&
      mark.rect.y + mark.rect.h <= ones.rect.y + 0.01 ? [mark.text] : []).join("");
    const stray = guides[0].ink.some(mark => mark.kind !== "fill" && !(mark.kind === "text" && mark.rect.y + mark.rect.h <= ones.rect.y + 0.01));
    const expected = String(Number(item.face.top) * Number(item.face.bottom.at(-1)));
    if (stray || (started ? cue !== expected : cue !== "")) {
      report("R6", "column-partial-product-cue", started ? "The first line must show the ones partial product" :
        "Independent practice leaves both partial products for the child", item.number);
    }
  }
}

export function checkLayout(face: RuleFace, report: Report) {
  const { model, items, printed } = face;
  checkPartialProductRows(model, items, report);
  const shapes = new Set(items.map(item => item.face.kind));
  const slots = model.regions.filter(region => region.role === "slot");
  const rowTops = new Set(slots.map(slot => slot.rect.y));
  if (shapes.has("column") && shapes.has("equation") && rowTops.size < slots.length) {
    report("R6", "mixed-column-and-rows", "The side switches between single-column and paired slots");
  }
  const instruction = printed.lines.filter(line => line.text.normalize("NFKC").replace(/\s+/g, " ").trim() === model.instruction.trim());
  const first = printed.lines.find(line => /^\(1\)(?:\s|$)/.test(line.text.trim()));
  if (first && instruction.length) {
    const gap = first.bounds[1] - Math.max(...instruction.map(line => line.bounds[3]));
    if (gap < INSTRUCTION_GAP) report("R6", "instruction-to-first-question", `${gap.toFixed(2)} pt, proposed minimum ${INSTRUCTION_GAP} pt`);
  }
  const numbered = printedLabels(printed);
  if (numbered.length >= 3 && numbered.every(label => Math.abs(label.x - numbered[0].x) < 3)) {
    const planned = pitches(model.regions.filter(region => region.role === "label").map(region => region.rect.y));
    const actual = pitches(numbered.map(label => label.y));
    if (spread(planned) <= ROW_GAP_SPREAD && spread(actual) > ROW_GAP_SPREAD) {
      report("R6", "printed-row-pitch-spread", `Printed question pitches ${actual.map(value => value.toFixed(2)).join(", ")} pt`);
    }
  }
  const answerRegions = model.regions.filter(region => region.role === "answer");
  const lefts = [...new Set(slots.map(region => region.rect.x))];
  for (const left of lefts) {
    const rows = slots.filter(region => region.rect.x === left).sort((a, b) => a.rect.y - b.rect.y);
    const gaps = rows.slice(1).map((row, i) => row.rect.y - rows[i].rect.y - rows[i].rect.h);
    if (gaps.length >= 2 && Math.max(...gaps) - Math.min(...gaps) > ROW_GAP_SPREAD) {
      report("R6", "row-gap-spread", `Model gaps ${gaps.map(gap => gap.toFixed(2)).join(", ")} pt`);
      break;
    }
  }
  const placeItems = items.filter(item => item.answer.parts.some(part => part.kind === "place-name"));
  if (placeItems.length) {
    const ids = new Set(placeItems.map(item => item.id));
    const boxes = answerRegions.filter(region => region.item && ids.has(region.item));
    for (const line of printed.lines.filter(line => /Place of last digit/i.test(line.text))) {
      const nextEquals = printed.equals.find(mark => mark.baseline > line.bounds[3] + 2 && mark.baseline < line.bounds[3] + 35);
      if (nextEquals) {
        report("R6", "place-name-prompt-fold", "Place-name prompt ends above the equals and answer rail");
        break;
      }
    }
    const widths = boxes.map(box => box.rect.w);
    if (widths.length > 1 && Math.max(...widths) - Math.min(...widths) > 0.25) {
      report("R6", "place-name-box-width", `Widths ${[...new Set(widths.map(x => x.toFixed(2)))].join(", ")} pt`);
    }
    const rails = boxes.map(box => box.rect.x);
    if (rails.length > 1 && Math.max(...rails) - Math.min(...rails) > 0.25) {
      report("R6", "place-name-rail", `Answer left edges ${[...new Set(rails.map(x => x.toFixed(2)))].join(", ")} pt`);
    }
    for (const box of boxes) {
      const question = model.regions.find(region => region.role === "question" && box.item === region.item);
      if (question && box.rect.y >= question.rect.y + question.rect.h - 0.01) {
        report("R6", "place-name-box-off-line", "Place-name answer starts below its question");
      }
      if (question && printed.equals.some(mark => mark.x >= question.rect.x && mark.x < box.rect.x &&
          mark.baseline >= question.rect.y && mark.baseline <= question.rect.y + question.rect.h)) {
        report("R7", "place-name-equals", "A place name is a label. Use the same arrow as the Solution.",
          placeItems.find(item => item.id === box.item)?.number);
      }
    }
    if (face.solution && /=.+\+/.test(face.solution) || model.regions.filter(region => region.role === "example").some(region => region.ink.some(mark =>
      mark.kind === "text" && /expanded form|=.+\+/.test(mark.text)))) {
      report("R6", "place-name-solution-form", "Solution shows expanded form for place-name answers");
    }
  }
  for (const { question, gap, minimum, centerGap, measuredInk } of printedAnswerGaps(model, printed)) {
    if (gap < minimum - 0.03) report("R6", "equals-box-clearance",
      `${gap.toFixed(2)} pt from equals ${measuredInk ? "ink" : "advance"} to near edge of outline; ${centerGap.toFixed(2)} pt from advance to stroke centre; minimum ${minimum.toFixed(2)} pt`, question);
  }
  for (const panel of printed.outlines) {
    const [left, top, right, bottom] = panel.bounds;
    if (right - left < model.size.w * 0.55 || top > 200) continue;
    const lines = printed.lines.filter(line => contains(panel.bounds, line.bounds[0], center(line.bounds)));
    const heading = lines.find(line => /^Solution\s*$/i.test(line.text.trim()));
    if (!heading) continue;
    const body = lines.filter(line => line !== heading);
    const explanation = body.filter(line => /[a-z]{3}/i.test(line.text));
    if (!explanation.length) continue;
    const gap = bottom - panel.stroke / 2 - Math.max(...explanation.map(line => line.bounds[3]));
    const topPadding = Math.min(...body.map(line => line.bounds[1])) - top - panel.stroke / 2;
    const minimum = Math.max(PANEL_CLEARANCE, topPadding);
    if (gap < minimum - 0.1) report("R6", "solution-border-clearance", `Explanation leaves ${gap.toFixed(2)} pt below; worked body starts ${topPadding.toFixed(2)} pt below the outline`);
  }
}

export function checkInstructions(face: RuleFace, report: Report) {
  const { model, items, printed } = face;
  const instruction = model.instruction;
  const solution = model.regions.some(region => region.role === "example");
  const groupPlaceholder = /follow the direction for each group\./i;
  const groupDirections = /(?:^|[.\n])\s*\d+(?:[–-]\d+)?\s+(?:find|fill|add|multiply|simplify|divide|use|write|name|calculate)\b/i;
  const printedText = printed.lines.map(line => line.text).join("\n");
  if ((groupPlaceholder.test(instruction) || groupPlaceholder.test(printedText)) &&
      !groupDirections.test(printedText || instruction)) {
    report("R7", "missing-group-directions", "The instruction refers to groups without printing their directions.");
  }
  if (/\bas shown\b/i.test(instruction) && !solution) report("R7", "missing-shown-example", instruction);
  if (/\blcm\b/.test(instruction)) report("R7", "lowercase-lcm", instruction);
  if (/\breduce once\b|otherwise, find x/i.test(instruction)) report("R7", "ambiguous-direction", instruction);
  if (/\bsimplifying improper fractions\b/i.test(face.ladder ?? "") && !/\bsimpl\w*/i.test(instruction)) {
    report("R7", "missing-simplification-direction", instruction);
  }
  const startedShare = /\bwhole amount\s*×\s*(\d+\/\d+)\s*=/i.exec(instruction)?.[1];
  if (startedShare) for (const item of items) {
    const values = numbers(readableFace(item.face)).map(valueKey);
    if (!values.includes(valueKey(startedShare))) report("R7", "started-share-mismatch", `Instruction gives ${startedShare} for a different share`, item.number);
  }
  const conversion = items.length > 0 && items.some(item => item.shape === "decimal.from-fraction" || item.shape === "decimal.to-fraction");
  if (conversion && !/\bconvert\b|\b(?:as|write) (?:a |an )?(?:decimal|fraction)/i.test(instruction)) {
    report("R7", "conversion-direction", instruction);
  }
  for (const region of model.regions) {
    if (region.role !== "instruction" && region.role !== "question" && region.role !== "example") continue;
    const number = items.find(item => item.id === region.item)?.number;
    const upright = region.ink.some(ink => ink.kind === "text" ? VARIABLE_X.test(ink.text)
      : ink.kind === "flow" && ink.tokens.some(token => !token.notation && VARIABLE_X.test(token.pieces.join(""))));
    if (upright) report(region.role === "example" ? "R2" : "R7",
      "upright-variable-x", `The ${region.role} prints x as text`, number);
    const { x, y, w, h } = region.rect;
    const bounds: Bounds = [x, y, x + w, y + h];
    if (printed.lines.some(line => line.spans?.some(span =>
      VARIABLE_X.test(span.text) &&
      contains(bounds, span.bounds[0], center(span.bounds))))) {
      if (!upright || region.role !== "example") report(region.role === "example" ? "R2" : "R7",
        "pdf-upright-variable-x", `The PDF prints upright x in the ${region.role}`, number);
    }
  }
  const mathItems = new Set(items.filter(item => item.face.kind !== "story").map(item => item.id));
  const mathAreas = model.regions.filter(region => region.role === "instruction" || region.role === "example" ||
    region.role === "question" && region.item !== null && mathItems.has(region.item));
  for (const line of printed.lines) {
    if (!/(?:\d|\))\s*-\s*(?:\d|\(|x\b)|^\s*-\s*\d/.test(line.text)) continue;
    const [left, , right] = line.bounds;
    const y = center(line.bounds);
    const area = mathAreas.find(({ rect }) =>
      y >= rect.y - 0.5 && y <= rect.y + rect.h + 0.5 && left < rect.x + rect.w && right > rect.x);
    if (!area) continue;
    report("R7", "printed-hyphen-subtraction", `PDF extracts a hyphen in ${line.text.trim()}`,
      items.find(item => item.id === area.item)?.number);
  }
}

export function checkPrintedStories(face: RuleFace, report: Report) {
  const storyIds = new Set(face.items.filter(item => item.face.kind === "story").map(item => item.id));
  const boxes = face.model.regions.filter(region => region.role === "slot" && region.item && storyIds.has(region.item));
  for (const slot of boxes) {
    const { rect } = slot;
    const lines = face.printed.lines.filter(line => contains(
      [rect.x, rect.y, rect.x + rect.w, rect.y + rect.h], line.bounds[0], center(line.bounds),
    )).sort((a, b) => center(a.bounds) - center(b.bounds) || a.bounds[0] - b.bounds[0]);
    for (const line of lines) {
      const [x] = line.bounds;
      for (const { text, gap } of line.mixedNumbers ?? []) {
        if (gap < STORY_MIXED_NUMBER_GAP - 0.05) report("R5", "printed-story-mixed-number-gap",
          `“${text}” leaves ${gap.toFixed(2)} pt after the whole number; minimum ${STORY_MIXED_NUMBER_GAP} pt`,
          face.items.find(item => item.id === slot.item)?.number);
      }
      const continuation = /^(?:m|cm|km|L|mL|kg|g|lit(?:re|er)s?|met(?:re|er)s?)(?:[,.?]|\s|$)/i.test(line.text.trim());
      const startsLine = !face.printed.lines.some(other => other.bounds[2] <= x + 0.2 &&
        x - other.bounds[2] < 12 && Math.abs(center(other.bounds) - center(line.bounds)) < 3);
      const answerLabel = face.model.regions.some(region => region.role === "answer" && x >= region.rect.x && Math.abs(center(line.bounds) - center([region.rect.x, region.rect.y, region.rect.x + region.rect.w, region.rect.y + region.rect.h])) < 16);
      const previous = lines.findLast(other => center(other.bounds) < center(line.bounds) - 3);
      const endsWithAmount = previous && /(?:^|\s)\d+(?:[.,]\d+|[/⁄]\d+)?\s*$/.test(previous.text);
      if (continuation && startsLine && !answerLabel && endsWithAmount) {
        report("R5", "isolated-unit-line", line.text, face.items.find(item => item.id === slot.item)?.number);
      }
      if (/\s+,/.test(line.text)) report("R5", "space-before-comma-print", line.text);
    }
  }
}

const SPELLING_PAIRS = [
  ["litre", "liter"], ["metre", "meter"], ["centimetre", "centimeter"],
  ["kilometre", "kilometer"], ["millilitre", "milliliter"], ["centre", "center"],
  ["colour", "color"], ["colourful", "colorful"], ["favourite", "favorite"],
  ["flavour", "flavor"], ["neighbour", "neighbor"], ["neighbourhood", "neighborhood"], ["honour", "honor"],
  ["behaviour", "behavior"], ["humour", "humor"], ["harbour", "harbor"], ["labour", "labor"],
  ["odour", "odor"], ["vapour", "vapor"], ["theatre", "theater"], ["fibre", "fiber"],
  ["mould", "mold"], ["moulding", "molding"], ["moulded", "molded"], ["jewellery", "jewelry"],
  ["modelling", "modeling"], ["modelled", "modeled"], ["travelling", "traveling"],
  ["travelled", "traveled"], ["traveller", "traveler"], ["labelled", "labeled"],
  ["labelling", "labeling"], ["cancelled", "canceled"], ["cancelling", "canceling"],
  ["signalled", "signaled"], ["signalling", "signaling"], ["levelled", "leveled"], ["levelling", "leveling"],
  ["organise", "organize"], ["organised", "organized"], ["organising", "organizing"],
  ["organisation", "organization"], ["recognise", "recognize"], ["recognised", "recognized"],
  ["recognising", "recognizing"], ["realise", "realize"], ["realised", "realized"],
  ["realising", "realizing"], ["analyse", "analyze"], ["analysed", "analyzed"],
  ["analysing", "analyzing"], ["catalogue", "catalog"], ["grey", "gray"],
];

function printedSpellingMap(source: number, target: number): ReadonlyMap<string, string> {
  return new Map(SPELLING_PAIRS.flatMap(pair => [[pair[source], pair[target]], [pair[source] + "s", pair[target] + "s"]]));
}

const PRINT_SPELLINGS = { CA: printedSpellingMap(1, 0), US: printedSpellingMap(0, 1) };

export function checkSpelling(face: RuleFace, region: Region, report: Report) {
  if (!face.printed.lines.length) {
    for (const { word, expected, text } of fixedProjectionRegionalSpelling([face.model], PRINT_SPELLINGS[region])) {
      report("R8", "regional-spelling", `“${word}” in ${text.trim()} (use “${expected}”)`);
    }
  }
  for (const line of face.printed.lines) {
    for (const { word, expected } of regionalSpellingHits(line.text, PRINT_SPELLINGS[region])) {
      report("R8", "regional-spelling", `“${word}” in ${line.text.trim()} (use “${expected}”)`);
    }
  }
  const terms = groupingTerms(face.model.topicCode, region);
  const text = new Set([face.model.topicTitle, face.model.instruction, face.solution ?? "",
    ...face.printed.lines.map(line => line.text),
    ...face.items.map(item => readableFace(item.face)),
    ...face.model.regions.flatMap(area => area.ink.flatMap(ink => ink.kind === "text" ? [ink.text] : []))]);
  for (const line of text) for (const { word, expected } of regionalSpellingHits(line, terms)) {
    report("R8", "regional-grouping-term", `“${word}” in ${line.trim()} (use “${expected}”)`);
  }
}
