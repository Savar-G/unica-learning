import type { AnswerRegion } from "@/lib/question-package";

export interface LetteredChoices {
  stem: string;
  options: { letter: string; text: string }[];
}

const LETTERS = ["A", "B", "C", "D"];
const CUE = /\s*(?:Write|Circle|Choose|Say)\s+[A-D](?:,\s*[A-D])*,?\s+or\s+[A-D]\.?\s*$/i;

export function letteredChoices(text: string, choices: readonly string[]): LetteredChoices | null {
  if (choices.length < 2 || choices.some((c, i) => c !== LETTERS[i])) return null;
  const body = text.replace(CUE, "").trim();
  const first = /(^|\s)A\)\s*/.exec(body);
  if (!first) return null;
  const stem = body.slice(0, first.index).trim();
  if (!stem) return null;
  const parts = body.slice(first.index + first[1].length).split(/\s+(?=[B-D]\)\s)/);
  if (parts.length !== choices.length) return null;
  const options = parts.map((part, i) => ({ letter: LETTERS[i], text: part.startsWith(`${LETTERS[i]})`) ? part.slice(2).trim() : "" }));
  return options.every(o => o.text) && !/[.?!]\s+\S/.test(options.at(-1)!.text) ? { stem, options } : null;
}

export function letteredRegion(text: string, region: AnswerRegion): LetteredChoices | null {
  return region.kind === "choice" && region.mark === "circle" ? letteredChoices(text, region.choices) : null;
}

export const letteredStem = (text: string, regions: readonly AnswerRegion[]): string =>
  regions.map(r => letteredRegion(text, r)).find(x => x)?.stem ?? text;

export function letteredHtml(text: string, region: AnswerRegion, measure: string, words: (s: string) => string): string | null {
  const lettered = letteredRegion(text, region);
  return lettered && `<span class="circ opts" ${measure}>${lettered.options.map(o => `<span class="co"><b>${o.letter})</b><span>${words(o.text)}</span></span>`).join("")}</span>`;
}

export const LETTERED_CSS = `
.circ.opts,.pg.consistent .circ.opts{display:flex;flex:1 1 100%;flex-wrap:wrap;align-items:center;gap:6px 32px;width:100%;min-height:44px;padding:0}
:is(.head,.top,.act,.full):has(>.circ.opts),:is(.q,.top):has(>.rgs>.circ.opts){flex-wrap:wrap}
:is(.q,.top)>.rgs:has(>.circ.opts){flex:1 1 100%;margin-left:0}
.pg.consistent .story.nowork .head:has(>.circ.opts){align-items:baseline}
.pg.consistent .chc .act:has(>.circ.opts){align-items:flex-start}
.circ.opts .co{display:inline-flex;align-items:baseline;gap:10px;padding:4px 14px;font-family:"Unica Sans",Helvetica,Arial,sans-serif;font-size:var(--body);line-height:1.3}
.circ.opts .co b{font-family:"Unica Mono",ui-monospace,Menlo,monospace;font-weight:500}
`;
