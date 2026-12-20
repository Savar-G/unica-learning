import { isWorkedStory, type AuthoredExample } from "../bank/authored-example";
import type { StoryBank } from "./types";

const WORD = /\p{L}+/gu;
const SPELLING_ENDINGS = ["", "s", "ed", "ing", "ful", "fully", "less"];

function withCase(word: string, spelling: string): string {
  if (word === word.toUpperCase()) return spelling.toUpperCase();
  return word[0] === word[0].toUpperCase() ? spelling[0].toUpperCase() + spelling.slice(1) : spelling;
}

const CA_GROUPING = new Map([["parenthesis", "bracket"], ["parentheses", "brackets"]]);
const US_GROUPING = new Map([["bracket", "parenthesis"], ["brackets", "parentheses"]]);
const NO_GROUPING = new Map<string, string>();

export function groupingTerms(code: string, region: string | undefined): ReadonlyMap<string, string> {
  if (!code.startsWith("6-")) return NO_GROUPING;
  return region === "CA" ? CA_GROUPING : region === "US" ? US_GROUPING : NO_GROUPING;
}

export function regionalSpellings(bank: StoryBank, region: string): ReadonlyMap<string, string> {
  const target = bank.packs.get(region);
  const spellings = new Map<string, string>();
  if (!target) return spellings;
  for (const other of bank.packs.values()) {
    if (other === target) continue;
    for (const [key, expected] of Object.entries(target.spelling)) {
      const source = other.spelling[key];
      if (source && source !== expected) for (const ending of SPELLING_ENDINGS) spellings.set(source + ending, expected + ending);
    }
    for (const [key, expected] of Object.entries(target.units)) {
      const source = other.units[key];
      if (!source || (key !== source.one && key !== expected.one)) continue;
      if (source.one !== expected.one) spellings.set(source.one, expected.one);
      if (source.many !== expected.many) spellings.set(source.many, expected.many);
    }
  }
  return spellings;
}

export function regionalSpellingHits(text: string, spellings: ReadonlyMap<string, string>) {
  return Array.from(text.matchAll(WORD)).flatMap(([word]) => {
    const expected = spellings.get(word.toLowerCase());
    return expected ? [{ word, expected: withCase(word, expected) }] : [];
  });
}

export function regionalizeText(text: string, spellings: ReadonlyMap<string, string>): string {
  return text.replace(WORD, word => {
    const expected = spellings.get(word.toLowerCase());
    return expected ? withCase(word, expected) : word;
  });
}

export function regionalizeExample(example: AuthoredExample, spellings: ReadonlyMap<string, string>): AuthoredExample {
  if (spellings.size === 0) return example;
  const local = (text: string) => regionalizeText(text, spellings);
  const { bracketDivision, barModel, storyPrompt } = example;
  return {
    ...example,
    equation: local(example.equation),
    explanation: local(example.explanation),
    ...(isWorkedStory(example) && { story: local(example.story), result: local(example.result) }),
    ...(storyPrompt && { storyPrompt: storyPrompt.map(token => ({ ...token, pieces: token.pieces.map(local) })) }),
    ...(bracketDivision && { bracketDivision: { ...bracketDivision, lines: bracketDivision.lines.map(local) } }),
    ...(barModel && { barModel: { parts: barModel.parts.map(local), total: local(barModel.total) } }),
  };
}
