import type { Answer } from "../contract";
import { pick } from "../hash";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { isExactly, readLimitFields, readLimitsThat, wholeFields, type Range, type Shape } from "./shape";

// Two complex numbers a+bi and c+di (a, b, c, d whole, not 0) added, subtracted, multiplied, or divided with a whole answer.
// The space is about 300 thousand questions, so it is not listed: each kind of question is kept as numbers, sorted by size.
const operations = ["add", "subtract", "multiply", "divide"] as const;
type Operation = (typeof operations)[number];
const groups = { arithmetic: ["add", "subtract", "multiply"], divide: ["divide"], any: operations } as const;
interface Limits { operation: keyof typeof groups; size: Range }
interface Question { operation: Operation; a: number; b: number; c: number; d: number }

const BIGGEST = 9;
const bounds: Range = { min: 1, max: BIGGEST };
const nonzero = Array.from({ length: 2 * BIGGEST }, (_, i) => (i < BIGGEST ? i - BIGGEST : i - BIGGEST + 1));
const sizeOf = ({ a, b, c, d }: Question) => Math.max(...[a, b, c, d].map(Math.abs));

/** The real and imaginary parts of the answer, or null when the question has none of the kind: whole parts, neither 0 (divide: either). */
function result({ operation, a, b, c, d }: Question): [number, number] | null {
  if (operation === "divide") {
    const bottom = c * c + d * d;
    if (Math.abs(c) > 5 || Math.abs(d) > 5 || bottom > 26) return null;
    const [real, imaginary] = [a * c + b * d, b * c - a * d];
    return real % bottom === 0 && imaginary % bottom === 0 ? [real / bottom + 0, imaginary / bottom + 0] : null;
  }
  const parts: [number, number] = operation === "add" ? [a + c, b + d] : operation === "subtract" ? [a - c, b - d] : [a * c - b * d, a * d + b * c];
  return parts[0] !== 0 && parts[1] !== 0 ? parts : null;
}

const coefficient = (n: number, letter: string) => (Math.abs(n) === 1 ? (n < 0 ? "-" : "") : String(n)) + letter;
const joined = (terms: readonly string[]) => terms.map((term, i) => (i === 0 || term.startsWith("-") ? term : "+" + term)).join("");
/** a+bi written the way the answer is: a part that is 0 is left out. */
const complexText = (real: number, imaginary: number) => (imaginary === 0 ? String(real) : joined([...(real === 0 ? [] : [String(real)]), coefficient(imaginary, "i")]));
const numberText = (real: number, imaginary: number) => `(${joined([String(real), coefficient(imaginary, "i")])})`;
const symbols = { add: " + ", subtract: " - ", multiply: " × ", divide: "/" } as const;
const faceText = (q: Question) => `${numberText(q.a, q.b)}${symbols[q.operation]}${numberText(q.c, q.d)}`;
const answerValue = (q: Question) => complexText(...result(q)!);
const key = (q: Question): Answer => ({ parts: [{ name: "answer", kind: "complex-number", value: answerValue(q) }] });
const item = (question: Question) => ({ question, answer: key(question) });

// One block for each kind of question, in order of size: a question is five bits for each of a, b, c and d.
interface Block { items: Int32Array; starts: number[] }
const pack = ({ a, b, c, d }: Question) => (a + 9) | ((b + 9) << 5) | ((c + 9) << 10) | ((d + 9) << 15);
const unpack = (operation: Operation, v: number): Question => ({ operation, a: (v & 31) - 9, b: ((v >> 5) & 31) - 9, c: ((v >> 10) & 31) - 9, d: ((v >> 15) & 31) - 9 });
const blocks = new Map<Operation, Block>();
function blockOf(operation: Operation): Block {
  const known = blocks.get(operation);
  if (known) return known;
  const bySize: number[][] = Array.from({ length: BIGGEST + 1 }, () => []);
  for (const a of nonzero) for (const b of nonzero) for (const c of nonzero) for (const d of nonzero) {
    const question = { operation, a, b, c, d };
    if (result(question)) bySize[sizeOf(question)].push(pack(question));
  }
  const starts = [0, 0];
  for (let size = 1; size <= BIGGEST; size++) starts.push(starts[size] + bySize[size].length);
  const made = { items: Int32Array.from(bySize.flat()), starts };
  blocks.set(operation, made);
  return made;
}

/** The parts of the blocks that the limits take: each is a kind of question and the places of its sizes. */
function space({ operation, size }: Limits) {
  const parts = groups[operation].map(kind => {
    const { items, starts } = blockOf(kind);
    return { kind, items, from: starts[size.min], to: starts[size.max + 1], starts };
  }).filter(part => part.to > part.from);
  const count = parts.reduce((n, part) => n + part.to - part.from, 0);
  const cells = parts.flatMap(part => Array.from({ length: BIGGEST }, (_, i) => i + 1)
    .filter(s => s >= size.min && s <= size.max && part.starts[s + 1] > part.starts[s]).map(s => difficulty({ operation: part.kind, a: s, b: 1, c: 1, d: 1 })));
  return {
    count,
    easiest: Math.min(...cells), hardest: Math.max(...cells),
    at(index: number) {
      if (!Number.isInteger(index) || index < 0) throw new RangeError(`no question at place ${index}`);
      let rest = index;
      for (const part of parts) {
        if (rest < part.to - part.from) return item(unpack(part.kind, part.items[part.from + rest]));
        rest -= part.to - part.from;
      }
      throw new RangeError("no question at this place");
    },
  };
}

