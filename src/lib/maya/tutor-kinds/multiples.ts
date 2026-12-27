import { multiplesTo, multipleSteps, type MultipleStep } from "@/lib/question-package-multiples";
import type { OperationPackage } from "@/lib/question-package";
import { sayNumbers } from "../say-check";
import { expressionKey, noteFromEquation, type TutorCommand, type TutorKind, type TutorStepFact } from "../tutor-kind";
import { statements } from "./clauses";

interface Facts { small: number; big: number; lcm: number; shared: number; steps: MultipleStep[] }

const PRINTED = /^LCM\(\d+,\s*\d+\)\s*=\s*[□?]$/;

function factsOf(operation: OperationPackage["operation"]): Facts | null {
  if (operation.kind !== "common-multiple") return null;
  const [a, b] = operation.operands;
  if (![a, b].every((n) => Number.isSafeInteger(n) && n >= 1 && n <= 100) || a === b) return null;
  const steps = multipleSteps([a, b]);
  const lcm = steps.at(-1)!.value;
  return { small: Math.min(a, b), big: Math.max(a, b), lcm, shared: (a * b) / lcm, steps };
}

const goes = (n: number, into: number) => n > 0 && into % n === 0;

function fits(pkg: OperationPackage): boolean {
  const f = factsOf(pkg.operation);
  if (!f || !PRINTED.test(pkg.text.trim()) || pkg.answer.value.type !== "number" || pkg.answer.value.value !== f.lcm) return false;
  const own = pkg.steps.filter((s) => s.kind !== "result");
  return own.length === f.steps.length && own.every((s, i) => s.kind === f.steps[i].kind && "value" in s && s.value === f.steps[i].value);
}

const factsIn = (pkg: OperationPackage): Facts => factsOf(pkg.operation)!;
const list = (ns: readonly number[]) => ns.join(", ");

function steps(pkg: OperationPackage): TutorStepFact[] {
  const { small, big } = factsIn(pkg);
  return factsIn(pkg).steps.map((s) => s.kind === "next-multiple"
    ? { id: s.id, work: `${s.of} + ${s.of} = ${s.value}; ${s.value} is the next multiple of ${s.of}`, result: s.value }
    : { id: s.id, work: `${small} × ${s.value / small} = ${s.value}; ${big} × ${s.value / big} = ${s.value}; ${s.value} is the first number in both lists; the book's way is to list the multiples of both numbers, starting with either one; counting by ${big}s alone and stopping at the first multiple of ${small} is right too`, result: s.value });
}

const listed = ({ small, big, lcm }: Facts) => [...new Set([...multiplesTo(big, lcm), ...multiplesTo(small, lcm)])];

function numberMeaning(pkg: OperationPackage, n: number): string {
  const { small, big, lcm, shared } = factsIn(pkg);
  if (n === lcm) return "the right answer to the whole question";
  if (n === small || n === big) return `a number of the question, not a multiple of both`;
  if (n === small * big) return `a likely mistake: ${small} × ${big} = ${n} is a multiple of both numbers, but not the lowest one`;
  if (goes(lcm, n)) return "a multiple of both numbers, but not the lowest one";
  if (n < lcm && goes(big, n)) return `a multiple of ${big}, but not of ${small}: the child is on the way in the list for ${big}`;
  if (n < lcm && goes(small, n)) return `a multiple of ${small}, but not of ${big}: the child is on the way in the list for ${small}`;
  if (n === shared && shared > 1) return "a likely mistake: the biggest number that goes into both numbers, not the lowest shared multiple";
  if (n === small + big) return "a likely mistake: added the two numbers";
  return "not a value of this question";
}

function workValues(pkg: OperationPackage): number[] {
  const f = factsIn(pkg);
  return listed(f).filter((n) => n === f.lcm || (n !== f.small && n !== f.big));
}

function streamScope(pkg: OperationPackage): { numbers: number[]; expressions: string[] } {
  const f = factsIn(pkg);
  const numbers = [f.small, f.big, ...listed(f)];
  const expressions: string[] = [];
  for (const n of [f.small, f.big]) for (let k = 1; k <= f.lcm / n; k++) {
    numbers.push(k);
    expressions.push(expressionKey([n, k], ["*"]));
    if (k > 1) expressions.push(expressionKey([n * (k - 1), n], ["+"]));
  }
  return { numbers: [...new Set(numbers)], expressions: [...new Set(expressions)] };
}

function stepQuestion(pkg: OperationPackage, done: readonly string[]): string | null {
  const { big, lcm, steps: work } = factsIn(pkg);
  if (lcm === big || done.includes("shared")) return null;
  return work.length > 1 && done.includes("next") ? `What is ${2 * big} plus ${big}?` : `What is ${big} plus ${big}?`;
}

