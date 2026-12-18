import type { MisconceptionId } from "../misconceptions";
import type { Rng } from "../rng";
import type { CodedWrong, Level, TaggedProvince, Template } from "../types";

export type TaggedTemplate = Template & { grades: Record<TaggedProvince, Level> };

export type SkillTag = readonly string[] | { readonly skills: readonly string[]; readonly note: string };

export function draw<T>(rng: Rng, make: (rng: Rng) => T, ok: (v: T) => boolean): T {
  for (let i = 0; i < 1000; i++) {
    const v = make(rng);
    if (ok(v)) return v;
  }
  throw new Error("Template could not draw valid numbers");
}

export const SHAPES = [
  { glyph: "●", word: "circle" },
  { glyph: "■", word: "square" },
  { glyph: "▲", word: "triangle" },
  { glyph: "★", word: "star" },
] as const;
export type Shape = (typeof SHAPES)[number];

export const GAP = "\u00a0";

const shapeLabel = (s: Shape) => `${s.glyph} ${s.word}`;

export const row = (n: number, glyph = "●") => Array.from({ length: n }, () => glyph).join(GAP);

export const NAMES = ["Mia", "Liam", "Ava", "Noah", "Zara", "Arjun", "Lucas", "Mei", "Omar", "Sofia", "Kai", "Leah", "Ravi", "Emma", "Jonah", "Priya", "Theo", "Amara", "Ben", "Nia"] as const;

export function twoNames(rng: Rng): [string, string] {
  const [a, b] = rng.shuffle(NAMES);
  return [a, b];
}

export const orList = (rng: Rng, items: readonly string[]) => {
  const mixed = rng.shuffle(items);
  return mixed.length < 2 ? mixed.join("") : `${mixed.slice(0, -1).join(", ")} or ${mixed[mixed.length - 1]}`;
};

export const wrong = (value: string | number, misconception: MisconceptionId): CodedWrong => ({ value: String(value), misconception });

function shapePattern(rng: Rng, core: readonly number[], length: number, ask: number) {
  if (ask < 1 || ask > length) throw new Error("shapePattern asks for an item after the first, at most one past the end");
  const items = Array.from({ length: Math.max(length, ask + 1) }, (_, i) => SHAPES[core[i % core.length]]);
  const answer = items[ask];
  const before = items[ask - 1];
  const others = rng.shuffle(SHAPES.filter((s) => s !== answer));
  const coreShapes = core.map((i) => SHAPES[i]);
  const picks = [...new Set([before, ...coreShapes, ...others])].filter((s) => s !== answer).slice(0, 2);
  const shown = items.map((s, i) => (i === ask ? "?" : s.glyph)).join(GAP);
  const spoken = items.flatMap((s, i) => (i !== ask ? [s.word] : ask < length ? ["a missing shape"] : [])).join(", ");
  return {
    shown,
    spoken,
    answer: shapeLabel(answer),
    wrong: picks.map((s) => wrong(shapeLabel(s), s === before ? "A2" : coreShapes.includes(s) ? "pattern-core" : "pattern-new-shape")),
    choiceWords: [answer, ...picks].map((s) => s.word),
  };
}

export function shapeQuestion(rng: Rng, core: readonly number[], length: number, gap = length) {
  const p = shapePattern(rng, core, length, gap);
  const next = gap === length;
  return {
    prompt: `${next ? "What comes next?" : "What shape is missing?"} ${p.shown}`,
    readAloud: `Look at the pattern: ${p.spoken}. ${next ? "Which shape comes next?" : "Which shape is missing?"}`,
    answer: p.answer,
    wrong: p.wrong,
  };
}

export function predictShape(rng: Rng, core: readonly number[], ask: number) {
  const at = (position: number) => SHAPES[core[(position - 1) % core.length]];
  const answer = at(ask);
  const neighbours = [at(ask - 1), at(ask + 1)].filter((s, i, all) => s !== answer && all.indexOf(s) === i);
  const coreShapes = core.map((i) => SHAPES[i]);
  const others = rng.shuffle(SHAPES.filter((s) => s !== answer && !neighbours.includes(s)));
  const picks = [...new Set([...neighbours, ...coreShapes, ...others])].filter((s) => s !== answer).slice(0, 2);
  const shown = Array.from({ length: core.length * 2 }, (_, i) => at(i + 1));
  return {
    prompt: `The pattern keeps going: ${shown.map((s) => s.glyph).join(GAP)} … What is the ${ordinal(ask)} shape?`,
    readAloud: `The pattern is ${shown.map((s) => s.word).join(", ")}, and it keeps going. What is the ${ordinal(ask)} shape in the pattern?`,
    answer: shapeLabel(answer),
    wrong: picks.map((s) => wrong(shapeLabel(s), neighbours.includes(s) ? "one-to-one" : coreShapes.includes(s) ? "pattern-core" : "pattern-new-shape")),
  };
}

const keepTogether = (text: string) => text.replace(/ ([+−×=]) /g, "\u00a0$1\u00a0");

export function keepSumsTogether<T extends Template>(template: T): T {
  return {
    ...template,
    fill(rng) {
      const f = template.fill(rng);
      return {
        ...f,
        prompt: keepTogether(f.prompt),
        answer: keepTogether(f.answer),
        wrong: f.wrong.map((w) => ({ ...w, value: keepTogether(w.value) })),
      };
    },
  };
}

export function orderClues(rng: Rng, [big, mid, small]: readonly [string, string, string], more: string, less: string) {
  return rng.int(0, 1) === 1
    ? `${cap(big)} is ${more} than ${mid}. ${cap(mid)} is ${more} than ${small}.`
    : `${cap(small)} is ${less} than ${mid}. ${cap(mid)} is ${less} than ${big}.`;
}

// External (Web SpeechSynthesis): mispronounces fractions as dates, times, math symbols, and isolated 'A' as 'uh', so spell out read-aloud text.
export const sayLetters = (code: string) => code.split(" ").map((l) => `letter ${l}`).join(", ");

export const skipWord = (step: number) => ({ 2: "twos", 3: "threes", 4: "fours", 5: "fives", 10: "tens" })[step] ?? `${step}s`;

export const ordinal = (n: number) => {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${teen ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
};

export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
