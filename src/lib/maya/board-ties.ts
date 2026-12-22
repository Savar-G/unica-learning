import type { OperationPackage } from "@/lib/question-package";
import { sentencesOf } from "./say-check";
import { tutorBoardNumbers, tutorKind, safeCommand } from "./tutor";
import type { TutorCommand } from "./tutor-kind";

export const READ_REASONS = ["no_draw", "unread_sentence", "no_drawing", "not_a_step", "differs", "needs_earlier", "repeat", "unsafe", "other_step", "state_false", "sentence_conflict"] as const;
const BLOCKING: readonly string[] = ["differs", "not_a_step", "needs_earlier", "unsafe", "other_step"];
export type ReadReason = (typeof READ_REASONS)[number];

export interface BoardRead {
  sentence: number;
  clause: string;
  drew: boolean;
  reason?: ReadReason;
}

export interface TiedDrawing {
  sentence: number;
  commands: TutorCommand[];
  keys: string[];
  after: number[];
}

export interface DrawRequest {
  offer: string;
  place?: string;
  sentence?: number;
}

export const legacyDraw = (draw: readonly DrawRequest[] | undefined): boolean => !!draw && draw.length > 0 && draw.every((d) => d.sentence === undefined);

export const noteKey = (text: string) => `note:${text}`;

