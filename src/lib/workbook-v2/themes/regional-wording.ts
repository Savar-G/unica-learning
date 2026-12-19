import type { BookItem, Face, FaceToken, FlowToken, Ink, PageModel } from "../contract";
import { canonicalJson } from "../hash";
import type { StoryBank } from "./types";

const FAMILIES: ReadonlyArray<readonly [ca: string, us: string, forms: readonly (readonly [string, string])[]]> = [
  ["centre", "center", [["s", "s"]]], ["centred", "centered", []], ["centring", "centering", []],
  ["colour", "color", [["s", "s"], ["ed", "ed"], ["ing", "ing"], ["ful", "ful"], ["less", "less"]]],
  ["favourite", "favorite", [["s", "s"]]], ["neighbour", "neighbor", [["s", "s"], ["hood", "hood"], ["hoods", "hoods"]]],
  ["flavour", "flavor", [["s", "s"], ["ed", "ed"]]], ["honour", "honor", [["s", "s"]]], ["harbour", "harbor", [["s", "s"]]],
  ["behaviour", "behavior", [["s", "s"]]], ["odour", "odor", [["s", "s"]]], ["rumour", "rumor", [["s", "s"]]],
  ["grey", "gray", [["s", "s"], ["ish", "ish"]]], ["savoury", "savory", []],
  ["labelled", "labeled", []], ["labelling", "labeling", []], ["travelled", "traveled", []], ["travelling", "traveling", []],
  ["traveller", "traveler", [["s", "s"]]], ["cancelled", "canceled", []], ["cancelling", "canceling", []],
  ["modelled", "modeled", []], ["modelling", "modeling", []], ["levelled", "leveled", []], ["fuelled", "fueled", []],
  ["jewellery", "jewelry", []],
];
const MEASURES = ["metre", "litre"];
const PREFIXES = ["", "centi", "milli", "kilo", "deci"];
const DEVICE_SPELLINGS = new Set(["meter", "meters"]);

export type SpellingConvention = "CA" | "US";

function conventionPairs(): Array<readonly [string, string]> {
  const pairs: Array<readonly [string, string]> = [];
  for (const [ca, us, forms] of FAMILIES) {
    pairs.push([ca, us]);
    for (const [caEnd, usEnd] of forms) pairs.push([ca + caEnd, us + usEnd]);
  }
  for (const measure of MEASURES) {
    const us = measure.replace(/re$/, "er");
    for (const prefix of PREFIXES) for (const ending of ["", "s"]) pairs.push([prefix + measure + ending, prefix + us + ending]);
  }
  return pairs;
}

export const REGIONAL_PAIRS: ReadonlyArray<readonly [ca: string, us: string]> = conventionPairs();
const CA_FORMS = new Set(REGIONAL_PAIRS.map(([ca]) => ca));
const US_FORMS = new Set(REGIONAL_PAIRS.map(([, us]) => us));

export interface MetricWord { token: string; plural: boolean }
function metricWords(): Map<string, MetricWord> {
  const words = new Map<string, MetricWord>();
  for (const measure of MEASURES) for (const prefix of PREFIXES) {
    const token = prefix + measure;
    for (const [ending, plural] of [["", false], ["s", true]] as const) {
      words.set(token + ending, { token, plural });
      words.set(prefix + measure.replace(/re$/, "er") + ending, { token, plural });
    }
  }
  return words;
}
export const METRIC_WORDS: ReadonlyMap<string, MetricWord> = metricWords();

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
    if (METRIC_WORDS.has(ca)) continue;
    if (convention === "US") wording.set(ca, us);
    else wording.set(us, ca);
  }
  for (const other of bank.packs.values()) {
    if (other === target) continue;
    for (const [key, expected] of Object.entries(target.spelling)) {
      const source = other.spelling[key];
      if (source && source !== expected) for (const ending of ["", "s"]) {
        if (!METRIC_WORDS.has(source + ending)) wording.set(source + ending, expected + ending);
      }
    }
  }
  for (const [word, { token, plural }] of METRIC_WORDS) {
    const forms = Object.hasOwn(target.units, token) ? target.units[token] : undefined;
    const spelled = forms && (plural ? forms.many : forms.one);
    if (spelled && spelled !== word) wording.set(word, spelled);
  }
  return wording;
}

export function missingUnitTokens(bank: StoryBank, region: string, page: PageModel): string[] {
  const units = bank.packs.get(region)?.units ?? {};
  const problems = new Set<string>();
  for (const text of pageTexts(page)) for (const match of text.matchAll(WORD)) {
    const lower = match[0].toLowerCase();
    const metric = METRIC_WORDS.get(lower);
    if (!metric) continue;
    if (DEVICE_SPELLINGS.has(lower) && !UNIT_BEFORE.test(text.slice(0, match.index)) && !UNIT_AFTER.test(text.slice(match.index + lower.length))) continue;
    const own = Object.hasOwn(units, metric.token) ? units[metric.token] : undefined;
    const spelled = own && (metric.plural ? own.many : own.one);
    if (spelled && lower === spelled.toLowerCase()) continue;
    problems.add(spelled
      ? `Page ${page.page} prints "${match[0]}", and region pack "${region}" spells units.${metric.token} as "${spelled}".`
      : `Page ${page.page} prints "${match[0]}", and region pack "${region}" has no units.${metric.token} token for it.`);
  }
  return [...problems];
}

