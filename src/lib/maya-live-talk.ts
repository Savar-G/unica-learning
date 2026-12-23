import { numbersIn } from "@/lib/maya-live-board";
import { asSaid } from "@/lib/maya-live-line";
import type { Spot } from "@/lib/maya-live-math";
import type { TraceTurn } from "@/lib/maya-trace";

export interface Step { text: string; to: number }
export interface Said { from: number; steps: Step[] }
export interface TalkMarks { child: (Said & { turn: number })[]; maya: { spot: Spot; from: number }[] }
export interface Moment { talk: string[]; before: string[] }

const SURE_BEFORE_MS = 400;
const MAYBE_BEFORE_MS = 200;
const CHILD_KEPT = 8;
const MAYA_KEPT = 12;

export const endOf = (said: Said | undefined) => said?.steps.at(-1)?.to ?? said?.from ?? Infinity;
export const mayStart = (from: number) => from + MAYBE_BEFORE_MS;
export const keepMarks = ({ child, maya }: TalkMarks): TalkMarks => ({ child: child.slice(-CHILD_KEPT), maya: maya.slice(-MAYA_KEPT) });

interface Item { child: boolean; text: string; at: number; turn: number }

export type Spelled = (text: string, turn: number, line?: number) => string;
function heardBy(turns: readonly TraceTurn[], spelled: Spelled, spot: Spot, marks: TalkMarks, open: readonly Said[], until: number): Item[] {
  const items: Item[] = [];
  let at = -Infinity;
  const said = (mark: Said, turn: number, whole?: string) => {
    const last = mark.steps.findLastIndex((x) => x.to <= until);
    if (last < 0) return;
    at = mark.steps[last].to;
    items.push({ child: true, text: last === mark.steps.length - 1 && whole ? whole : mark.steps[last].text, at, turn });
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
      at = marks.maya.find((x) => x.spot.turn === turn && x.spot.line === line)?.from ?? at;
      items.push({ child: false, text: spelled(text, turn, line), at, turn });
    });
  });
  if (until !== Infinity) for (const mark of open) said(mark, turns.length);
  return items.map((x, i) => ({ x, i })).sort((a, b) => a.x.at - b.x.at || a.i - b.i).map(({ x }) => x);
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
export function talkBefore(turns: readonly TraceTurn[], spelled: Spelled, spot: Spot, marks: TalkMarks, open: readonly Said[], hide: (text: string) => string): Moment & { other?: Moment } {
  const from = marks.maya.find((x) => x.spot.turn === spot.turn && x.spot.line === spot.line)?.from;
  if (from === undefined) return written(heardBy(turns, spelled, spot, marks, open, Infinity), spot, hide);
  const [sure, maybe] = [from - SURE_BEFORE_MS, from + MAYBE_BEFORE_MS].map((until) => heardBy(turns, spelled, spot, marks, open, until));
  const answers = [sure, maybe].map((items) => items.flatMap((x) => (x.child ? numbersIn(asSaid(x.text)) : [])).at(-1));
  const changed = answers[0] !== undefined && answers[1] !== undefined && answers[0] !== answers[1];
  return { ...written(maybe, spot, hide), ...(changed ? { other: written(sure, spot, hide) } : {}) };
}

const isSaid = (x: Partial<Said> | null | undefined): x is Said => Number.isFinite(x?.from) && Array.isArray(x?.steps) && x.steps.every((s) => typeof s?.text === "string" && Number.isFinite(s.to));
const placed = (x: { spot?: Partial<Spot> } | null) => Number.isSafeInteger(x?.spot?.turn) && Number.isSafeInteger(x?.spot?.line);
export const readSaid = (raw: unknown): Said | null => (isSaid(raw as Said | null) ? (raw as Said) : null);
export function readMarks(raw: unknown): TalkMarks | null {
  const { child, maya } = (typeof raw === "object" && raw !== null ? raw : {}) as Partial<TalkMarks>;
  if (!Array.isArray(child) || !Array.isArray(maya)) return null;
  return { child: child.filter((x) => isSaid(x) && Number.isSafeInteger(x.turn)), maya: maya.filter((x) => placed(x) && Number.isFinite(x.from)) };
}
export { placed };