export interface PriorDrawings { sentences: number; drawings: readonly TiedDrawing[] }
export function deriveDrawings(pkg: OperationPackage, sentences: readonly string[], drawn: readonly string[], sent: readonly string[], noDraw: readonly number[] | "all", noteId: (batch: number, i: number) => string, opener?: (sentence: string) => string | null, prior?: PriorDrawings): { drawings: TiedDrawing[]; reads: BoardRead[] } {
  const kind = tutorKind(pkg);
  const offers = new Set(kind.drawings(pkg).map((d) => d.id));
  const actions = kindActions(pkg);
  const graph = kind.boardNeeds(pkg);
  const noteNeeds = kind.noteNeeds?.(pkg) ?? [];
  const numbers = tutorBoardNumbers(pkg);
  const facts = problemFacts(pkg);
  const steps = facts.steps;
  const drawings: TiedDrawing[] = structuredClone([...(prior?.drawings ?? [])]);
  const reads: BoardRead[] = [];
  const mine: string[] = drawings.flatMap((d) => d.keys);
  const confirmed = drawn.filter((k) => !sent.includes(k));
  const all = () => [...drawn, ...mine];
  sentences.forEach((sentence, at) => {
    if (prior && at < prior.sentences) return;
    const parsed = parseSentence(opener?.(sentence) ?? sentence, facts);
    const said = parsed.clauses.flatMap((c, k) => (c.read && (c.read.type === "action" || c.read.type === "equation") ? [{ k, text: c.text, action: c.read.action }] : []));
    if (said.length === 0) return;
    const skip = (reason: ReadReason) => said.forEach((c) => reads.push({ sentence: at, clause: c.text, drew: false, reason }));
    if (noDraw === "all" || noDraw.includes(at + 1)) return skip("no_draw");
    if (!parsed.ok) return skip("unread_sentence");
    const commands: TutorCommand[] = [];
    const keys: string[] = [];
    const after = new Set<number>();
    const readsFrom = reads.length;
    const mineFrom = mine.length;
    for (const c of said) {
      if (!together(c.k, c.action)) { reads.push({ sentence: at, clause: c.text, drew: false, reason: "other_step" }); continue; }
      const tried = drawClause(c.action);
      if ("reason" in tried) { reads.push({ sentence: at, clause: c.text, drew: false, reason: tried.reason }); continue; }
      reads.push({ sentence: at, clause: c.text, drew: true });
      commands.push(...tried.commands);
      keys.push(...tried.keys);
      mine.push(...tried.keys);
      for (const n of tried.needs) { const d = drawings.findIndex((x) => x.keys.includes(n)); if (d >= 0) after.add(d); }
    }
    const conflict = reads.slice(readsFrom).some((r) => !r.drew && BLOCKING.includes(r.reason ?? ""));
    const board = [...confirmed, ...mine];
    for (const c of parsed.clauses) if (c.read?.type === "reason" && c.read.state) for (const st of c.read.state) {
      for (const k of stateKeys(st.place)) { const d = drawings.findIndex((x) => x.keys.includes(k)); if (d >= 0 && !confirmed.includes(k)) after.add(d); }
    }
    const stateOk = parsed.clauses.every((c) => c.read?.type !== "reason" || !c.read.state || c.read.state.every((st) => placeValue(facts, st.place, board) === st.value));
    if (commands.length && (conflict || !stateOk)) {
      mine.splice(mineFrom);
      for (const r of reads.slice(readsFrom)) if (r.drew) { r.drew = false; r.reason = conflict ? "sentence_conflict" : "state_false"; }
      return;
    }
    if (commands.length) drawings.push({ sentence: at, commands, keys, after: [...after].sort((x, y) => x - y) });

    function together(k: number, a: Action): boolean {
      const S = stepsOf(a, facts);
      return parsed.clauses.every((c, j) => {
        if (j === k || !c.read) return true;
        const r = c.read;
        if (r.type === "lead") return r.binds === null || (S !== null && r.binds.some((b) => S.includes(b)));
        if (r.type === "reason") return S !== null && S.length > 0 && r.binds.some((b) => b <= Math.max(...S));
        const other = stepsOf(r.action, facts);
        if (other === null || S === null) return other === S;
        return other.some((b) => S.includes(b));
      });
    }
    function ready(needs: readonly string[]): string[] | null {
      const fromHere: string[] = [];
      for (const n of needs) {
        if (confirmed.includes(n)) continue;
        if (mine.includes(n)) { fromHere.push(n); continue; }
        return null;
      }
      return fromHere;
    }
    function withIds(cs: readonly TutorCommand[]): TutorCommand[] {
      let i = commands.filter((x) => x.op === "write").length;
      return cs.map((x) => (x.op === "write" ? { ...x, id: noteId(drawings.length, i++) } : x));
    }

    function drawClause(a: Action): { commands: TutorCommand[]; keys: string[]; needs: string[] } | { reason: ReadReason } {
      const match = [...actions].find(([, cs]) => cs.length === 1 && commandAction(cs[0])?.key === a.key);
      if (match) {
        const [key, cs] = match;
        const note = cs[0].op === "write" && typeof cs[0].text === "string" ? noteKey(cs[0].text) : null;
        if (all().includes(key) || (note && all().includes(note))) return { reason: "repeat" };
        const needs = ready(graph[key] ?? []);
        if (!needs) return { reason: "needs_earlier" };
        if (!cs.every((x) => safeCommand(x, numbers))) return { reason: "unsafe" };
        return { commands: withIds(cs), keys: [key, ...(note ? [note] : [])], needs };
      }
      if (a.eq) {
        if (!steps.has(a.key)) return { reason: "not_a_step" };
        if (!offers.has("note")) return { reason: "no_drawing" };
        const eq = a.eq;
        const ascii = eq.operands.map((x, i) => (i === 0 ? String(x) : ` ${eq.ops[i - 1] === "−" ? "-" : eq.ops[i - 1]} ${x}`)).join("");
        const r = kind.draw(pkg, [{ offer: "note", place: `${ascii} = ${eq.result}` }], [...confirmed, ...mine, ...noteNeeds], () => "x");
        const cs = r.commands;
        if (cs.length !== 1 || commandAction(cs[0])?.key !== a.key || typeof cs[0].text !== "string") return { reason: "differs" };
        const note = noteKey(cs[0].text);
        if (all().includes(note)) return { reason: "repeat" };
        const needs = ready(graph[note] ?? noteNeeds);
        if (!needs) return { reason: "needs_earlier" };
        if (!cs.every((x) => safeCommand(x, numbers))) return { reason: "unsafe" };
        return { commands: withIds(cs), keys: [note], needs };
      }
      const type = a.key.split("|")[0];
      return [...actions.values()].some((cs) => cs.some((x) => commandAction(x)?.key.split("|")[0] === type)) ? { reason: "differs" } : { reason: "no_drawing" };
    }
  });
  return { drawings, reads };
}

