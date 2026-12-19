import type { BookItem, Face, FaceToken, FlowToken, Ink, PageModel } from "../contract";
import { canonicalJson } from "../hash";
import type { StoryBank } from "./types";

const BASE_PAIRS: ReadonlyArray<readonly [ca: string, us: string]> = [
  ["centre", "center"], ["colour", "color"], ["favourite", "favorite"], ["neighbour", "neighbor"],
  ["flavour", "flavor"], ["honour", "honor"], ["harbour", "harbor"], ["behaviour", "behavior"],
  ["odour", "odor"], ["rumour", "rumor"], ["grey", "gray"], ["savour", "savor"],
];
const DOUBLED_PAIRS: ReadonlyArray<readonly [ca: string, us: string]> = [
  ["labelled", "labeled"], ["labelling", "labeling"], ["travelled", "traveled"], ["travelling", "traveling"],
  ["traveller", "traveler"], ["travellers", "travelers"], ["cancelled", "canceled"], ["cancelling", "canceling"],
  ["modelled", "modeled"], ["modelling", "modeling"], ["levelled", "leveled"], ["fuelled", "fueled"],
  ["jewellery", "jewelry"], ["savoury", "savory"],
];
const ENDINGS = ["", "s", "ed", "ing", "ful", "less"];
const MEASURES = ["metre", "litre"];
const PREFIXES = ["", "centi", "milli", "kilo", "deci"];

export type SpellingConvention = "CA" | "US";

function conventionPairs(): Array<readonly [string, string]> {
  const pairs: Array<readonly [string, string]> = [...DOUBLED_PAIRS];
  for (const [ca, us] of BASE_PAIRS) for (const ending of ENDINGS) pairs.push([ca + ending, us + ending]);
  for (const measure of MEASURES) {
    const us = measure.replace(/re$/, "er");
    for (const prefix of PREFIXES) for (const ending of ["", "s"]) pairs.push([prefix + measure + ending, prefix + us + ending]);
  }
  return pairs;
}

export const REGIONAL_PAIRS: ReadonlyArray<readonly [ca: string, us: string]> = conventionPairs();
const CA_FORMS = new Set(REGIONAL_PAIRS.map(([ca]) => ca));
const US_FORMS = new Set(REGIONAL_PAIRS.map(([, us]) => us));

export function packConvention(bank: StoryBank, region: string): SpellingConvention | null {
  const pack = bank.packs.get(region);
  if (!pack) return null;
  const values = Object.values(pack.spelling).map(value => value.toLowerCase());
  const us = values.some(value => US_FORMS.has(value) && !CA_FORMS.has(value));
  const ca = values.some(value => CA_FORMS.has(value) && !US_FORMS.has(value));
  return us === ca ? null : us ? "US" : "CA";
}

export function regionalWording(bank: StoryBank, region: string): ReadonlyMap<string, string> {
  const target = bank.packs.get(region);
  const wording = new Map<string, string>();
  if (!target) return wording;
  const convention = packConvention(bank, region);
  if (convention) for (const [ca, us] of REGIONAL_PAIRS) {
    if (convention === "US") wording.set(ca, us);
    else wording.set(us, ca);
  }
  for (const other of bank.packs.values()) {
    if (other === target) continue;
    for (const [key, expected] of Object.entries(target.spelling)) {
      const source = other.spelling[key];
      if (source && source !== expected) for (const ending of ENDINGS) wording.set(source + ending, expected + ending);
    }
  }
  return wording;
}

const WORD = /\p{L}+/gu;

function withCase(word: string, spelling: string): string {
  if (word.length > 1 && word === word.toUpperCase()) return spelling.toUpperCase();
  return word[0] === word[0].toUpperCase() ? spelling[0].toUpperCase() + spelling.slice(1) : spelling;
}

export function regionalizeText(text: string, wording: ReadonlyMap<string, string>): string {
  if (wording.size === 0) return text;
  return text.replace(WORD, word => {
    const expected = wording.get(word.toLowerCase());
    return expected ? withCase(word, expected) : word;
  });
}

export function regionalWordingHits(text: string, wording: ReadonlyMap<string, string>) {
  return Array.from(text.matchAll(WORD)).flatMap(([word]) => {
    const expected = wording.get(word.toLowerCase());
    return expected ? [{ word, expected: withCase(word, expected) }] : [];
  });
}

const CA_SOURCE = new Map(REGIONAL_PAIRS.map(([ca, us]) => [us, ca]));

export const sourceSpelling = (text: string): string => regionalizeText(text, CA_SOURCE);
export const sourceSpellingInk = (marks: readonly Ink[]): Ink[] => marks.map(mark => ink(mark, CA_SOURCE));

function token(flow: FlowToken, wording: ReadonlyMap<string, string>): FlowToken {
  if (flow.kind !== "word") return flow;
  const pieces = flow.pieces.map(piece => regionalizeText(piece, wording));
  return pieces.every((piece, i) => piece === flow.pieces[i]) ? flow : { ...flow, pieces };
}

function ink(mark: Ink, wording: ReadonlyMap<string, string>): Ink {
  if (mark.kind === "text") {
    const text = regionalizeText(mark.text, wording);
    return text === mark.text ? mark : { ...mark, text };
  }
  if (mark.kind === "flow") {
    const tokens = mark.tokens.map(flow => token(flow, wording));
    return tokens.every((flow, i) => flow === mark.tokens[i]) ? mark : { ...mark, tokens };
  }
  return mark;
}

export function regionalizePage(page: PageModel, wording: ReadonlyMap<string, string>): PageModel {
  if (wording.size === 0) return page;
  const topicTitle = regionalizeText(page.topicTitle, wording);
  const instruction = regionalizeText(page.instruction, wording);
  const regions = page.regions.map(region => {
    const marks = region.ink.map(mark => ink(mark, wording));
    return marks.every((mark, i) => mark === region.ink[i]) ? region : { ...region, ink: marks };
  });
  const same = topicTitle === page.topicTitle && instruction === page.instruction && regions.every((region, i) => region === page.regions[i]);
  return same ? page : { ...page, topicTitle, instruction, regions };
}

function faceToken(face: FaceToken, wording: ReadonlyMap<string, string>): FaceToken {
  if (!("text" in face)) return face;
  const text = regionalizeText(face.text, wording);
  return text === face.text ? face : { text };
}

export function regionalizeFace(face: Face, wording: ReadonlyMap<string, string>): Face {
  if (wording.size === 0) return face;
  const local = (text: string) => regionalizeText(text, wording);
  switch (face.kind) {
    case "story": return { ...face, tokens: face.tokens.map(flow => token(flow, wording)), ...(face.unit === undefined ? {} : { unit: local(face.unit) }) };
    case "fields": return { ...face, prompt: local(face.prompt), rows: face.rows.map(row => ({ ...row, label: local(row.label) })) };
    case "figure": return { ...face, prompt: local(face.prompt), figure: { ...face.figure, parts: face.figure.parts.map(local), totalLabel: local(face.figure.totalLabel) } };
    case "equation": case "sequence": return { ...face, tokens: face.tokens.map(t => faceToken(t, wording)) };
    case "bracket": return { ...face, above: face.above.map(t => faceToken(t, wording)) };
    default: return face;
  }
}

export function regionalizeItem(item: BookItem, wording: ReadonlyMap<string, string>): BookItem {
  if (wording.size === 0) return item;
  const face = regionalizeFace(item.face, wording);
  return canonicalJson(face) === canonicalJson(item.face) ? item : { ...item, face };
}
