import { greatestCommonDivisor, isWorkingMath, WORKING_MATH, WORKING_MIXED, isMixedWorking, tokenText, type BookItem, type FlowToken } from "../contract";
import { expressionFace } from "../shapes/fraction";
import { decimalPlaceName } from "../shapes/expression-shapes";
import { TEMPLATES } from "./templates";
import type { PlannedSheet } from "./build-pages";
import { referenceAlignedSheets } from "./reference-label-gap";
import { rewriteTerms } from "./fraction-rewrite-place";
import { workingAnswerBox } from "./stacked-working";
import { worksheetMinus } from "./worksheet-math-ink";

const quantity = /^\d+(?:\.\d+|(?: \d+)?[/⁄]\d+)?$/;
const measurementUnit = /^(?:m|cm|km|L|mL|kg|g|lit(?:re|er)s?|(?:centi|kilo)?met(?:re|er)s?)[,.?!;:]?$/i;

function keepMeasurementTogether(tokens: FlowToken[]): FlowToken[] {
  return tokens.map((token, index) => {
    const previous = tokens[index - 1];
    const spaced = token.notation ? token : { ...token, pieces: token.pieces.map(piece =>
      piece.replace(/(?<=\d) (?=\d+[/⁄]\d+)/g, "  ")) };
    if (previous && !previous.notation && !token.notation && quantity.test(tokenText(previous)) && measurementUnit.test(tokenText(token))) {
      return { ...spaced, keepWithPrevious: true };
    }
    return spaced;
  });
}

function levelSixItem(item: BookItem): BookItem {
  const { face } = item;
  if (face.kind === "story") return { ...item, face: { ...face, tokens: keepMeasurementTogether(face.tokens) } };
  if (face.kind === "column" && face.sign === "-") return { ...item, face: { ...face, sign: "−" } };
  if (face.kind !== "equation") return item;
  const tokens = face.tokens.map(token => "text" in token ? { ...token, text: worksheetMinus(token.text) } : token);
  return { ...item, face: { ...face, tokens } };
}

const GROUP_DIRECTIONS: Readonly<Record<string, string>> = {
  "frac.to-mixed": "Write a mixed or whole number",
  "frac.to-improper": "Write an improper fraction",
  "frac.reduce": "Simplify",
  "frac.reduce-once": "Divide top and bottom by one common factor",
  "mul.column-two-digit": "Multiply",
  "decimal.to-fraction": "Write a fraction or mixed number",
  "decimal.place-name": "Name the last digit’s place",
  "decimal.expression": "Calculate and simplify",
  "lcm.pair": "Find the LCM",
  "lcm.three": "Find the LCM",
  "frac.rewrite-three": "Fill in the numerators",
  "frac.expression": "Add and simplify",
};

function groupInstruction(items: readonly BookItem[], split: boolean): string | undefined {
  const conversion = items.some(({ shape }) => shape === "frac.to-mixed" || shape === "frac.to-improper")
    || (items.some(({ shape }) => shape === "decimal.to-fraction") && items.some(({ shape }) => shape !== "decimal.to-fraction"));
  if (!conversion && !split) return;
  const mixedInputs = items.filter(item => item.shape === "frac.to-mixed")
    .map(item => item.question as { top: number; bottom: number });
  const simplifyMixed = mixedInputs.some(({ top, bottom }) => greatestCommonDivisor(top, bottom) > 1 && top % bottom !== 0);
  const mixedForm = mixedInputs.some(({ top, bottom }) => top % bottom === 0) ? "mixed or whole form" : "mixed form";
  const groups: { first: number; last: number; direction: string }[] = [];
  for (const { number, shape } of items) {
    const direction = shape === "frac.to-mixed" && simplifyMixed ? `Simplify, then use ${mixedForm}` : GROUP_DIRECTIONS[shape];
    if (!direction) return;
    const previous = groups.at(-1);
    if (previous?.direction === direction) previous.last = number;
    else groups.push({ first: number, last: number, direction });
  }
  if (groups.length === 1) {
    if (mixedInputs.length === items.length && mixedInputs.every(({ top, bottom }) => top % bottom === 0)) {
      return "Write each improper fraction as a whole number.";
    }
    return groups[0].direction + ".";
  }
  return groups.map(({ first, last, direction }) => {
    let text = direction[0].toLowerCase() + direction.slice(1);
    if (direction === GROUP_DIRECTIONS["frac.reduce-once"]) text = "divide top and bottom once";
    if (groups.length > 2 && direction === GROUP_DIRECTIONS["frac.to-mixed"]) text = "use mixed or whole form";
    const range = first === last ? String(first) : first + "–" + last;
    return `${range} ${text}.`;
  }).join(" ");
}