function stepsOf(a: Action, f: ProblemFacts): number[] | null {
  const [type] = a.key.split("|");
  const at = (p: string | null | undefined) => f.stepInfo.flatMap((st, i) => (p && st.place === p ? [i] : []));
  if (type === "write") {
    const [v] = a.values;
    const p = a.places[0];
    if (!p) return f.stepInfo.flatMap((st, i) => (st.result === v ? [i] : []));
    const exact = at(p).filter((i) => f.stepInfo[i].result === v);
    return exact.length ? exact : at(p);
  }
  if (type === "trade") return at(a.values[0] === 1 ? a.places[1] : a.places[0]);
  if (type === "equation") {
    const own = f.stepInfo.flatMap((st, i) => (st.equations.has(a.key) ? [i] : []));
    return own.length ? own : f.steps.has(a.key) ? [f.stepInfo.length - 1] : [];
  }
  if (type === "place") return at(a.places[0]);
  return null;
}

const SIM_PLACES = ["", "ones", "tens", "hundreds", "thousands", "ten thousands", "hundred thousands", "millions"];

export function kindActions(pkg: OperationPackage): Map<string, TutorCommand[]> {
  const kind = tutorKind(pkg);
  const offers = kind.drawings(pkg).map((d) => d.id).filter((o) => o !== "note");
  const out = new Map<string, TutorCommand[]>();
  const drawn: string[] = [];
  let note = 0;
  for (let round = 0; round < 60; round++) {
    let grew = false;
    for (const offer of offers) for (const place of SIM_PLACES) {
      const r = kind.draw(pkg, [{ offer, place }], drawn, () => `tutor-note-action-${note++}`);
      const fresh = r.keys.filter((k) => !drawn.includes(k) && !k.startsWith("note:"));
      if (fresh.length === 0) continue;
      if (r.keys.length === r.commands.length) r.keys.forEach((k, i) => { if (!out.has(k) && !k.startsWith("note:")) out.set(k, [r.commands[i]]); });
      else if (r.keys.length === 1) out.set(r.keys[0], [...r.commands]);
      drawn.push(...r.keys);
      grew = true;
    }
    if (!grew) break;
  }
  return out;
}

function stepEquations(pkg: OperationPackage): Set<string> {
  const keys = new Set<string>();
  const op = pkg.operation;
  const sign: Record<string, string> = { add: "+", subtract: "−", multiply: "×", divide: "÷" };
  if (op && sign[op.kind] && op.operands.length === 2 && pkg.answer.value.type === "number") keys.add(`equation|${op.operands[0]}${sign[op.kind]}${op.operands[1]}=${pkg.answer.value.value}`);
  for (const st of tutorKind(pkg).steps(pkg)) {
    for (const m of st.work.matchAll(/(\d+(?: [+−×÷] \d+)+) = (\d+)/g)) keys.add(`equation|${m[1].replace(/ /g, "")}=${m[2]}`);
  }
  return keys;
}

interface Action {
  key: string;
  values: number[];
  places: string[];
  eq?: { operands: number[]; ops: string[]; result: number };
}

const PLACES = ["ones", "tens", "hundreds", "thousands", "ten thousands", "hundred thousands"] as const;

function placeOf(word: unknown): string | null {
  if (typeof word !== "string") return null;
  const w = word.replace(/_/g, " ").toLowerCase().trim().replace(/\s+/g, " ");
  const plural = w.endsWith("s") ? w : `${w}s`;
  return (PLACES as readonly string[]).includes(plural) ? plural : null;
}

