import { reuseRead } from "@/lib/maya/read-reuse";
import { numbersIn as parseNumbers } from "@/lib/maya-live-board";
import { answersIn, asSaid, NEXT_NUMBER, twoHalves } from "@/lib/maya-live-line";
import { spotId, type Spot } from "@/lib/maya-live-math";
import type { TraceTurn } from "@/lib/maya-trace";

export interface Step { text: string; to: number; from?: number; early?: number }
export interface Said { from: number; steps: Step[] }
export interface MayaMark { spot: Spot; from: number; to?: number }
export interface TalkMarks { child: (Said & { turn: number })[]; maya: MayaMark[] }
export interface Moment { talk: string[]; before: string[] }
export type OtherMoment = Moment & { order?: true };

const SURE_BEFORE_MS = 400;
const MAYBE_BEFORE_MS = 200;
// External (GPT-Live, measured 2026-12-23): Maya's words are marked about 900 ms before they are heard. A child's first word is marked up to 380 ms before it really starts.
export const HEARD_AFTER_MS = 900;
export const CHILD_EARLY_MS = 400;
const ONE_NUMBER_MS = 1_000;
const CHILD_KEPT = 8;
const MAYA_KEPT = 12;

export const endOf = (said: Said | undefined) => said?.steps.at(-1)?.to ?? said?.from ?? Infinity;
export const earliest = ({ from, steps }: Said) => Math.min(from, ...steps.map((x) => x.early ?? from));
export const mayStart = (from: number) => from + MAYBE_BEFORE_MS;
export type Hearing = "all" | "part" | "none";
export const hearing = ({ from, to = from }: Pick<MayaMark, "from" | "to">, childFrom: number): Hearing =>
  to + HEARD_AFTER_MS <= childFrom ? "all" : from + HEARD_AFTER_MS < childFrom + CHILD_EARLY_MS ? "part" : "none";
export const keepMarks = ({ child, maya }: TalkMarks): TalkMarks => ({ child: child.slice(-CHILD_KEPT), maya: maya.slice(-MAYA_KEPT) });

interface Item { child: boolean; text: string; at: number; turn: number }

const inOneBreath = (items: readonly Item[]): Item[] => items.reduce<Item[]>((all, x) => {
  const last = all.at(-1);
  const joined = last?.child && x.child && x.at - last.at <= ONE_NUMBER_MS + CHILD_EARLY_MS ? twoHalves(last.text, x.text) : null;
  return joined ? [...all.slice(0, -1), { ...last!, text: joined }] : [...all, x];
}, []);

type NumbersIn = (text: string) => readonly number[];

function answeredAt({ from, steps }: Said, last: number, numbersIn: NumbersIn): number {
  const count = (i: number) => numbersIn(asSaid(steps[i].text)).length;
  let first = last;
  if (count(last)) while (first > 0 && count(first - 1) === count(last)) first--;
  return (count(last) ? steps[first].from : undefined) ?? steps[first - 1]?.to ?? from;
}

function growing(steps: readonly Step[], i: number, numbersIn: NumbersIn): boolean {
  if (i + 1 >= steps.length || steps[i + 1].to - steps[i].to > ONE_NUMBER_MS) return false;
  const [now, next] = [steps[i], steps[i + 1]].map((x) => numbersIn(asSaid(x.text)));
  return now.length > 0 && now.length === next.length && now.at(-1) !== next.at(-1);
}

const lastBy = (steps: readonly Step[], until: number, numbersIn: NumbersIn, maybe: boolean): number => {
  let last = steps.findLastIndex((x) => (maybe ? x.early ?? x.to : x.to) <= until);
  while (last >= 0 && growing(steps, last, numbersIn)) last++;
  return last;
};