const NOTE = { id: "note", does: "writes one true equation of numbers on the board (\"place\": \"8 + 8 = 16\")" };

function draw(_pkg: OperationPackage, requests: readonly { offer: string; place?: string }[], _drawn: readonly string[], noteId: (i: number) => string): { commands: TutorCommand[]; keys: string[] } {
  void _drawn;
  const commands: TutorCommand[] = [];
  for (const d of requests) {
    const text = d.offer === "note" && d.place ? noteFromEquation(d.place) : null;
    if (text) commands.push({ op: "write", id: noteId(commands.length), text, place: { region: "main" } });
  }
  return { commands, keys: [] };
}

function digits(sentence: string): string {
  let text = sentence.replace(/[‘’ʼ]/g, "'").replace(/[−–]/g, "-");
  for (const t of [...sayNumbers(text)].sort((a, b) => b.at - a.at)) if (t.q && t.q[1] === 1) text = `${text.slice(0, t.at)}${t.q[0]}${text.slice(t.end)}`;
  return text.replace(/\b(?:the )?first (\w+)/gi, "first $1").replace(/\s+/g, " ");
}

const NUMBERS = String.raw`\d+(?:(?:,? and |, | then |, then )\d+)*`;
const IS = String.raw`(?:is|are|=|equals|makes)`;
const NOT = String.raw`( not|n't)?`;
const MULTIPLE = new RegExp(String.raw`(?<![\d+*×-] ?)\b(${NUMBERS}) (?:is|are)${NOT} (?:both |also |even )*(?:an? |the )?(?:next |first |second |third |shared |common |lowest |lowest common |first shared |first common )?multiples? of (?:both )?(\d+)(?: and (?:of )?(\d+))?`, "gi");
const LISTED = new RegExp(String.raw`\bmultiples of (\d+)(?: (?:are|go|start with|include)|:)? ?:? ?(${NUMBERS})`, "gi");
const IN_LIST = new RegExp(String.raw`\b(\d+) is${NOT} (?:also )?in the (?:list for (\d+)|(\d+)s? list)`, "gi");
const IN_BOTH = new RegExp(String.raw`\b(\d+) is${NOT} (?:the first number )?(?:in|on) both(?: lists)?`, "gi");
const INTO = /\b(\d+) (goes|fits|does not go|doesn't go|does not fit|doesn't fit)(?: evenly)? into (\d+)(?: and (?:into )?(\d+))?/gi;
const LOWEST = String.raw`(?:lcm|lowest common multiple|least common multiple|lowest shared multiple|first shared multiple|first common multiple)`;
const OF = String.raw`(?:\s*\(\s*(\d+)\s*,\s*(\d+)\s*\)| of (\d+) and (\d+))?`;
const LCM_IS = new RegExp(String.raw`\b${LOWEST}${OF} ${IS}${NOT} (\d+)(?! (?:plus|minus|times|\+|×))`, "gi");
const IS_LCM = new RegExp(String.raw`(?<![\d+*×-] ?)\b(\d+) is${NOT} (?:the |your |our )?${LOWEST}${OF}`, "gi");
const AFTER = /\b(?:next multiple of (\d+)(?: after (\d+))? is|after (\d+) in the list for (\d+) (?:is|comes)) (\d+)/gi;

const numbersIn = (text: string) => (text.match(/\d+/g) ?? []).map(Number);