const SMALL = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

function toNumber(text: string): number | null {
  const t = text.trim();
  if (/^\d{1,3}(?:,\d{3})+$|^\d+$/.test(t)) return Number(t.replace(/,/g, ""));
  let total = 0;
  let part = 0;
  let last: "unit" | "ten" | "scale" | null = null;
  for (const w of t.split(/[- ]+/)) {
    const small = SMALL.indexOf(w);
    const ten = TENS.indexOf(w);
    if (small >= 0) { if (last === "unit") return null; part += small; last = "unit"; }
    else if (ten >= 0) { if (last === "unit" || last === "ten") return null; part += (ten + 2) * 10; last = "ten"; }
    else if (w === "hundred") { if (part === 0 || part >= 100) return null; part *= 100; last = "scale"; }
    else if (w === "thousand") { if (part === 0) return null; total += part * 1000; part = 0; last = "scale"; }
    else return null;
  }
  return last === null ? null : total + part;
}

const NUM_WORDS = [...SMALL, ...TENS, "hundred", "thousand"].join("|");
const N = String.raw`(\d[\d,]*|(?:${NUM_WORDS})(?:[- ](?:${NUM_WORDS}))*)`;
const OP_WORDS = String.raw`plus|minus|times|multiplied by|divided by|take away|[+\-−–×*÷/]|x`;
const PL = String.raw`(hundred thousands?|ten thousands?|thousands?|hundreds?|tens?|ones?)`;
const AT = String.raw`(?: place| column)?`;
const WHO = String.raw`(?:(?:we|you|let's|let us|i'll|i will) )?(?:can )?`;

const OP_OF: Record<string, string> = { plus: "+", "+": "+", minus: "−", "take away": "−", "-": "−", "−": "−", "–": "−", times: "×", "multiplied by": "×", "×": "×", x: "×", "*": "×", "divided by": "÷", "÷": "÷", "/": "÷" };

function equationAction(expression: string, result: string): Action | null {
  const parts = expression.trim().split(new RegExp(String.raw` (${OP_WORDS}) `));
  if (parts.length < 3 || parts.length % 2 === 0) return null;
  const operands = parts.filter((_, i) => i % 2 === 0).map(toNumber);
  const ops = parts.filter((_, i) => i % 2 === 1).map((o) => OP_OF[o]);
  const r = toNumber(result);
  if (r === null || operands.some((x) => x === null) || ops.some((o) => !o)) return null;
  const key = `equation|${operands.map((x, i) => (i === 0 ? String(x) : `${ops[i - 1]}${x}`)).join("")}=${r}`;
  return { key, values: [...(operands as number[]), r], places: [], eq: { operands: operands as number[], ops, result: r } };
}

const write = (value: number | null, place: string | null | undefined): Action | null =>
  value === null || (place !== undefined && place !== null && !placeOf(place)) ? null : { key: `write|${value}|${place ? placeOf(place) : "-"}`, values: [value], places: place ? [placeOf(place)!] : [] };

const trade = (fromPlace: string, give: number | null, toPlace: string, get: number | null): Action | null => {
  const from = placeOf(fromPlace);
  const to = placeOf(toPlace);
  return from && to && give !== null && get !== null ? { key: `trade|${give} ${from}|${get} ${to}`, values: [give, get], places: [from, to] } : null;
};