const WORD = /\p{L}+/gu;
const UNIT_BEFORE = /(?:\d[\d.,/⁄]*|\b(?:square|cubic|per|a|one|each))\s*$/i;
const UNIT_AFTER = /^\s*(?:long|wide|tall|high|deep|away|apart|of|per|each)\b/i;

function withCase(word: string, spelling: string): string {
  if (word.length > 1 && word === word.toUpperCase()) return spelling.toUpperCase();
  return word[0] === word[0].toUpperCase() ? spelling[0].toUpperCase() + spelling.slice(1) : spelling;
}

function properName(text: string, word: string, at: number): boolean {
  if (word[0] !== word[0].toUpperCase() || word === word.toUpperCase()) return false;
  const before = text.slice(0, at).trimEnd();
  return before.length > 0 && !/[.?!:]["”’)]?$/.test(before);
}

function replacement(text: string, word: string, at: number, wording: ReadonlyMap<string, string>): string | undefined {
  const lower = word.toLowerCase();
  const expected = wording.get(lower);
  if (!expected || properName(text, word, at)) return undefined;
  if (DEVICE_SPELLINGS.has(lower) && !UNIT_BEFORE.test(text.slice(0, at)) && !UNIT_AFTER.test(text.slice(at + word.length))) return undefined;
  return withCase(word, expected);
}

export function regionalizeText(text: string, wording: ReadonlyMap<string, string>): string {
  if (wording.size === 0) return text;
  return text.replace(WORD, (word: string, at: number) => replacement(text, word, at, wording) ?? word);
}

export function regionalWordingHits(text: string, wording: ReadonlyMap<string, string>) {
  return Array.from(text.matchAll(WORD)).flatMap(match => {
    const expected = replacement(text, match[0], match.index, wording);
    return expected ? [{ word: match[0], expected }] : [];
  });
}

const CA_SOURCE = new Map(REGIONAL_PAIRS.map(([ca, us]) => [us, ca]));

export const sourceSpelling = (text: string): string => regionalizeText(text, CA_SOURCE);

export function sourceReader(wording: ReadonlyMap<string, string>): (text: string) => string {
  const back = new Map<string, string>();
  for (const [from, to] of wording) {
    const source = CA_FORMS.has(from) ? from : CA_SOURCE.get(from);
    if (source && to !== source && !back.has(to.toLowerCase())) back.set(to.toLowerCase(), source);
  }
  if (back.size === 0) return sourceSpelling;
  return (text: string) => sourceSpelling(regionalizeText(text, back));
}

function inkTexts(mark: Ink): string[] {
  if (mark.kind === "text") return [mark.text];
  if (mark.kind === "flow") return [mark.tokens.map(flow => flow.pieces.join("")).join(" ")];
  return [];
}

const pageTexts = (page: PageModel): string[] =>
  [page.topicTitle, page.instruction, ...page.regions.flatMap(region => region.ink.flatMap(inkTexts))];
export const sourceSpellingInk = (marks: readonly Ink[]): Ink[] => marks.map(mark => ink(mark, CA_SOURCE));
export const regionalizeInk = (marks: readonly Ink[], wording: ReadonlyMap<string, string>): Ink[] => marks.map(mark => ink(mark, wording));

function regionalizeTokens(flows: readonly FlowToken[], wording: ReadonlyMap<string, string>): FlowToken[] {
  const texts = flows.map(flow => flow.pieces.join(""));
  const full = texts.join(" ");
  let at = 0;
  return flows.map((flow, i) => {
    const start = at;
    at += texts[i].length + 1;
    if (flow.kind !== "word") return flow;
    let offset = start;
    const pieces = flow.pieces.map(piece => {
      const local = piece.replace(WORD, (word: string, inner: number) => replacement(full, word, offset + inner, wording) ?? word);
      offset += piece.length;
      return local;
    });
    return pieces.every((piece, j) => piece === flow.pieces[j]) ? flow : { ...flow, pieces };
  });
}

function ink(mark: Ink, wording: ReadonlyMap<string, string>): Ink {
  if (mark.kind === "text") {
    const text = regionalizeText(mark.text, wording);
    return text === mark.text ? mark : { ...mark, text };
  }
  if (mark.kind === "flow") {
    const tokens = regionalizeTokens(mark.tokens, wording);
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
    case "story": return { ...face, tokens: regionalizeTokens(face.tokens, wording), ...(face.unit === undefined ? {} : { unit: local(face.unit) }) };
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
