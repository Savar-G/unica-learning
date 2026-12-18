type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value);
const isWhole = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value);

export type LimitField =
  | { name: string; kind: "range"; min: number; max: number }
  | { name: string; kind: "numbers"; values: number[] }
  | { name: string; kind: "words"; values: string[] }
  | { name: string; kind: "word"; value: string }
  | { name: string; kind: "number"; value: number }
  | { name: string; kind: "json"; value: string };

export function limitFields(limits: unknown): LimitField[] {
  if (!isRec(limits)) return [{ name: "", kind: "json", value: JSON.stringify(limits, null, 2) }];
  return Object.entries(limits).map(([name, value]): LimitField => {
    if (isRec(value) && Object.keys(value).length === 2 && isWhole(value.min) && isWhole(value.max)) return { name, kind: "range", min: value.min, max: value.max };
    if (Array.isArray(value) && value.length > 0 && value.every(isWhole)) return { name, kind: "numbers", values: value };
    if (Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === "string")) return { name, kind: "words", values: value as string[] };
    if (typeof value === "string") return { name, kind: "word", value };
    if (isWhole(value)) return { name, kind: "number", value };
    return { name, kind: "json", value: JSON.stringify(value, null, 2) };
  });
}

export type FieldText = { name: string; kind: LimitField["kind"]; text: string; max?: string };

export function fieldText(field: LimitField): FieldText {
  switch (field.kind) {
    case "range": return { name: field.name, kind: field.kind, text: String(field.min), max: String(field.max) };
    case "numbers": return { name: field.name, kind: field.kind, text: field.values.join(", ") };
    case "words": return { name: field.name, kind: field.kind, text: field.values.join(", ") };
    case "number": return { name: field.name, kind: field.kind, text: String(field.value) };
    default: return { name: field.name, kind: field.kind, text: field.value };
  }
}

export const typedNumber = (text: string): number | string => (/^-?\d+(\.\d+)?$/.test(text.trim()) ? Number(text.trim()) : text);
const listOf = (text: string): string[] => text.split(",").map((part) => part.trim()).filter((part) => part !== "");

export function limitsFromFields(fields: readonly FieldText[]): { ok: true; limits: unknown } | { ok: false; problem: string } {
  if (fields.length === 1 && fields[0].name === "" && fields[0].kind === "json") return parseJson("The limits", fields[0].text, (value) => ({ ok: true, limits: value }));
  const limits: Rec = {};
  for (const field of fields) {
    switch (field.kind) {
      case "range": limits[field.name] = { min: typedNumber(field.text), max: typedNumber(field.max ?? "") }; break;
      case "numbers": limits[field.name] = listOf(field.text).map(typedNumber); break;
      case "words": limits[field.name] = listOf(field.text); break;
      case "word": limits[field.name] = field.text.trim(); break;
      case "number": limits[field.name] = typedNumber(field.text); break;
      default: {
        const read = parseJson(`The limit ${field.name}`, field.text, (value) => ({ ok: true as const, value }));
        if (!read.ok) return read;
        limits[field.name] = read.value;
      }
    }
  }
  return { ok: true, limits };
}

function parseJson<T>(what: string, text: string, done: (value: unknown) => T): T | { ok: false; problem: string } {
  try {
    return done(JSON.parse(text));
  } catch {
    return { ok: false, problem: `${what} is not valid JSON.` };
  }
}

export interface EditPhrasing { id: string; text: string }

export const phrasingsFromLines = (lines: readonly EditPhrasing[]): unknown[] =>
  lines.map(({ id, text }) => ({ id, tokens: text.split(/\s+/).filter((word) => word !== "").map((word) => ({ word })) }));
