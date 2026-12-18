import { operationResult, sameValue, type Operation, type QuestionPackage } from "@/lib/question-package";
import { boxTemplate, withTopicOperation } from "./topic-package";

const FORM = /^A rectangle has length ([1-9]\d{0,3}) (mm|cm|m|km) and width ([1-9]\d{0,3}) \2, but only two sides are labelled\. What is its perimeter in \2\?$/;
const TEMPLATE = { answer: "2 * (l + w)", check: "w <= l" } as const;
const EXAMPLE = { length: 5, width: 3 } as const;

export function readPerimeter(text: string): { length: number; width: number; unit: string } | null {
  const m = FORM.exec(text.trim());
  if (!m) return null;
  return { length: Number(m[1]), width: Number(m[3]), unit: m[2] };
}

export const perimeterText = (length: number, width: number, unit: string) =>
  `A rectangle has length ${length} ${unit} and width ${width} ${unit}, but only two sides are labelled. What is its perimeter in ${unit}?`;

export const perimeterOperation = (length: number, width: number): Operation => ({ kind: "evaluate", operands: [`2 × (${length} + ${width})`] });

export function derivePerimeter(printed: QuestionPackage): QuestionPackage | null {
  if (printed.templateId !== "4.14-perimeter#3.1:bare") return null;
  const read = readPerimeter(printed.text);
  const box = boxTemplate(printed, "write-number");
  if (!read || !box) return null;
  const { source, key, values } = box;
  if (source.answer !== TEMPLATE.answer || source.check !== TEMPLATE.check || source.derived.length !== 0) return null;
  if (values.l !== read.length || values.w !== read.width || read.width > read.length) return null;
  if (read.width <= EXAMPLE.width || read.length <= EXAMPLE.length) return null;
  const operation = perimeterOperation(read.length, read.width);
  const sides = { type: "number" as const, value: read.length + read.width + read.length + read.width };
  if (!sameValue(sides, key) || !sameValue(operationResult(operation), sides)) return null;
  return withTopicOperation(printed, operation, sides, {
    text: perimeterText(EXAMPLE.length, EXAMPLE.width, read.unit),
    operation: perimeterOperation(EXAMPLE.length, EXAMPLE.width),
  });
}
