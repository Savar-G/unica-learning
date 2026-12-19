const ends = (s: string, i: number) => /[;:.!?\u2013\u2014]/.test(s[i]) || (s[i] === "," && !(/\d/.test(s[i - 1] ?? "") && /\d/.test(s[i + 1] ?? "")));

const OPENS = /^(?:(?:so|and|but|now|ok|okay|then)\s+)?(?:what|which|who|whose|how|why|where|when|is|are|was|were|do|does|did|can|could|shall|should|will|would|may|might|have|has)\b/i;

export function clauseAt(s: string, at: number): { start: number; end: number; asks: boolean } {
  let start = at;
  while (start > 0 && !ends(s, start - 1)) start--;
  let end = at;
  while (end < s.length && !ends(s, end)) end++;
  return { start, end, asks: s[end] === "?" || OPENS.test(s.slice(start, end).trim()) };
}

export function statements(s: string): string {
  const out = [...s];
  let i = 0;
  while (i < s.length) {
    const c = clauseAt(s, i);
    if (c.asks) for (let j = c.start; j < c.end; j++) out[j] = " ";
    i = c.end + 1;
  }
  return out.join("");
}