const FORMS: { re: RegExp; read: (m: RegExpMatchArray) => Action | null }[] = [
  { re: new RegExp(String.raw`^((?:${N.slice(1, -1)})(?: (?:${OP_WORDS}) (?:${N.slice(1, -1)}))+) (?:is|equals|makes|gives|=) ${N}$`), read: (m) => equationAction(m[1], m[2]) },
  { re: new RegExp(String.raw`^${WHO}(?:write|put) (?:a |the )?${N}(?: (?:in|into|under|below) the ${PL}${AT})?$`), read: (m) => write(toNumber(m[1]), m[2] ?? null) },
  { re: new RegExp(String.raw`^(?:the )?${N} goes (?:in|into) the ${PL}${AT}$`), read: (m) => write(toNumber(m[1]), m[2]) },
  { re: new RegExp(String.raw`^the ${PL} digit is ${N}$`), read: (m) => write(toNumber(m[2]), m[1]) },
  { re: new RegExp(String.raw`^${WHO}(?:trade|regroup|exchange|borrow|carry) (?:a |the )?${N} ${PL} (?:for|into) ${N} ${PL}$`), read: (m) => trade(m[2], toNumber(m[1]), m[4], toNumber(m[3])) },
  { re: new RegExp(String.raw`^${WHO}(?:look at|see) the ${PL}${AT}$`), read: (m) => (placeOf(m[1]) ? { key: `place|${placeOf(m[1])}`, values: [], places: [placeOf(m[1])!] } : null) },
  { re: new RegExp(String.raw`^${WHO}(?:put|write) ${N} in (?:a|the) (?:place value |place-value )?(?:place )?chart$`), read: (m) => {
    const n = toNumber(m[1]);
    return n === null ? null : { key: `chart|${n}`, values: [n], places: [] };
  } },
  { re: new RegExp(String.raw`^${WHO}(?:share|divide|split) ${N} (?:into|by|between|among) ${N}(?: (?:equal )?groups)?$`), read: (m) => {
    const a = toNumber(m[1]);
    const b = toNumber(m[2]);
    return a === null || b === null ? null : { key: `divide|${a}|${b}`, values: [a, b], places: [] };
  } },
];

export interface ProblemFacts {
  numbers: ReadonlySet<number>;
  states: ReadonlySet<string>;
  steps: ReadonlySet<string>;
  stepInfo: readonly { place: string | null; numbers: ReadonlySet<number>; equations: ReadonlySet<string>; result: number | null }[];
  printed: Readonly<Record<string, number>> | null;
}

const stateKeys = (place: string): string[] => {
  const right = PLACES[PLACES.indexOf(place as (typeof PLACES)[number]) - 1];
  return [`trade:${place}`, ...(right ? [`trade:${right}`] : [])];
};
export function placeValue(f: ProblemFacts, place: string, keys: readonly string[]): number | null {
  const printed = f.printed?.[place];
  if (printed === undefined) return null;
  const right = PLACES[PLACES.indexOf(place as (typeof PLACES)[number]) - 1];
  return printed + (keys.includes(`trade:${place}`) ? 10 : 0) - (right && keys.includes(`trade:${right}`) ? 1 : 0);
}

const PLACE_VALUE: Record<string, number> = { ones: 1, tens: 10, hundreds: 100, thousands: 1000, "ten thousands": 10000, "hundred thousands": 100000 };

