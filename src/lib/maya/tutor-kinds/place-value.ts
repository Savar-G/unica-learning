import type { OperationPackage, Place, WorkedStep } from "@/lib/question-package";
import { digitAt, placeIndex, WHOLE_PLACES, withCommas } from "@/lib/question-package-place-value";
import { expressionKey, noteFromEquation, type TutorCommand, type TutorDrawing, type TutorKind, type TutorStepFact } from "../tutor-kind";
import { sentencesIn } from "./asks";
import { standardNumber } from "../say-check";
import { exactValue, guardedProblems, type KindRead } from "../tutor-math";

type PlaceOp = Extract<OperationPackage["operation"], { kind: "place-value" }>;
type Ask = "digit" | "value" | "compare" | "sum";

const MAX_DIGITS = 6;
const STEP_KINDS: readonly string[] = ["read-digit", "bigger", "place-worth", "result"];
const OTHER_FAMILIES = ["spot", "claim", "pattern", "comparison", "missing"] as const;

interface Part { place: Place; k: number; digit: number; value: number }

interface Facts { ask: Ask; n: number; length: number; parts: Part[]; answer: number | "true" | "false" }

const partOf = (n: number, place: Place): Part => {
  const k = placeIndex(place);
  const digit = digitAt(n, k);
  return { place, k, digit, value: digit * 10 ** k };
};

function factsOf(pkg: OperationPackage): Facts | null {
  const op = pkg.operation as PlaceOp | null;
  if (!op || op.kind !== "place-value") return null;
  if (op.ask !== "digit" && op.ask !== "value" && op.ask !== "compare" && op.ask !== "sum") return null;
  const n = op.operands[0];
  if (!Number.isSafeInteger(n) || n < 10) return null;
  const length = String(n).length;
  if (length > MAX_DIGITS) return null;
  const places = op.ask === "compare" || op.ask === "sum" ? [op.place, op.second] : [op.place];
  if (places.some((p) => placeIndex(p) < 0 || placeIndex(p) >= length)) return null;
  const parts = places.map((p) => partOf(n, p));
  const answer = op.ask === "digit" ? parts[0].digit
    : op.ask === "value" ? parts[0].value
      : op.ask === "sum" ? parts[0].value + parts[1].value
        : parts[0].digit > parts[1].digit ? "true" : "false";
  return { ask: op.ask, n, length, parts, answer };
}

function fits(pkg: OperationPackage): boolean {
  const f = factsOf(pkg);
  if (!f) return false;
  if (OTHER_FAMILIES.some((key) => (pkg as unknown as Record<string, unknown>)[key] != null)) return false;
  if ((pkg.item as { format?: string } | null | undefined)?.format === "spot-the-error") return false;
  if (!pkg.steps.every((s) => STEP_KINDS.includes(s.kind))) return false;
  const v = pkg.answer.value;
  if (f.ask === "compare" ? v.type !== "choice" || v.value !== f.answer : v.type !== "number" || v.value !== f.answer) return false;
  const work = pkg.steps.filter((s) => s.kind !== "result");
  const want: string[] = f.ask === "digit" ? [] : f.ask === "value" ? ["digit"] : f.ask === "sum" ? ["worth-1", "worth-2"]
    : ["digit-1", "digit-2", ...(f.parts[0].digit !== f.parts[1].digit ? ["bigger"] : [])];
  if (work.length !== want.length || work.some((s, i) => s.id !== want[i])) return false;
  return work.every((s) => stepAgrees(s, f)) && printedAgrees(pkg.text, f) && printedAsk(pkg.text) === f.ask && printedForm(pkg.text, f);
}

function printedForm(text: string, f: Facts): boolean {
  const s = sentencesIn(text).map((x) => x.toLowerCase());
  if (s.length === 0 || s.length > 2) return false;
  const n = String(f.n);
  const [p, q] = f.parts.map((x) => x.place);
  const of = String.raw`(?: of ${n}| in ${n})?`;
  const lead = String.raw`(?:in ${n}, )?`;
  const forms: Record<Ask, string[]> = {
    digit: [String.raw`${lead}which digit is in the ${p} place${of}\?`],
    value: [String.raw`${lead}what is the value of the digit in the ${p} place${of}\?`, String.raw`${lead}what is the value of the ${p} digit${of}\?`, String.raw`${n}: value of the ${p} digit\?`],
    sum: [String.raw`${lead}what is the value of the ${p} digit${of} plus the value of (?:the|its) ${q} digit\?`],
    compare: [String.raw`true or false: in ${n}, the digit in the ${p} place is (?:bigger|greater) than the digit in the ${q} place\.`],
  };
  if (!forms[f.ask].some((x) => new RegExp(`^${x}$`).test(s.at(-1)!))) return false;
  return s.length === 1 || new RegExp(String.raw`^[a-z']+ saw the number ${n}(?: on a sign)?(?: at [a-z' ]+)?\.$`).test(s[0]);
}