const difficulty = (q: Question) => 1000 * operations.indexOf(q.operation) + sizeOf(q);
const width = (q: Question) => Math.max(faceText(q).length, answerValue(q).length);
/** The widest question of each kind and size, found in one pass over each block. */
const widestOfCell = new Map<string, Question>();
function widestIn(kind: Operation, size: number): Question | undefined {
  if (widestOfCell.size === 0) {
    for (const op of operations) {
      const { items, starts } = blockOf(op);
      for (let s = 1; s <= BIGGEST; s++) {
        let most: Question | undefined, mostWidth = -1;
        for (let i = starts[s]; i < starts[s + 1]; i++) {
          const q = unpack(op, items[i]), w = width(q);
          if (w > mostWidth) [most, mostWidth] = [q, w];
        }
        if (most) widestOfCell.set(`${op}${s}`, most);
      }
    }
  }
  return widestOfCell.get(`${kind}${size}`);
}
function widestOf({ operation, size }: Limits): Question {
  let most: Question | undefined;
  for (const kind of groups[operation]) for (let s = size.min; s <= size.max; s++) {
    const found = widestIn(kind, s);
    if (found && (!most || width(found) > width(most))) most = found;
  }
  return most!;
}

function contains(question: unknown, limits: Limits): boolean {
  const numbers = wholeFields(question, ["a", "b", "c", "d"]);
  const operation = (question as { operation?: unknown } | null)?.operation;
  if (!numbers || typeof operation !== "string" || !(groups[limits.operation] as readonly string[]).includes(operation)) return false;
  const asked = { operation: operation as Operation, ...numbers };
  const [min, max] = [limits.size.min, limits.size.max];
  return isExactly(question, asked) && [numbers.a, numbers.b, numbers.c, numbers.d].every(n => n !== 0 && Math.abs(n) <= BIGGEST)
    && result(asked) !== null && sizeOf(asked) >= min && sizeOf(asked) <= max;
}

/** The steps, each one a true chain of equal complex numbers. */
function steps(q: Question) {
  const { a, b, c, d } = q;
  const [real, imaginary] = result(q)!;
  const first = numberText(a, b), second = numberText(c, d), answer = complexText(real, imaginary);
  const sum = (sign: 1 | -1) => joined([String(a), String(sign * c), coefficient(b, "i"), coefficient(sign * d, "i")]);
  let lines: string[];
  if (q.operation === "add" || q.operation === "subtract") {
    const sign = q.operation === "add" ? 1 : -1;
    lines = [`${faceText(q)} = ${sum(sign)}`, `${sum(sign)} = ${answer}`];
  } else if (q.operation === "multiply") {
    const written = joined([String(a * c), coefficient(a * d, "i"), coefficient(b * c, "i"), coefficient(b * d, "i^2")]);
    lines = [`${faceText(q)} = ${written}`, `${written} = ${answer}`];
  } else {
    const conjugate = numberText(c, -d), bottom = c * c + d * d;
    const top = complexText(a * c + b * d, b * c - a * d);
    const wholeTop = top.includes("i") ? `(${top})` : top;
    lines = [
      `${faceText(q)} = ${first}${conjugate}/(${second}${conjugate})`,
      `${first}${conjugate}/(${second}${conjugate}) = ${wholeTop}/${bottom}`,
      `${wholeTop}/${bottom} = ${answer}`,
    ];
  }
  return [...lines, answer].map(text => ({ text, marks: [] }));
}

export const complexOperations: Shape<Limits, Question> = {
  id: "complex.operations",
  version: 1,
  answerKind: "complex-number",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, { size: bounds }, { operation: Object.keys(groups) }), limits => space(limits).count),
  count: limits => space(limits).count,
  space: limits => { const found = space(limits); return { count: found.count, at: (index: number) => found.at(index) }; },
  generate(limits, seed) {
    const found = space(limits);
    return found.at(pick(seed, found.count));
  },
  answer: key,
  contains,
  difficulty,
  difficultyRange(limits) {
    const { easiest, hardest } = space(limits);
    return { easiest, hardest };
  },
  worstCase: limits => item(widestOf(limits)),
  face: q => expressionFace(faceText(q)),
  steps,
  solveAgain(rows) {
    const text = expressionOf(rows);
    const found = text && /^\((-?\d)([+-])(\d?)i\)(?: ([+×-]) |\/)\((-?\d)([+-])(\d?)i\)$/.exec(text);
    if (!found) return null;
    const [, first, aSign, aSize, symbol, second, bSign, bSize] = found;
    const read = (sign: string, size: string) => (sign === "-" ? -1 : 1) * Number(size || 1);
    const operation: Operation = symbol === "+" ? "add" : symbol === "-" ? "subtract" : symbol === "×" ? "multiply" : "divide";
    const question: Question = { operation, a: Number(first), b: read(aSign, aSize), c: Number(second), d: read(bSign, bSize) };
    const { a, b, c, d } = question;
    if ([a, b, c, d].some(n => n === 0) || text !== faceText(question)) return null;
    let solved: [number, number] | null = null;
    if (operation === "add") solved = [a + c, b + d];
    else if (operation === "subtract") solved = [a - c, b - d];
    else if (operation === "multiply") {
      // a+bi times c, then times di: the second turns a+bi a quarter turn and stretches it by d.
      solved = [a * c - b * d, b * c + a * d];
    } else if (c * c + d * d <= 26 && Math.abs(c) <= 5 && Math.abs(d) <= 5) {
      // The quotient is the whole p+qi that gives the top again when it is multiplied by the bottom.
      for (let p = -13; p <= 13 && !solved; p++) for (let q = -13; q <= 13; q++) {
        if (p * c - q * d === a && p * d + q * c === b) { solved = [p, q]; break; }
      }
    }
    if (!solved || (operation !== "divide" && (solved[0] === 0 || solved[1] === 0))) return null;
    return { question, answer: { parts: [{ name: "answer", kind: "complex-number", value: complexText(solved[0] + 0, solved[1] + 0) }] } };
  },
};