export function problemFacts(pkg: OperationPackage): ProblemFacts {
  const ops = (pkg.operation?.operands ?? []).filter((x): x is number => typeof x === "number");
  const states = new Set<string>();
  let printed: Record<string, number> | null = null;
  if (pkg.operation?.kind === "subtract" && ops.length === 2 && ops.every((x) => Number.isInteger(x) && x >= 0) && ops[0] >= ops[1]) {
    printed = Object.fromEntries([...String(ops[0])].reverse().flatMap((d, i) => (PLACES[i] ? [[PLACES[i], Number(d)]] : [])));
    const top = [...String(ops[0])].reverse().map(Number);
    const bottom = [...String(ops[1])].reverse().map(Number);
    const history = top.map((d) => [d]);
    const cur = [...top];
    for (let i = 0; i < cur.length; i++) {
      if (cur[i] >= (bottom[i] ?? 0)) continue;
      const j = cur.findIndex((d, k) => k > i && d > 0);
      if (j < 0) break;
      for (let k = j; k > i; k--) {
        if (k === j) cur[k] -= 1;
        else { cur[k] += 10; history[k].push(cur[k]); cur[k] -= 1; }
        history[k].push(cur[k]);
      }
      cur[i] += 10;
      history[i].push(cur[i]);
    }
    history.forEach((h, i) => {
      const place = PLACES[i];
      if (place) for (let a = 0; a < h.length; a++) for (let b = a + 1; b < h.length; b++) if (h[a] !== h[b]) states.add(`${place}|${h[a]}|${h[b]}`);
    });
  }
  const stepInfo = tutorKind(pkg).steps(pkg).map((st) => ({
    place: placeOf(st.place ?? null),
    numbers: new Set<number>([...[...st.work.matchAll(/\d+/g)].map((m) => Number(m[0])), ...(typeof st.result === "number" ? [st.result] : [])]),
    equations: new Set([...st.work.matchAll(/(\d+(?: [+−×÷] \d+)+) = (\d+)/g)].map((m) => `equation|${m[1].replace(/ /g, "")}=${m[2]}`)),
    result: typeof st.result === "number" ? st.result : null,
  }));
  return { numbers: new Set(ops), states, steps: stepEquations(pkg), stepInfo, printed };
}

const REASONS: { re: RegExp; holds: (m: RegExpMatchArray, f: ProblemFacts) => boolean; binds: (m: RegExpMatchArray, f: ProblemFacts) => number[]; state?: (m: RegExpMatchArray) => { place: string; value: number }[] }[] = [
  { re: new RegExp(String.raw`^(?:you|we) (?:can't|cannot|can not) take ${N}(?: ${PL})? (?:away )?from ${N}(?: ${PL})?$`), holds: (m) => lessThan(m[3], m[1]) && (m[2] === undefined || m[4] === undefined || placeOf(m[2]) === placeOf(m[4])), binds: (m, f) => withNumbers(f, [m[1], m[3]], m[2] ?? m[4]) },
  { re: new RegExp(String.raw`^${N} is (?:smaller|less) than ${N}$`), holds: (m) => lessThan(m[1], m[2]), binds: (m, f) => withNumbers(f, [m[1], m[2]]) },
  { re: new RegExp(String.raw`^${N} is (?:bigger|greater|more) than ${N}$`), holds: (m) => lessThan(m[2], m[1]), binds: (m, f) => withNumbers(f, [m[1], m[2]]) },
  { re: new RegExp(String.raw`^(?:the )?${N} ${PL} (?:become|becomes|became|turn into|turns into|turned into|change to|changes to|changed to|are now|is now) ${N} ${PL}$`), binds: (m, f) => atPlaces(f, [placeOf(m[2]), rightOf(placeOf(m[2]))]), state: (m) => stateOf([[m[4], m[3]]]), holds: (m, f) => {
    const a = toNumber(m[1]);
    const b = toNumber(m[3]);
    const p = placeOf(m[2]);
    return a !== null && b !== null && p !== null && placeOf(m[4]) === p && f.states.has(`${p}|${a}|${b}`);
  } },
  { re: new RegExp(String.raw`^(?:now )?the ${PL} (?:are|is)(?: now)? ${N}$`), binds: (m, f) => atPlaces(f, [placeOf(m[1]), rightOf(placeOf(m[1]))]), state: (m) => stateOf([[m[1], m[2]]]), holds: (m, f) => {
    const p = placeOf(m[1]);
    const n = toNumber(m[2]);
    return p !== null && n !== null && [...f.states].some((k) => k.startsWith(`${p}|`) && k.endsWith(`|${n}`));
  } },
  { re: new RegExp(String.raw`^${N} ${PL} (${OP_WORDS}) ${N} ${PL} (?:is|equals|makes|leaves|gives) ${N} ${PL}$`), binds: (m, f) => {
    const a = equationAction(`${m[1]} ${m[3]} ${m[4]}`, m[6]);
    return a ? f.stepInfo.flatMap((st, i) => (st.place === placeOf(m[2]) && st.equations.has(a.key) ? [i] : [])) : [];
  }, holds: (m, f) => {
    const places = [m[2], m[5], m[7]].map(placeOf);
    if (places.some((p) => p === null || p !== places[0])) return false;
    const a = equationAction(`${m[1]} ${m[3]} ${m[4]}`, m[6]);
    return a !== null && f.steps.has(a.key);
  } },
  { re: new RegExp(String.raw`^${N} (?:is|equals|makes) ${N} ${PL} and ${N} ${PL}$`), binds: (m, f) => atPlaces(f, [placeOf(m[3]), placeOf(m[5])]), state: (m) => stateOf([[m[3], m[2]], [m[5], m[4]]]), holds: (m, f) => {
    const [n, a, b] = [toNumber(m[1]), toNumber(m[2]), toNumber(m[4])];
    const [p, q] = [placeOf(m[3]), placeOf(m[5])];
    return n !== null && a !== null && b !== null && p !== null && q !== null && p !== q && f.numbers.has(n) && a * PLACE_VALUE[p] + b * PLACE_VALUE[q] === n;
  } },
];
const stateOf = (pairs: readonly [string, string][]) => pairs.map(([p, n]) => ({ place: placeOf(p) ?? "?", value: toNumber(n) ?? Number.NaN }));
const lessThan = (a: string, b: string) => { const x = toNumber(a); const y = toNumber(b); return x !== null && y !== null && x < y; };
const PLACE_ORDER = ["ones", "tens", "hundreds", "thousands", "ten thousands", "hundred thousands"];
const rightOf = (p: string | null) => (p && PLACE_ORDER.indexOf(p) > 0 ? PLACE_ORDER[PLACE_ORDER.indexOf(p) - 1] : null);
const atPlaces = (f: ProblemFacts, places: readonly (string | null)[]) => f.stepInfo.flatMap((st, i) => (st.place !== null && places.includes(st.place) ? [i] : []));
const withNumbers = (f: ProblemFacts, nums: readonly string[], place?: string) => {
  const ns = nums.map(toNumber);
  const p = place === undefined ? null : placeOf(place);
  return ns.some((n) => n === null) ? [] : f.stepInfo.flatMap((st, i) => (ns.every((n) => st.numbers.has(n!)) && (p === null || st.place === p) ? [i] : []));
};