function printedAsk(text: string): Ask | null {
  const t = text.toLowerCase();
  const values = (t.match(/\bvalues?\b/g) ?? []).length;
  const whichDigit = /\bwhich digit\b/.test(t);
  const plus = /\bplus\b|\+|\bsum\b|\btotal\b|\badd\b/.test(t);
  const trueFalse = /\btrue or false\b/.test(t);
  const bigger = /\b(?:bigger|greater) than\b/.test(t);
  const other = /\b(?:smaller|less|fewer|more|larger|equal|same|difference|minus|times|round|rounded|nearest|expanded|word form|then)\b|[−×÷*\/=-]/.test(t);
  if (other) return null;
  if (trueFalse) return bigger && values === 0 && !whichDigit && !plus ? "compare" : null;
  if (bigger) return null;
  if (plus) return values === 2 && !whichDigit ? "sum" : null;
  if (whichDigit) return values === 0 ? "digit" : null;
  return values === 1 ? "value" : null;
}

const PRINTED_PLACES = /\b(hundred thousands|ten thousands|thousands|hundreds|tens|ones)\b/gi;

function printedAgrees(text: string, f: Facts): boolean {
  const t = text.replace(/(\d),(?=\d{3}\b)/g, "$1");
  const numbers = [...t.matchAll(/\d+(?:\.\d+)?/g)].map((m) => m[0]);
  if (numbers.length !== 1 || numbers[0] !== String(f.n)) return false;
  const places = [...t.matchAll(PRINTED_PLACES)].map((m) => m[1].toLowerCase());
  return places.length === f.parts.length && places.every((p, i) => p === f.parts[i].place);
}

function stepAgrees(s: WorkedStep, f: Facts): boolean {
  if (s.kind === "read-digit") {
    const p = f.parts.find((x) => x.place === s.place);
    return !!p && s.digit === p.digit && s.worth === 10 ** p.k;
  }
  if (s.kind === "place-worth") {
    const p = f.parts.find((x) => x.place === s.place);
    return !!p && s.digit === p.digit && s.worth === 10 ** p.k && s.value === p.value;
  }
  if (s.kind === "bigger") return s.a === f.parts[0].digit && s.b === f.parts[1].digit && s.bigger === Math.max(s.a, s.b);
  return false;
}

const must = (pkg: OperationPackage): Facts => {
  const f = factsOf(pkg);
  if (!f) throw new Error("maya tutor: not a place-value question");
  return f;
};

const countTo = (k: number) => WHOLE_PLACES.slice(0, k + 1).join(", ");
const worthText = (p: Part) => `${p.digit} ${p.place}, which is ${withCommas(p.value)}`;
const digitLine = (p: Part) => `the digit in the ${p.place} place is ${p.digit}`;

function steps(pkg: OperationPackage): TutorStepFact[] {
  const f = must(pkg);
  const [a, b] = f.parts;
  const top = Math.max(...f.parts.map((p) => p.k));
  const count = `count the places from the right: ${countTo(top)}`;
  if (f.ask === "digit") {
    return [{ id: "result", place: a.place, work: `${count}; ${digitLine(a)}`, result: a.digit }];
  }
  if (f.ask === "value") {
    return [{ id: "digit", place: a.place, work: `${count}; ${digitLine(a)}; a digit's value is the digit times its place: the ${a.digit} is worth ${worthText(a)}`, result: a.digit }];
  }
  if (f.ask === "sum") {
    return [
      { id: "worth-1", place: a.place, work: `${count}; ${digitLine(a)}; the ${a.digit} in the ${a.place} place is worth ${worthText(a)}`, result: a.value },
      { id: "worth-2", place: b.place, work: `${digitLine(b)}; the ${b.digit} in the ${b.place} place is worth ${worthText(b)}; ${withCommas(a.value)} + ${withCommas(b.value)} = ${withCommas(a.value + b.value)}`, result: b.value },
    ];
  }
  const out: TutorStepFact[] = [
    { id: "digit-1", place: a.place, work: `${count}; ${digitLine(a)}`, result: a.digit },
    { id: "digit-2", place: b.place, work: digitLine(b), result: b.digit },
  ];
  if (a.digit !== b.digit) {
    const [big, small] = a.digit > b.digit ? [a.digit, b.digit] : [b.digit, a.digit];
    out.push({ id: "bigger", work: `${big} is bigger than ${small}, so the statement is ${f.answer}`, result: big });
  }
  return out;
}

const fromLeft = (length: number, k: number) => length - 1 - k;