export interface Swap { turn: number; spot: Spot }
export const swapsOf = (child: TalkMarks["child"], maya: readonly MayaMark[]): Swap[] => child.flatMap(({ turn, steps }) => {
  const numbersAt = (i: number) => (i < 0 ? [] : answersIn(steps[i].text));
  const all = numbersAt(steps.length - 1);
  if (!all.length) return [];
  return maya.flatMap(({ spot, from }) => {
    const last = lastBy(steps, mayStart(from), parseNumbers, true);
    const [line, heard] = [steps.at(-1)!.text, steps[last]?.text ?? ""];
    const before = line.startsWith(heard) ? answersIn(heard + line.slice(heard.length).split(NEXT_NUMBER)[0]) : steps.slice(0, last + 1).map((_, i) => numbersAt(i)).findLast((x) => x.length) ?? [];
    const after = all.slice(Math.max(0, before.length - 1)).some((n) => n !== before.at(-1));
    return after === turn > spot.turn ? [] : [{ turn, spot }];
  });
});

export type Spelled = (text: string, turn: number, line?: number) => string;
function heardBy(turns: readonly TraceTurn[], spelled: Spelled, spot: Spot, marks: TalkMarks, open: readonly Said[], numbersIn: NumbersIn, until: number, late = false, maybe = false): Item[] {
  const items: Item[] = [];
  const spoken = new Map<Item, MayaMark>();
  const froms = new Map<Item, number>();
  let at = -Infinity;
  const said = (mark: Said, turn: number, whole?: string) => {
    const last = lastBy(mark.steps, until, numbersIn, maybe);
    if (last < 0) return;
    at = answeredAt(mark, last, numbersIn);
    items.push({ child: true, text: last === mark.steps.length - 1 && whole ? whole : mark.steps[last].text, at, turn });
    froms.set(items.at(-1)!, mark.from);
  };
  turns.forEach((t, turn) => {
    if (t.kind === "child") {
      const mark = until === Infinity ? undefined : marks.child.find((x) => x.turn === turn);
      if (mark) return said(mark, turn, spelled(t.text, turn));
      if (turn < spot.turn) items.push({ child: true, text: spelled(t.text, turn), at, turn });
    }
    if (t.kind !== "maya" || turn > spot.turn) return;
    t.output?.say.forEach((text, line) => {
      if (turn === spot.turn && line >= spot.line) return;
      const mark = until === Infinity ? undefined : marks.maya.find((x) => x.spot.turn === turn && x.spot.line === line);
      at = mark ? mark.from + HEARD_AFTER_MS : at;
      items.push({ child: false, text: spelled(text, turn, line), at, turn });
      if (mark && (text.includes("?") || numbersIn(text).length > 0)) spoken.set(items.at(-1)!, mark);
    });
  });
  if (until !== Infinity) for (const mark of open) said(mark, turns.length);
  const inOrder = () => items.map((x, i) => ({ x, i })).sort((a, b) => a.x.at - b.x.at || a.i - b.i).map(({ x }) => x);
  if (!late) return inOneBreath(inOrder());
  const unclear = (line: Item) => [...spoken].filter(([x, mark]) => hearing(mark, froms.get(line)!) !== "all" && x.at < line.at + CHILD_EARLY_MS).map(([x]) => x.at);
  const lines = [...froms.keys()].filter((x) => unclear(x).length > 0);
  const answer = lines.findLast((x) => numbersIn(asSaid(x.text)).length > 0) ?? lines.at(-1);
  if (answer) {
    const [now, first, last] = [inOrder().indexOf(answer), Math.min(...unclear(answer)), Math.max(...unclear(answer))];
    const after = inOrder().slice(0, now).some((x) => unclear(answer).includes(x.at) && spoken.has(x));
    answer.at = after ? first - 0.5 : last + 0.5;
  }
  return inOneBreath(inOrder());
}

