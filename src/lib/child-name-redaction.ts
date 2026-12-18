const PLAIN_LETTERS: Record<string, string> = { ß: "ss", ẞ: "ss", æ: "ae", Æ: "ae", œ: "oe", Œ: "oe", ø: "o", Ø: "o", ł: "l", Ł: "l", đ: "d", Đ: "d", ð: "d", Ð: "d", þ: "th", Þ: "th", ı: "i" };

export function foldWord(s: string): string {
  return s
    .replace(/[ßẞæÆœŒøØłŁđĐðÐþÞı]/g, (c) => PLAIN_LETTERS[c] ?? c)
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
}

const INVISIBLE = /[\p{Cf}\u{FE00}-\u{FE0F}\u{E0100}-\u{E01EF}]/gu;

function plainText(s: string): string {
  return s
    .replace(INVISIBLE, "")
    .normalize("NFC")
    .replace(/[\p{L}\p{M}]+/gu, (run) => run.normalize("NFKC").replace(INVISIBLE, ""));
}

const UNSPACED_SCRIPTS = "\\p{scx=Han}\\p{scx=Hiragana}\\p{scx=Katakana}\\p{scx=Hangul}\\p{scx=Thai}\\p{scx=Lao}\\p{scx=Khmer}\\p{scx=Myanmar}\\p{scx=Tibetan}";
const UNSPACED_LETTER = `(?:(?=[\\p{L}\\p{M}])[${UNSPACED_SCRIPTS}])`;
const IS_UNSPACED = new RegExp(UNSPACED_LETTER, "u");
const SPACED_RUN = `(?:(?!${UNSPACED_LETTER})[\\p{L}\\p{M}])+`;
const LETTER_RUN = new RegExp(SPACED_RUN, "gu");
const NAME_RUN = new RegExp(`${UNSPACED_LETTER}(?:${UNSPACED_LETTER}|\\p{M})*|${SPACED_RUN}`, "gu");
const SPELLED = new RegExp(`(?<![\\p{L}\\p{M}])${SPACED_RUN.replace("+", "")}(?:[\\s.\\-_]+(?:(?!${UNSPACED_LETTER})\\p{L}\\p{M}*))+(?![\\p{L}\\p{M}])`, "gu");
const UNIT = /\P{M}\p{M}*|\p{M}+/gu;

export function hideName(text: string, childName: string | readonly string[], token: string): string {
  const plain = plainText(text);
  const all = (typeof childName === "string" ? [childName] : childName).flatMap((n) => nameParts(plainText(n)));
  const parts = all.filter((p, i) => all.findIndex((q) => q.folded === p.folded && q.unspaced === p.unspaced) === i);
  const spaced = parts.filter((p) => !p.unspaced).map((p) => p.folded);
  const unspaced = parts.filter((p) => p.unspaced).map((p) => p.folded);
  const spelled = spaced.length === 0 ? plain : plain.replace(SPELLED, (run) => {
    const letters = foldWord(run.replace(/[^\p{L}\p{M}]/gu, ""));
    return spaced.includes(letters) ? token : run;
  });
  const words = spaced.length === 0 ? plain : spelled.replace(LETTER_RUN, (run) => {
    const word = foldWord(run);
    return spaced.some((p) => word === p || (word.startsWith(p) && isNameTail(word.slice(p.length), p))) ? token : run;
  });
  if (unspaced.length === 0) return words;
  const names = [...unspaced].sort((a, b) => b.length - a.length).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return words.replace(new RegExp(`(?:${names.join("|")})(?!\\p{M})`, "giu"), token);
}

function nameParts(childName: string): { folded: string; unspaced: boolean }[] {
  const all = (childName.match(NAME_RUN) ?? []).map((run) => {
    const unspaced = IS_UNSPACED.test(run);
    return { folded: unspaced ? run.toLowerCase() : foldWord(run), unspaced, letters: (run.match(UNIT) ?? []).length };
  }).filter((p) => p.folded);
  const long = all.filter((p) => p.letters >= 2);
  const seen = new Set<string>();
  return (long.length ? long : all).filter((p) => !seen.has(p.folded) && seen.add(p.folded)).map(({ folded, unspaced }) => ({ folded, unspaced }));
}

function isNameTail(rest: string, part: string): boolean {
  const last = [...part].at(-1);
  return last !== undefined && [...rest].length >= 2 && [...rest].every((c) => c === last);
}