function numberMeaning(pkg: OperationPackage, n: number): string {
  const f = must(pkg);
  const [a, b] = f.parts;
  if (n === f.answer) return "the right answer to the whole question";
  const right: string[] = [];
  const mistakes = new Set<string>();
  const work = workValues(pkg);
  for (const p of f.parts) {
    if (f.ask !== "digit" && n === p.digit) right.push(`right for the ${p.place} digit (${digitLine(p)})${f.ask === "compare" ? "" : `, but not the answer: its value is ${withCommas(p.value)}`}`);
    if (f.ask === "sum" && n === p.value) right.push(`right for the value of the ${p.place} digit (the ${p.digit} is worth ${withCommas(p.value)}), but not the whole answer`);
  }
  if (f.ask === "compare" && a.digit !== b.digit && n === Math.max(a.digit, b.digit) && right.length === 0) right.push("right for the bigger digit");
  if (right.length) return right.join("; ");
  if (!work.includes(n)) {
    for (const p of f.parts) {
      const left = fromLeft(f.length, p.k);
      const shown = (j: number) => (f.ask === "digit" || f.ask === "compare" ? digitAt(f.n, j) : digitAt(f.n, j) * 10 ** p.k);
      if (left !== p.k && n === shown(left)) mistakes.add(`a likely mistake: counted the places from the left, so read the ${WHOLE_PLACES[left]} digit for the ${p.place}`);
      for (const j of [p.k + 1, p.k - 1]) if (j >= 0 && j < f.length && n === shown(j)) mistakes.add(`a likely mistake: read the digit of the next place over (the ${WHOLE_PLACES[j]}) for the ${p.place}`);
      if (f.ask === "digit" || f.ask === "compare") {
        if (p.k > 0 && n === p.value) mistakes.add(`a likely mistake: gave the digit's value (${withCommas(p.value)}), not the digit`);
      } else if (p.digit !== 0) {
        if (n === p.digit * 10 ** (p.k + 1)) mistakes.add(`a likely mistake: a value with one zero too many (the ${p.digit} worth the next place up)`);
        if (p.k >= 1 && n === p.digit * 10 ** (p.k - 1)) mistakes.add(`a likely mistake: a value with one zero too few (the ${p.digit} worth the next place down)`);
        if (n === 10 ** p.k && p.digit !== 1) mistakes.add(`a likely mistake: the worth of one ${p.place.replace(/s$/, "")}, not of ${p.digit} ${p.place}`);
      }
    }
    if (f.ask === "sum") {
      if (n === a.digit + b.digit) mistakes.add("a likely mistake: added the two digits, not their values");
      if (n === a.digit * 10 + b.digit) mistakes.add("a likely mistake: wrote the two digits side by side");
      if (n === a.digit * 10 ** (a.k - 1) + b.value || n === a.value + b.digit * 10 ** (b.k + 1)) mistakes.add("a likely mistake: one of the two values has a zero too few or too many");
    }
    for (const w of pkg.wrongAnswers) if (w.value.type === "number" && w.value.value === n && mistakes.size === 0) mistakes.add(`a likely mistake: ${w.description.charAt(0).toLowerCase()}${w.description.slice(1)}`);
  }
  if (mistakes.size) return [...mistakes].join("; ");
  if (n === f.n) return "the question's number";
  for (let j = 0; j < f.length; j++) {
    if (n === digitAt(f.n, j)) return `a digit of the number (the ${WHOLE_PLACES[j]} digit), not the one asked`;
    if (j > 0 && digitAt(f.n, j) > 0 && n === digitAt(f.n, j) * 10 ** j) return `the value of the ${WHOLE_PLACES[j]} digit, not of the one asked`;
  }
  return "not a value of this question";
}

function workValues(pkg: OperationPackage): number[] {
  const f = must(pkg);
  if (f.ask === "digit") return [];
  if (f.ask === "value") return [f.parts[0].digit];
  if (f.ask === "sum") return f.parts.flatMap((p) => [p.digit, p.value]);
  return f.parts.map((p) => p.digit);
}

function streamScope(pkg: OperationPackage): { numbers: number[]; expressions: string[] } {
  const f = must(pkg);
  const numbers = [f.n, 1, 10, ...(typeof f.answer === "number" ? [f.answer] : [])];
  for (let j = 0; j < f.length; j++) numbers.push(digitAt(f.n, j), 10 ** j, digitAt(f.n, j) * 10 ** j);
  const expressions = f.parts.map((p) => expressionKey([p.digit, 10 ** p.k], ["*"]));
  if (f.ask === "sum") expressions.push(expressionKey([f.parts[0].value, f.parts[1].value], ["+"]));
  return { numbers, expressions };
}

function stepQuestion(pkg: OperationPackage, done: readonly string[]): string | null {
  const f = must(pkg);
  const [a, b] = f.parts;
  const which = (p: Part) => `Which digit is in the ${p.place} place of ${f.n}?`;
  const valueOfDigit = (p: Part) => `What is the value of the digit in the ${p.place} place?`;
  if (f.ask === "digit") return which(a);
  if (f.ask === "value") return done.includes("digit") ? valueOfDigit(a) : which(a);
  if (f.ask === "sum") {
    if (!done.includes("worth-1")) return valueOfDigit(a);
    if (!done.includes("worth-2")) return valueOfDigit(b);
    return `So what is ${a.value} plus ${b.value}?`;
  }
  if (!done.includes("digit-1")) return which(a);
  if (!done.includes("digit-2")) return which(b);
  if (a.digit !== b.digit && !done.includes("bigger")) return `Is ${a.digit} greater than ${b.digit}?`;
  return null;
}

const chartPlace = (p: Place) => p.replace(" ", "_");
const blankChart = (f: Facts) => f.ask === "digit" || f.ask === "compare" || f.parts.some((p) => p.digit === 0);

function drawings(pkg: OperationPackage): readonly TutorDrawing[] {
  const f = must(pkg);
  const places = f.parts.map((p) => `"${p.place}"`).join(" or ");
  const out: TutorDrawing[] = [
    { id: "chart", does: blankChart(f) ? `draws a place-value chart of the places of ${withCommas(f.n)}, with no digits written` : `draws a place-value chart of ${withCommas(f.n)}` },
    { id: "band", does: `colors one place of the chart ("place": a place of the number, such as ${places})` },
  ];
  if (blankChart(f)) out.push({ id: "digit", does: `writes the digit of the place given in the chart ("place": ${places})` });
  if (f.ask === "value" || f.ask === "sum") out.push({ id: "value", does: `writes the value of the digit of the place given under it ("place": ${places})` });
  if (f.ask !== "compare") out.push({ id: "answer", does: "writes the checked answer on the chart" });
  if (noteFits(f)) out.push({ id: "note", does: `writes one true equation of numbers below the chart ("place": "${noteExample(f)}")` });
  return out;
}