function workingInstruction(original: string, items: readonly BookItem[]): string {
  if (items.length > 0 && items.every(item => item.shape === "eq.fraction-inverse")) {
    const given = items.filter(item => item.face.kind === "equation" &&
      item.face.tokens.some(token => "text" in token && token.text.includes("Work out")));
    if (given.length === items.length) return "Put in the given x. Work out the value.";
    if (given.length > 0) return "Find each missing value.";
    return "Find x. Check it in the equation.";
  }
  if (items.length > 0 && items.every(item => item.shape === "decimal.from-fraction")) {
    return "Write each answer as a decimal.";
  }
  return groupInstruction(items, original === "Follow the direction for each group." || original === "Convert or simplify as shown.") ?? original;
}

export function levelSixPages(sheets: readonly PlannedSheet[]): PlannedSheet[] {
  return referenceAlignedSheets(sheets).map(entry => {
    const { sheet, items } = entry;
    const face = (side: "front" | "back") => {
      const planned = sheet[side];
      const own = items.filter(item => item.side === side);
      const inlineDecimals = own.some(item => item.shape === "decimal.stack") && own.some(item => item.shape === "decimal.from-fraction") &&
        own.every(item => item.shape === "decimal.stack" || item.shape === "decimal.from-fraction");
      const onSide = own.map(item => {
        if (item.shape === "decimal.place-name") {
          const { expression } = item.question as { expression: string };
          return { ...item, face: { kind: "equation" as const, tokens: [{ text: expression }, { text: "→" }, { blank: "answer" }] } };
        }
        if (inlineDecimals && item.face.kind === "column") {
          return levelSixItem({ ...item, face: expressionFace(`${item.face.top} ${item.face.sign} ${item.face.bottom}`) });
        }
        return levelSixItem(item);
      });
      const base = inlineDecimals ? { ...TEMPLATES.get(WORKING_MATH)!, leftAnchored: true as const } : planned.template;
      const { id } = base;
      const instruction = inlineDecimals ? "Write each answer as a decimal." : workingInstruction(planned.instruction, onSide);
      const namePlace = onSide.some(item => item.shape === "decimal.place-name");
      const stacked = isWorkingMath(id) || isMixedWorking(id);
      const kinds = new Set(onSide.map(item => item.face.kind === "column" ? "column"
        : rewriteTerms(item.face)?.length === 3 ? "rewrite" : "equation"));
      const balance = !planned.note && (id === WORKING_MIXED && kinds.size > 1 || namePlace || inlineDecimals);
      const columnMultiplication = sheet.topic.code === "6-1" && onSide.some(item => item.shape === "mul.column-two-digit");
      const template = {
        ...base,
        preserveTitleGap: true as const,
        ...(columnMultiplication && { partialProducts: planned.authoredExample ? "started" as const : "independent" as const }),
        ...(onSide.some(item => item.shape === "eq.fraction-inverse") && { mathItalicX: true as const }),
        ...(stacked && { stackedWorking: workingAnswerBox(onSide.filter(item => item.face.kind === "equation" && item.answer.parts.length === 1)) }),
        ...(balance && { equalWorkingGaps: true as const }),
        ...(isMixedWorking(id) && kinds.size > 1 && kinds.has("column") && { singleColumnMixed: true as const }),
      };
      const { authoredExample } = planned;
      const decimal = authoredExample?.equation.split(" = ")[0];
      const placeName = namePlace && decimal ? decimalPlaceName.solveAgain([`${decimal}=□`])?.answer.parts[0].value : undefined;
      const example = authoredExample && {
        ...authoredExample, bottomClearance: true as const, trueMinus: true as const, tightBrackets: true as const,
        ...(template.mathItalicX && { mathItalicX: true as const }),
        ...(decimal && placeName && { placeName: { decimal, name: placeName } }),
      };
      return { plan: { ...planned, instruction, template, ...(example && { authoredExample: example }),
        ...(balance && { rowFit: "balanced" as const }) }, items: onSide };
    };
    const front = face("front"), back = face("back");
    return { ...entry, items: [...front.items, ...back.items], sheet: { ...sheet, front: front.plan, back: back.plan } };
  });
}