const LEAD_INS: RegExp[] = [
  /^(?:let's|let us) (?:show|draw|put|write) (?:it|this|that|them|the rows|the trade|the steps|the work)(?: on the board)?$/,
  /^(?:look|watch)$/,
  /^(?:we|let's|let us) (?:borrow|trade|regroup)$/,
];
const PLACE_LEAD_INS: RegExp[] = [
  /^(?:the|on to the|over to the) (hundred thousands|ten thousands|thousands|hundreds|tens|ones)(?: place| column)?$/,
  /^(?:let's |let us |we )?(?:start|begin) with the (hundred thousands|ten thousands|thousands|hundreds|tens|ones)(?: place| column)?$/,
];

const LEAD = /^(?:(?:so|now|then|first|next|okay|ok|and|alright|\{name\}),?\s+)+/;

type Clause = { type: "action"; action: Action } | { type: "equation"; action: Action; holds: boolean } | { type: "reason"; binds: number[]; state?: { place: string; value: number }[] } | { type: "lead"; binds: number[] | null };

function holds(key: string): boolean {
  const m = /^equation\|(.+)=(\d+)$/.exec(key);
  if (!m) return false;
  const tokens = m[1].match(/\d+|[+−×÷]/g) ?? [];
  let total = 0;
  let term = Number(tokens[0]);
  let sign = 1;
  for (let i = 1; i < tokens.length; i += 2) {
    const op = tokens[i];
    const n = Number(tokens[i + 1]);
    if (op === "×") term *= n;
    else if (op === "÷") { if (n === 0 || term % n !== 0) return false; term /= n; }
    else { total += sign * term; sign = op === "+" ? 1 : -1; term = n; }
  }
  return total + sign * term === Number(m[2]);
}

function readClause(clause: string, facts: ProblemFacts): Clause | null {
  if (LEAD_INS.some((r) => r.test(clause))) return { type: "lead", binds: null };
  for (const r of PLACE_LEAD_INS) {
    const m = clause.match(r);
    if (m) return { type: "lead", binds: atPlaces(facts, [placeOf(m[1])]) };
  }
  for (const f of FORMS) {
    const m = clause.match(f.re);
    if (!m) continue;
    const a = f.read(m);
    if (!a) return null;
    return a.key.startsWith("equation|") ? { type: "equation", action: a, holds: holds(a.key) } : { type: "action", action: a };
  }
  for (const r of REASONS) {
    const m = clause.match(r.re);
    if (m) return r.holds(m, facts) ? { type: "reason", binds: r.binds(m, facts), ...(r.state ? { state: r.state(m) } : {}) } : null;
  }
  return null;
}

function parseSentence(sentence: string, facts: ProblemFacts): { ok: boolean; clauses: { text: string; read: Clause | null }[] } {
  const s = sentence.trim().replace(/[’‘]/g, "'").toLowerCase();
  const parts = s.replace(/[.!?]+[')\]]*$/, "").split(/,\s+|;\s+|:\s+|\s+(?=(?:so|but|then|because)\s)/).map((c) => `${c.trim()} `.replace(LEAD, "").trim()).filter(Boolean);
  const clauses = parts.map((text) => ({ text, read: readClause(text, facts) }));
  const ok = !/[?"“”]/.test(s) && clauses.every((c) => c.read !== null && !(c.read.type === "equation" && !c.read.holds));
  return { ok, clauses };
}

function commandAction(c: TutorCommand): Action | null {
  const target = typeof c.target === "object" && c.target !== null ? (c.target as Record<string, unknown>) : {};
  const num = (v: unknown) => (typeof v === "string" && /^\d+$/.test(v) ? Number(v) : typeof v === "number" && Number.isInteger(v) ? v : null);
  switch (c.op) {
    case "put":
      return write(num(c.value), target.part === "cell" ? (placeOf(target.column) ?? "?") : null);
    case "write": {
      const m = typeof c.text === "string" ? /^(.+?) = (\d+)$/.exec(c.text) : null;
      return m ? equationAction(m[1], m[2]) : null;
    }
    case "regroup":
      return typeof c.from !== "string" || typeof c.to !== "string" ? null : c.kind === "borrow" ? trade(c.from, 1, c.to, 10) : c.kind === "carry" ? trade(c.from, 10, c.to, 1) : null;
    case "division": {
      const a = num(c.dividend);
      const b = num(c.divisor);
      return a === null || b === null ? null : { key: `divide|${a}|${b}`, values: [a, b], places: [] };
    }
    case "place_chart": {
      const n = num(c.number);
      return n === null ? null : { key: `chart|${n}`, values: [n], places: [] };
    }
    case "mark": {
      const p = typeof target.piece === "string" ? placeOf(target.piece.replace(/^band-/, "")) : null;
      return p ? { key: `place|${p}`, values: [], places: [p] } : null;
    }
    default:
      return null;
  }
}

export function sentenceCueWord(text: string, index: number): number {
  const words = (t: string) => t.match(/\S+/g) ?? [];
  const all = words(text).length;
  const sentences = sentencesOf(text);
  const upTo = words(sentences.slice(0, Math.max(0, index) + 1).join(" ")).length;
  return Math.max(1, Math.min(all, upTo));
}