const noteExample = (f: Facts): string => {
  const [a, b] = f.parts;
  return f.ask === "sum" ? `${a.value} + ${b.value} = ${a.value + b.value}` : `${a.digit} × ${10 ** a.k} = ${a.value}`;
};

const noteFits = (f: Facts) => (f.ask === "value" || f.ask === "sum") && noteFromEquation(noteExample(f)) !== null;

function drawingExamples(pkg: OperationPackage): readonly { offer: string; place: string }[] {
  const f = must(pkg);
  const place = f.parts[0].place;
  return [
    { offer: "chart", place: "" }, { offer: "band", place }, { offer: "digit", place }, { offer: "value", place }, { offer: "answer", place: "" },
    ...(noteFits(f) ? [{ offer: "note", place: noteExample(f) }] : []),
  ];
}

function draw(pkg: OperationPackage, requests: readonly { offer: string; place?: string }[], drawn: readonly string[], noteId: (i: number) => string): { commands: TutorCommand[]; keys: string[] } {
  const f = must(pkg);
  const commands: TutorCommand[] = [];
  const keys: string[] = [];
  const has = (k: string) => drawn.includes(k) || keys.includes(k);
  const blank = blankChart(f);
  const chart = () => {
    if (has("chart")) return;
    commands.push({ op: "place_chart", id: "question", number: String(f.n), ...(blank ? { blank: true } : {}), place: { region: "main" } });
    keys.push("chart");
  };
  const cell = (rowId: string, p: Part) => ({ objectId: "question", part: "cell", rowId, column: chartPlace(p.place) });
  const asked = (offer: string, place: string | undefined) => f.parts.find((p) => p.place === normalPlace(place)) ?? f.parts.find((p) => !has(`${offer}:${p.place}`));
  const digit = (p: Part) => {
    if (!blank || has(`digit:${p.place}`)) return;
    chart();
    commands.push({ op: "put", target: cell("digits", p), value: String(p.digit) });
    keys.push(`digit:${p.place}`);
  };
  const value = (p: Part) => {
    if (has(`value:${p.place}`)) return;
    digit(p);
    chart();
    commands.push({ op: "put", target: cell("value", p), value: String(p.value) });
    keys.push(`value:${p.place}`);
  };
  let notes = 0;
  for (const d of requests) {
    if (d.offer === "chart") chart();
    else if (d.offer === "band") {
      const k = placeIndex(normalPlace(d.place));
      const place = k >= 0 && k < f.length ? WHOLE_PLACES[k] : f.parts.find((p) => !has(`band:${p.place}`))?.place;
      if (!place || has(`band:${place}`)) continue;
      chart();
      commands.push({ op: "mark", id: `tutor-band-${chartPlace(place)}`, target: { objectId: "question", part: "piece", piece: `band-${chartPlace(place)}` }, style: "highlight" });
      keys.push(`band:${place}`);
    } else if (d.offer === "digit") {
      const p = asked("digit", d.place);
      if (p) digit(p);
    } else if (d.offer === "value" && (f.ask === "value" || f.ask === "sum")) {
      const p = asked("value", d.place);
      if (p) value(p);
    } else if (d.offer === "answer") {
      if (has("answer") || typeof f.answer !== "number") continue;
      if (f.ask === "digit") digit(f.parts[0]);
      else f.parts.forEach(value);
      chart();
      commands.push({ op: "put", target: { objectId: "question", part: "row", rowId: "answer" }, value: String(f.answer) });
      keys.push("answer");
    } else if (d.offer === "note" && d.place) {
      const text = noteFromEquation(d.place.replace(/(\d),(?=\d{3}\b)/g, "$1"));
      if (!text) continue;
      chart();
      commands.push({ op: "write", id: noteId(notes++), text, place: { below: "question" } });
    }
  }
  return { commands, keys };
}

function normalPlace(place: string | undefined): Place {
  const p = (place ?? "").toLowerCase().replace(/[_-]/g, " ").replace(/\b(?:the|place|column|digit)\b/g, " ").replace(/\s+/g, " ").trim();
  return p as Place;
}

const SMALL = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const WORD = new RegExp(String.raw`\b(?:${[...SMALL, ...TENS, "hundred", "thousand", "million"].join("|")})\b(?:(?:\s+|\s+and\s+)(?:${[...SMALL, ...TENS, "hundred", "thousand", "million"].join("|")})\b)*`, "g");

function wordsValue(run: string): number | null {
  return standardNumber(run);
}

