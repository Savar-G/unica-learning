export const plainText = (text: string) => text.replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/\s+/g, " ").trim();

export const sentencesIn = (text: string): string[] => plainText(text).split(/(?<=[.!?])\s+(?=[A-Z0-9])/).filter(Boolean);

export function finalQuestion(text: string): string | null {
  const t = plainText(text);
  if (!t.endsWith("?") || t.indexOf("?") !== t.length - 1) return null;
  return sentencesIn(t).at(-1)!.slice(0, -1).trim().toLowerCase();
}

const CHANGES_ASK = String.raw`(?:doubled?|doubles|half|halves|halved|twice|triple[ds]?|thrice|times|each|every|per|first|start|started|begin|began|sold|sells?|sell|gave|gives?|given|give|away|more|fewer|less|left|spent|spends?|spend|lost|loses?|lose|ate|eats?|eat|used|uses?|use|bought|buys?|buy|got|gets?|get|before|after|ago|groups?|shares?|shared|split|did|does|do|is|are|was|were|has|have|had|in|of|that|than|there|altogether|total|all)`;
export const WORD = String.raw`(?!${CHANGES_ASK}\b)[a-z']+`;
export const THING = String.raw`(${WORD}(?: ${WORD})?)`;
export const WHO = String.raw`((?:(?:the|her|his|their|a) )?${WORD})`;

const GROUP_WORDS = new Set(["box", "pack", "bag", "bin", "jar", "bus", "basket", "tray", "row", "group", "team", "shelf", "shelve", "crate", "plate", "level", "day", "week", "month", "year", "bundle", "carton"]);

export function countedInText(text: string, thing: string): boolean {
  const stem = thing.replace(/(?:es|s)$/, "");
  const escaped = stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(String.raw`\b\d+ (?:[a-z]+ )?${escaped}(?:e?s)?\b`, "i").test(plainText(text));
}

export function isGroup(thing: string): boolean {
  const last = thing.split(" ").at(-1)!;
  return [last, last.replace(/s$/, ""), last.replace(/es$/, "")].some((w) => GROUP_WORDS.has(w));
}

export const clausesIn = (text: string): string[] => plainText(text).toLowerCase().split(/[.?!,;]|\s+(?:and|then)\s+/).map((c) => c.trim()).filter(Boolean);

export function clauseWith(text: string, n: number): string | null {
  const found = clausesIn(text).filter((c) => new RegExp(String.raw`(?<![\d.])${n}(?![\d.])`).test(c));
  return found.length === 1 ? found[0] : null;
}