function written(items: readonly Item[], spot: Spot, hide: (text: string) => string): Moment {
  const first = items.findLastIndex((x) => x.child || x.turn !== spot.turn) + 1;
  const talk: { text: string; turn: number | null }[] = [];
  for (const { child, text, turn } of items.slice(0, first)) {
    const last = talk.at(-1);
    if (!child && last?.turn === turn) last.text += ` ${hide(text)}`;
    else talk.push({ text: `${child ? "Child" : "Maya"}: ${hide(text)}`, turn: child ? null : turn });
  }
  return { talk: talk.map((x) => x.text), before: items.slice(first).map((x) => hide(x.text)) };
}

// External (GPT-Live, measured 2026-12-23): after the worker's shift, the end of a child's word is marked between 380 ms before and 20 ms after its real end, in steps of 200 ms.
export function talkBefore(turns: readonly TraceTurn[], spelled: Spelled, spot: Spot, marks: TalkMarks, open: readonly Said[], hide: (text: string) => string, numbersIn: NumbersIn = parseNumbers): Moment & { other?: OtherMoment } {
  const from = marks.maya.find((x) => x.spot.turn === spot.turn && x.spot.line === spot.line)?.from;
  if (from === undefined) return written(heardBy(turns, spelled, spot, marks, open, numbersIn, Infinity), spot, hide);
  const at = (until: number, late = false) => heardBy(turns, spelled, spot, marks, open, numbersIn, from + until, late, until === MAYBE_BEFORE_MS);
  const [sure, maybe] = [at(-SURE_BEFORE_MS), at(MAYBE_BEFORE_MS)];
  const answers = [sure, maybe].map((items) => items.flatMap((x) => (x.child ? numbersIn(asSaid(x.text)) : [])).at(-1));
  const changed = answers[0] !== undefined && answers[1] !== undefined && answers[0] !== answers[1];
  const [main, late] = [maybe, at(MAYBE_BEFORE_MS, true)].map((items) => written(items, spot, hide));
  if (changed) return { ...main, other: written(at(-SURE_BEFORE_MS, true), spot, hide) };
  return { ...main, ...(JSON.stringify(main) === JSON.stringify(late) ? {} : { other: { ...late, order: true } }) };
}

function reuseByText<T extends string | readonly number[]>(read: (text: string) => T) {
  const values = new Map<string, T>();
  return (text: string) => reuseRead(values, text, () => read(text), (value) => value);
}

export function recoverMoments(moments: Map<string, string>, turns: readonly TraceTurn[], spelled: Spelled, marks: TalkMarks, hide: (text: string) => string): void {
  if (marks.maya.length === 0) return;
  const numbersIn = reuseByText(parseNumbers);
  const redact = reuseByText(hide);
  for (const { spot } of marks.maya) {
    const { talk, before, other } = talkBefore(turns, spelled, spot, marks, [], redact, numbersIn);
    moments.set(spotId(spot), JSON.stringify([talk, before, other]));
  }
}

const isSaid = (x: Partial<Said> | null | undefined): x is Said => Number.isFinite(x?.from) && Array.isArray(x?.steps) && x.steps.every((s) => typeof s?.text === "string" && Number.isFinite(s.to) && [s.from, s.early].every((at) => at === undefined || Number.isFinite(at)));
const placed = (x: { spot?: Partial<Spot> } | null) => Number.isSafeInteger(x?.spot?.turn) && Number.isSafeInteger(x?.spot?.line);
export const readSaid = (raw: unknown): Said | null => (isSaid(raw as Said | null) ? (raw as Said) : null);
export function readMarks(raw: unknown): TalkMarks | null {
  const { child, maya } = (typeof raw === "object" && raw !== null ? raw : {}) as Partial<TalkMarks>;
  if (!Array.isArray(child) || !Array.isArray(maya)) return null;
  return { child: child.filter((x) => isSaid(x) && Number.isSafeInteger(x.turn)), maya: maya.filter((x) => placed(x) && Number.isFinite(x.from)).map(({ to, ...x }) => ({ ...x, ...(Number.isFinite(to) ? { to } : {}) })) };
}
export { placed };