function normalized(sentence: string): string | null {
  let t = sentence.toLowerCase().replace(/[’]/g, "'").replace(/[−–]/g, "-").replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/([a-z])-(?=[a-z])/g, "$1 ").replace(/\s+/g, " ");
  t = t.replace(/\b(?:1|one|a) (hundred thousand|ten thousand|thousand|hundred|ten)\b(?! (?:and|thousand|hundred|\d|[a-z]+ty|one|two|three|four|five|six|seven|eight|nine))/g, (_, unit: string) => `1 ${unit}s`);
  const PLACES: [RegExp, number][] = [[/\bhundred thousands\b/g, 5], [/\bten thousands\b/g, 4], [/\bmillions\b/g, 6], [/\bthousands\b/g, 3], [/\bhundreds\b/g, 2], [/\btens\b/g, 1], [/\bones\b/g, 0]];
  for (const [re, k] of PLACES) t = t.replace(re, `@${k}`);
  t = t.replace(/\b(\d+) ((?:(?:hundred|thousand|million) )*(?:hundred|thousand|million))\b/g, (all: string, d: string, scales: string) => {
    const words = scales.split(" ");
    const v = exactValue([Number(d), ...words.map((w) => (w === "hundred" ? 100 : w === "thousand" ? 1000 : 1_000_000))], words.map(() => "*" as const));
    return v === null ? all : String(v);
  });
  let bad = false;
  const products = (x: string) => x.replace(/\b(\d+) (?:times|×|x) (\d+)\b/g, (all: string, a: string, b: string) => String(exactValue([Number(a), Number(b)], ["*"]) ?? all));
  t = t.replace(WORD, (run) => {
    const parts = run.trim().split(/ and /);
    const whole = wordsValue(run.trim());
    if (whole !== null) return String(whole);
    const each = parts.map((x) => wordsValue(x));
    if (each.some((v) => v === null)) { bad = true; return run; }
    return each.join(" and ");
  });
  return bad ? null : products(t.replace(/\bthe 1 (place|digit|column)\b/g, "the @0 $1").replace(/\bthe 10 (place|digit|column)\b/g, "the @1 $1"));
}

const D = String.raw`(\d+)`;
const P = String.raw`@(\d)`;
const PL = String.raw`(?:\s(?:place|column|spot|position))?`;
const IN = String.raw`(?: in \d{2,})?`;
const V = String.raw`(\d+(?: @\d)?)`;
const valueOf = (v: string): number => {
  const m = /^(\d+)(?: @(\d))?$/.exec(v)!;
  return Number(m[1]) * 10 ** Number(m[2] ?? 0);
};

const REFERENT = /(?<!value )\b(?:in|of|number) (\d{2,})\b(?! @)|(?:^|[,:;] |\bso |\band )(\d{2,}) (?:has|have)\b/g;

const referentsOf = (t: string): number[] => [...new Set([...t.matchAll(REFERENT)].map((m) => Number(m[1] ?? m[2])))];

type Reader = { re: RegExp; check: (m: RegExpExecArray, n: number, answer: number | string | null) => string | null };

const placeName = (k: number) => WHOLE_PLACES[k] ?? `place ${k}`;
const inNumber = (n: number, k: number) => k < String(n).length;
const digitClaim = (n: number, d: number, k: number): string | null => {
  if (!inNumber(n, k)) return `${withCommas(n)} has no ${placeName(k)} place`;
  return digitAt(n, k) === d ? null : `the digit in the ${placeName(k)} place of ${withCommas(n)} is ${digitAt(n, k)}, not ${d}`;
};
const valueClaim = (n: number, d: number | null, k: number | null, value: number): string | null => {
  if (k !== null) {
    if (!inNumber(n, k)) return `${withCommas(n)} has no ${placeName(k)} place`;
    const real = digitAt(n, k);
    if (d !== null && real !== d) return `the digit in the ${placeName(k)} place of ${withCommas(n)} is ${real}, not ${d}`;
    return real * 10 ** k === value ? null : `the ${real} in the ${placeName(k)} place is worth ${withCommas(real * 10 ** k)}, not ${withCommas(value)}`;
  }
  const at = [...Array(String(n).length).keys()].filter((j) => digitAt(n, j) === d);
  if (at.length === 0) return `${withCommas(n)} has no digit ${d}`;
  return at.some((j) => d! * 10 ** j === value) ? null : `no ${d} in ${withCommas(n)} is worth ${withCommas(value)}`;
};
const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh"];
const compare = (a: number, how: string, b: number, negated = false): string | null => {
  const bigger = /bigger|greater|larger|more|higher|>/.test(how);
  const holds = bigger ? a > b : a < b;
  if (holds !== negated) return null;
  return `${a} is ${holds ? "" : "not "}${bigger ? "bigger" : "smaller"} than ${b}`;
};
const NOT = String.raw`(is not|isn't|is)`;
const PDIGIT = String.raw`(?:@(\d) digit|digit in the @(\d)(?:\s(?:place|column|spot|position))?)`;
const BIG = String.raw`(bigger|greater|larger|more|higher|smaller|less|fewer|lower)`;