function claimProblems(pkg: OperationPackage, sentence: string): string[] {
  const own = factsOf(pkg.operation);
  if (!own) return [];
  const easier = pkg.easierExample ? factsOf(pkg.easierExample.operation) : null;
  const said = statements(digits(sentence));
  if (/^\s*(?:if|when|suppose)\b/i.test(said)) return [];
  const problems: string[] = [];
  const claim = (holds: boolean, negated: boolean, fact: string) => { if (holds === negated) problems.push(fact); };
  const multiple = (n: number, of: number, negated: boolean) => claim(goes(of, n), negated, `${n} ${goes(of, n) ? "is" : "is not"} a multiple of ${of}`);
  for (const [, ns, not, x, y] of said.matchAll(MULTIPLE)) {
    const of = [Number(x), ...(y ? [Number(y)] : [])];
    for (const n of numbersIn(ns)) {
      if (of.length === 1) multiple(n, of[0], !!not);
      else claim(of.every((m) => goes(m, n)), !!not, `${n} ${of.every((m) => goes(m, n)) ? "is" : "is not"} a multiple of both ${of.join(" and ")}`);
    }
  }
  for (const [, of, ns] of said.matchAll(LISTED)) for (const n of numbersIn(ns)) multiple(n, Number(of), false);
  for (const [, n, not, x, y] of said.matchAll(IN_LIST)) multiple(Number(n), Number(x ?? y), !!not);
  for (const [, n, not] of said.matchAll(IN_BOTH)) {
    const both = [own, easier].some((f) => !!f && goes(f.lcm, Number(n)));
    claim(both, !!not, `${n} ${both ? "is" : "is not"} a multiple of both numbers`);
  }
  for (const [, n, how, x, y] of said.matchAll(INTO)) {
    const all = [Number(x), ...(y ? [Number(y)] : [])].every((m) => goes(Number(n), m));
    claim(all, /not|n't/i.test(how), `${n} ${all ? "goes" : "does not go"} into ${[x, y].filter(Boolean).join(" and ")}`);
  }
  const lowest = (n: number, not: boolean, pair: (string | undefined)[]) => {
    const two = pair.filter((v) => v !== undefined).map(Number);
    const right = two.length === 2 ? [factsOf({ kind: "common-multiple", operands: [two[0], two[1]] })?.lcm ?? n] : [own.lcm, ...(easier ? [easier.lcm] : [])];
    claim(right.includes(n), not, right.includes(n) ? `${n} is the lowest common multiple` : `the lowest common multiple is ${right[0]}, not ${n}`);
  };
  for (const [, a, b, c, d, not, n] of said.matchAll(LCM_IS)) lowest(Number(n), !!not, [a, b, c, d]);
  for (const [, n, not, a, b, c, d] of said.matchAll(IS_LCM)) lowest(Number(n), !!not, [a, b, c, d]);
  for (const [, of, after, before, list, n] of said.matchAll(AFTER)) {
    const m = Number(of ?? list);
    const from = after ?? before;
    if (!goes(m, Number(n)) || (from !== undefined && Number(n) !== (Math.floor(Number(from) / m) + 1) * m)) problems.push(`${n} is not the next multiple of ${m}`);
  }
  return [...new Set(problems)];
}

const LIST = new RegExp(String.raw`\d+(?:(?:,? (?:and|or|then) |,? and then |, )\d+)+`, "gi");

function listsAnswer(pkg: OperationPackage, sentence: string): boolean {
  const { small, big, lcm } = factsIn(pkg);
  if (lcm === big) return false;
  return [...digits(sentence).matchAll(LIST)].some(([run]) => {
    const ns = numbersIn(run);
    return ns.includes(lcm) && ns.some((n) => n !== lcm && (goes(small, n) || goes(big, n)));
  });
}

export const multiplesKind: TutorKind = {
  id: "multiples",
  fits,
  steps,
  numberMeaning,
  workValues,
  streamScope,
  stepQuestion,
  drawings: () => [NOTE],
  drawingExamples: (pkg) => { const { big } = factsIn(pkg); return [{ offer: "note", place: `${big} + ${big} = ${2 * big}` }]; },
  draw,
  boardNeeds: () => ({}),
  claimProblems,
  listsAnswer,
  notes: (pkg) => {
    const { small, big, lcm } = factsIn(pkg);
    return [
      "LCM means lowest common multiple. The book's way: list the multiples of both numbers. The first number in both lists is the LCM.",
      `Multiples of ${small}: ${list(multiplesTo(small, lcm))}. Multiples of ${big}: ${list(multiplesTo(big, lcm))}.`,
      ...(lcm === big ? [`${big} is its own first multiple, and it is a multiple of ${small} too.`] : [`A quick way: count by ${big}s and stop at the first multiple of ${small}.`]),
      `A list of multiples from the child is work, not an answer. Never point to the shared number in it: ask which number is in both lists. ${lcm} said alone is not a list. It is the right answer, even when you had just asked for a multiple or a sum: say it is right first, then ask how they found it.`,
      ...(lcm === big
        ? ["Let the child find the numbers in the lists. Say one new multiple at a time, never the whole list to the end."]
        : [`${lcm} is the answer, so it is the child's number to find. Until the child has said ${lcm}, don't say ${lcm} anywhere in your message: not in a list, not as a choice ("Is ${big} or ${lcm} a multiple of ${small}?") and not as the result of a sum. Stop each list before it and ask for the next number: "What is ${lcm - big} plus ${big}?" or "What comes after ${lcm - small} when you count by ${small}s?". Your first sentence can be about a smaller multiple. When the child is still stuck after two hints, say the list for ${small} up to ${lcm - small}, stop there, and ask what comes next. Then ask if that number is in the list for ${big} too.`]),
    ];
  },
};