const READERS: readonly Reader[] = [
  { re: new RegExp(String.raw`\b${D}${IN} (?:is|sits|goes|is written|lives) in the ${P}${PL}`, "g"), check: (m, n) => digitClaim(n, Number(m[1]), Number(m[2])) },
  { re: new RegExp(String.raw`(?<!value of )\bthe digit in the ${P}${PL} (?:is|was) ${D}\b(?! @)`, "g"), check: (m, n) => digitClaim(n, Number(m[2]), Number(m[1])) },
  {
    re: new RegExp(String.raw`(?<!\b(?:in|of) )\bthe ${P} (digit|place|column) (?:is|was) (?:a |the )?${D}\b(?! @)`, "g"),
    check: (m, n) => {
      const [k, d] = [Number(m[1]), Number(m[3])];
      if (m[2] !== "digit" && d >= 10 && d === 10 ** k) return null;
      return digitClaim(n, d, k);
    },
  },
  { re: new RegExp(String.raw`\bthe ${P} (?:place|column) (?:is worth|stands for|means) ${V}\b`, "g"), check: (m, n) => (valueOf(m[2]) === 10 ** Number(m[1]) ? null : valueClaim(n, null, Number(m[1]), valueOf(m[2]))) },
  { re: new RegExp(String.raw`\bthe ${P}${PL} (?:has|holds|shows) (?:a |an |the )?${D}\b(?! @)`, "g"), check: (m, n) => digitClaim(n, Number(m[2]), Number(m[1])) },
  { re: new RegExp(String.raw`\bthere is (?:a |an )?${D} in the ${P}`, "g"), check: (m, n) => digitClaim(n, Number(m[1]), Number(m[2])) },
  { re: new RegExp(String.raw`\b${D} is the ${P} digit\b`, "g"), check: (m, n) => digitClaim(n, Number(m[1]), Number(m[2])) },
  { re: new RegExp(String.raw`\b${D} is (?:the |a )?(?:right |correct )?digit (?:in|for|of) the ${P}${PL}`, "g"), check: (m, n) => digitClaim(n, Number(m[1]), Number(m[2])) },
  { re: new RegExp(String.raw`\b${D}${IN} (?:is not|isn't) (?:in )?the ${P}${PL}(?: digit)?`, "g"), check: (m, n) => (inNumber(n, Number(m[2])) && digitAt(n, Number(m[2])) === Number(m[1]) ? `${m[1]} is the digit in the ${placeName(Number(m[2]))} place of ${withCommas(n)}` : null) },
  { re: new RegExp(String.raw`\bthe (?:${P} digit|digit in the ${P}${PL}) (?:is not|isn't) ${D}\b(?! @)`, "g"), check: (m, n) => { const k = Number(m[1] ?? m[2]); return inNumber(n, k) && digitAt(n, k) === Number(m[3]) ? `the digit in the ${placeName(k)} place of ${withCommas(n)} is ${m[3]}` : null; } },
  { re: new RegExp(String.raw`\b${D}${IN}(?: in the ${P}${PL})? (?:is not|isn't) worth ${V}\b`, "g"), check: (m, n) => (valueClaim(n, Number(m[1]), m[2] === undefined ? null : Number(m[2]), valueOf(m[3])) === null && (m[2] !== undefined || [...Array(String(n).length).keys()].filter((j) => digitAt(n, j) === Number(m[1])).length === 1) ? `the ${m[1]} is worth ${withCommas(valueOf(m[3]))}` : null) },
  { re: new RegExp(String.raw`\b${D}${IN}(?: in the ${P}${PL})? (?:is worth|are worth|means|stands for|has a value of|shows|represents|is equal to|equals|counts for|counts as) ${V}\b`, "g"), check: (m, n) => valueClaim(n, Number(m[1]), m[2] === undefined ? null : Number(m[2]), valueOf(m[3])) },
  { re: new RegExp(String.raw`\bvalue of (?:the |that |this )?${D}(?: in the ${P}${PL})? (?:is|was) ${V}\b`, "g"), check: (m, n) => valueClaim(n, Number(m[1]), m[2] === undefined ? null : Number(m[2]), valueOf(m[3])) },
  { re: new RegExp(String.raw`\bvalue of the (?:${P} digit|digit in the ${P}${PL}) (?:is|was) ${V}\b`, "g"), check: (m, n) => valueClaim(n, null, Number(m[1] ?? m[2]), valueOf(m[3])) },
  { re: new RegExp(String.raw`\bthe (?:${P} digit|digit in the ${P}${PL})(?:'s value is| is worth| has a value of| represents| stands for| means) ${V}\b`, "g"), check: (m, n) => valueClaim(n, null, Number(m[1] ?? m[2]), valueOf(m[3])) },
  {
    re: new RegExp(String.raw`\b${D} ${P},? (?:which |that )?(?:is|are|makes?|equals|is worth|are worth|is the same as) ${V}\b`, "g"),
    check: (m) => {
      const left = Number(m[1]) * 10 ** Number(m[2]);
      return left === valueOf(m[3]) ? null : `${m[1]} ${placeName(Number(m[2]))} is ${withCommas(left)}, not ${withCommas(valueOf(m[3]))}`;
    },
  },
  {
    re: new RegExp(String.raw`\b(\d{2,}) (?:has|have) (\d+ @\d(?:(?:,| and|, and) \d+ @\d)*)`, "g"),
    check: (m) => {
      const n = Number(m[1]);
      for (const q of m[2].matchAll(/(\d+) @(\d)/g)) {
        const [d, k] = [Number(q[1]), Number(q[2])];
        if (!inNumber(n, k)) return `${withCommas(n)} has no ${placeName(k)} place`;
        if (d !== digitAt(n, k) && d !== Math.floor(n / 10 ** k)) return `${withCommas(n)} has ${digitAt(n, k)} in the ${placeName(k)} place, not ${d}`;
      }
      return null;
    },
  },
  { re: new RegExp(String.raw`\bthere (?:is|are) ${D} ${P} in (\d{2,})`, "g"), check: (m) => { const [d, k, n] = [Number(m[1]), Number(m[2]), Number(m[3])]; return !inNumber(n, k) ? `${withCommas(n)} has no ${placeName(k)} place` : d === digitAt(n, k) || d === Math.floor(n / 10 ** k) ? null : `${withCommas(n)} has ${digitAt(n, k)} in the ${placeName(k)} place, not ${d}`; } },
  { re: /\b(\d{2,}) (?:has|have) (\d+) digits\b/g, check: (m) => (String(Number(m[1])).length === Number(m[2]) ? null : `${withCommas(Number(m[1]))} has ${String(Number(m[1])).length} digits, not ${m[2]}`) },
  {
    re: new RegExp(String.raw`\bthe ${P}${PL} is (?:the )?(${ORDINALS.join("|")}|\d(?:st|nd|rd|th)?) (?:places? |digits? |columns? |one )?from the (right|left)\b`, "g"),
    check: (m, n) => {
      const k = Number(m[1]);
      const at = ORDINALS.includes(m[2]) ? ORDINALS.indexOf(m[2]) + 1 : Number(m[2].replace(/\D/g, ""));
      const want = m[3] === "right" ? k + 1 : String(n).length - k;
      return at === want ? null : `the ${placeName(k)} place is the ${ORDINALS[want - 1] ?? `${want}th`} place from the ${m[3]} in ${withCommas(n)}`;
    },
  },
  {
    re: new RegExp(String.raw`\b(?:it|its value|this one|that one|that|this) (?:is|is worth|has a value of|means|stands for|represents) ${V}\b`, "g"),
    check: (m, n, answer) => {
      const v = valueOf(m[1]);
      if (v === answer || v === n) return null;
      const digits = [...Array(String(n).length).keys()];
      if (!/@/.test(m[1]) && v < 10) return digits.some((j) => digitAt(n, j) === v) ? null : `${withCommas(n)} has no digit ${v}`;
      return digits.some((j) => digitAt(n, j) * 10 ** j === v) ? null : `no digit of ${withCommas(n)} is worth ${withCommas(v)}`;
    },
  },
  { re: new RegExp(String.raw`\b(?:the|this|that) digit (?:is|was) ${V}\b`, "g"), check: (m, n) => (/@/.test(m[1]) || valueOf(m[1]) >= 10 ? `a digit is one of 0 to 9, not ${withCommas(valueOf(m[1]))}` : [...Array(String(n).length).keys()].some((j) => digitAt(n, j) === valueOf(m[1])) ? null : `${withCommas(n)} has no digit ${m[1]}`) },
  {
    re: /\b(?:(?:the|this|that) (?:statement|answer|sentence)|it|that)(?: is|'s| was)( not)? (true|false)\b/g,
    check: (m, _n, answer) => {
      if (answer !== "true" && answer !== "false") return "this is not a true-or-false question about this number";
      const said = m[1] ? (m[2] === "true" ? "false" : "true") : m[2];
      return said === answer ? null : `the statement is ${answer}`;
    },
  },
  { re: new RegExp(String.raw`\b(\d+) (?:is|is in|belongs to|goes in) the ${P}${PL}`, "g"), check: (m) => { const [v, k] = [Number(m[1]), Number(m[2])]; return v < 10 || (v % 10 ** k === 0 && v / 10 ** k >= 1 && v / 10 ** k <= 9) ? null : `${withCommas(v)} is not a digit's value in the ${placeName(k)} place`; } },
  {
    re: new RegExp(String.raw`\b(the value of )?the ${PDIGIT} ${NOT} ${BIG} than (the value of )?the ${PDIGIT}`, "g"),
    check: (m, n) => {
      const [ka, kb] = [Number(m[2] ?? m[3]), Number(m[7] ?? m[8])];
      if (!inNumber(n, ka) || !inNumber(n, kb)) return `${withCommas(n)} has no ${placeName(inNumber(n, ka) ? kb : ka)} place`;
      const of = (k: number, value: string | undefined) => digitAt(n, k) * (value ? 10 ** k : 1);
      return compare(of(ka, m[1]), m[5], of(kb, m[6]), m[4] !== "is");
    },
  },
  {
    re: new RegExp(String.raw`\b(the value of )?the ${PDIGIT} ${NOT} (?:the same as|equal to) (the value of )?the ${PDIGIT}`, "g"),
    check: (m, n) => {
      const [ka, kb] = [Number(m[2] ?? m[3]), Number(m[6] ?? m[7])];
      if (!inNumber(n, ka) || !inNumber(n, kb)) return `${withCommas(n)} has no ${placeName(inNumber(n, ka) ? kb : ka)} place`;
      const of = (k: number, value: string | undefined) => digitAt(n, k) * (value ? 10 ** k : 1);
      const [a, b] = [of(ka, m[1]), of(kb, m[5])];
      return (a === b) === (m[4] === "is") ? null : `the ${m[1] ? "value of the " : ""}${placeName(ka)} digit is ${withCommas(a)} and the ${m[5] ? "value of the " : ""}${placeName(kb)} digit is ${withCommas(b)}`;
    },
  },
  {
    re: new RegExp(String.raw`\bthe (?:value|worth) of (?:the )?(\d) ${NOT} ${BIG} than ${D}\b(?! @)`, "g"),
    check: (m, n) => {
      const digits = String(n);
      const d = m[1];
      if (digits.split(d).length !== 2) return `${withCommas(n)} does not hold the digit ${d} once: name its place`;
      const value = Number(d) * 10 ** (digits.length - 1 - digits.indexOf(d));
      return compare(value, m[3], Number(m[4]), m[2] !== "is");
    },
  },
  { re: new RegExp(String.raw`(?<!\b(?:value|worth) of (?:the )?)\b${D} ${NOT} ${BIG} than (?:the )?${D}\b(?! @)`, "g"), check: (m) => compare(Number(m[1]), m[3], Number(m[4]), m[2] !== "is") },
  { re: /(?<!\b(?:value|worth) of (?:the )?)\b(\d+) ?([<>]) ?(\d+)\b/g, check: (m) => compare(Number(m[1]), m[2], Number(m[3])) },
];

const ASKS = /^(?:so |now |ok |okay )?(?:which|what|how|where|can|could|is|are|do|does|did|will|would|why)\b[^.!]*\?$/;
const CLAIM_VERB = /\b(?:is|are|was|were|has|have|holds|shows|means|stands|worth|equals|makes?|gives|tells)\b|=/;

function claimProblems(pkg: OperationPackage, sentence: string): string[] {
  const f = must(pkg);
  const t = normalized(sentence.trim().replace(/[.!]+$/, ""));
  if (t === null) return ["it has number words code cannot read"];
  const referents = referentsOf(t);
  if (referents.length > 1) return [`it talks about ${referents.map(withCommas).join(" and ")} in one sentence: say one number's claims per sentence`];
  const n = referents[0] ?? f.n;
  const answer = n === f.n ? f.answer : null;
  const reads: KindRead[] = [];
  const mask = [...t];
  for (const r of READERS) {
    for (const m of t.matchAll(r.re)) {
      const end = m.index! + m[0].length;
      const problem = r.check(m as RegExpExecArray, n, answer);
      if (problem) reads.push({ problem, text: t, at: m.index!, end });
      for (let i = m.index!; i < end; i++) mask[i] = " ";
    }
  }
  const problems = guardedProblems(reads);
  if (problems.length) return [...new Set(problems)];
  const rest = mask.join("").replace(REFERENT, " ").replace(/\bnot (?:the |a )?\d+(?: @\d)?/g, " ");
  if (ASKS.test(t.trim())) return [];
  const hasNumber = /\b\d+\b/.test(rest.replace(/@\d/g, " "));
  const place = /@\d/.test(rest);
  const family = /\b(?:digit|value|worth|represents?|stands for|counts? (?:for|as))\b/.test(rest);
  const unread =
    (place && hasNumber && CLAIM_VERB.test(rest)) ||
    (family && hasNumber) ||
    (/\b(?:bigger|greater|larger|smaller|less|fewer|more|higher|lower|same as|equal to)\b/.test(rest) && (place || family)) ||
    (/\b(?:true|false)\b/.test(rest) && /\b(?:statement|answer|sentence|it|that)\b/.test(rest));
  return unread ? ["it says something about a place, a digit, a value or the answer that code cannot read: say it as \"the 9 is in the thousands place\" or \"the 9 is worth 9,000\""] : [];
}

function notes(pkg: OperationPackage): string[] {
  const f = must(pkg);
  return [
    `The places of ${withCommas(f.n)} from the right: ${countTo(f.length - 1)}.`,
    "Each place is worth 10 times the place to its right. A digit's value is the digit times its place: the digit 4 in the ten thousands place is worth 4 ten thousands, which is 40,000.",
    `Code checks each place claim against ${withCommas(f.n)}, unless the sentence names another number ("in 847"); a sentence names one number at most.`,
  ];
}

function boardNeeds(pkg: OperationPackage): Record<string, string[]> {
  const f = must(pkg);
  const blank = blankChart(f);
  const needs: Record<string, string[]> = { chart: [] };
  for (let k = 0; k < f.length && k < WHOLE_PLACES.length; k++) needs[`band:${WHOLE_PLACES[k]}`] = ["chart"];
  for (const p of f.parts) {
    if (blank) needs[`digit:${p.place}`] = ["chart"];
    if (f.ask === "value" || f.ask === "sum") needs[`value:${p.place}`] = ["chart", ...(blank ? [`digit:${p.place}`] : [])];
  }
  if (f.ask !== "compare" && typeof f.answer === "number") {
    needs.answer = ["chart", ...(f.ask === "digit" ? (blank ? [`digit:${f.parts[0].place}`] : []) : f.parts.map((p) => `value:${p.place}`))];
  }
  return needs;
}

export const placeValueKind: TutorKind = {
  id: "place-value",
  fits,
  steps,
  numberMeaning,
  workValues,
  streamScope,
  stepQuestion,
  drawings,
  drawingExamples,
  draw,
  boardNeeds,
  noteNeeds: () => ["chart"],
  claimProblems,
  notes,
};
