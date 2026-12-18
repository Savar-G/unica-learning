import { sentenceProblems, type SentencePiece } from "./copy-rules";
import { exemptFromRule, gradeNumber, placeholderKind, renderSlot, SLOT_TYPES, type SlotName, type SlotNamesIn, type SlotValue } from "./slots";
import { WORDING, type WordingKey } from "./table";
import { isProductionRuntime } from "./topic-names";

export type TextMissingReason = "no-template" | "no-value" | "bad-value" | "placeholder" | "bad-counts" | "mismatch" | "copy-rule";

export const UNKNOWN_KEY = "(unknown key)";

export interface TextMissingEvent {
  event: "report_text_missing";
  key: string;
  slot?: string;
  reason: TextMissingReason;
}

export type TextMissingSink = (event: TextMissingEvent) => void;

export const CHECK_SLOTS = {
  "where.at": ["S"],
  "where.startWork": ["level"],
  "where.goalTimingMonths": ["W", "G"],
  "where.ahead": ["S"],
  "where.aheadMore": ["S"],
} as const satisfies Partial<Record<WordingKey, readonly SlotName[]>>;

type CheckSlotsOf<K extends WordingKey> = K extends keyof typeof CHECK_SLOTS ? (typeof CHECK_SLOTS)[K][number] : never;
type PrintedSlotsOf<K extends WordingKey> = SlotNamesIn<(typeof WORDING)[K]["text"]>;
type PrintedSlots<K extends WordingKey> = { readonly [N in PrintedSlotsOf<K>]?: SlotValue<N> | null };

export type SlotsOf<K extends WordingKey> = [PrintedSlotsOf<K> | CheckSlotsOf<K>] extends [never]
  ? { readonly [field: string]: never }
  : [CheckSlotsOf<K>] extends [never]
    ? PrintedSlots<K>
    : PrintedSlots<K> & { readonly [N in CheckSlotsOf<K>]: SlotValue<N> | null };

export type FillArgs = { [K in WordingKey]: [key: K, slots: SlotsOf<K>, options?: FillOptions] }[WordingKey];

export interface FillOptions {
  onMissing?: TextMissingSink;
  allowPlaceholders?: boolean;
}

const SLOT = /\[([A-Za-z]+)\]/g;

export function slotsOfText(text: string): string[] {
  return [...text.matchAll(SLOT)].map((m) => m[1]);
}

export const logReportTextMissing: TextMissingSink = (event) => {
  console.warn(`[report] ${event.event}`, JSON.stringify(event));
};

const NUMBERED_LEVEL_KEYS: ReadonlySet<string> = new Set(["where.behind", "where.at", "where.ahead", "where.aheadMore", "where.startWork", "full.level"]);
const CALC_LEVEL_KEYS: ReadonlySet<string> = new Set(["where.aheadCalc", "full.levelCalc"]);

function gradesAgree(key: string, values: Readonly<Record<string, unknown>>): boolean {
  if (key === "where.goalTimingMonths" || key === "reach.goalMonths" || key === "reach.goalPace" || key === "reach.goalCatchUpMonths" || key === "reach.goalCatchUpPace") {
    const work = gradeNumber(String(values.W));
    const goal = gradeNumber(String(values.G));
    return work !== null && goal !== null && goal > work;
  }
  const level = String(values.level ?? "");
  if (CALC_LEVEL_KEYS.has(key)) return level.startsWith("Calc ");
  if (!NUMBERED_LEVEL_KEYS.has(key)) return true;
  const w = gradeNumber(String(values.W));
  if (!level.startsWith("Level ") || !String(values.W).startsWith("Grade ") || gradeNumber(level) !== w || w === null) return false;
  if (key === "where.startWork" || key === "full.level") return true;
  const s = gradeNumber(String(values.S));
  if (s === null) return false;
  if (key === "where.behind") return s > w;
  if (key === "where.at") return s === w;
  if (key === "where.ahead") return w - s === 1;
  return w - s === values.k;
}

function countsHold(key: string, values: Readonly<Record<string, unknown>>): boolean {
  if (key === "found.right") return typeof values.a === "number" && values.a >= 1 && typeof values.r === "number" && values.r <= values.a;
  if (key === "reach.workbookStart") return typeof values.N === "number" && typeof values.i === "number" && values.i >= 1 && values.i <= values.N;
  if (key === "included.viewerPage") return typeof values.n === "number" && typeof values.i === "number" && values.i >= 1 && values.i <= values.n;
  return true;
}

export function fillWording(...[key, slots, options]: FillArgs): string | null {
  return fill(key, slots as Readonly<Record<string, unknown>>, options ?? {});
}

function fill(key: string, slots: Readonly<Record<string, unknown>>, options: FillOptions): string | null {
  const sink = options.onMissing ?? logReportTextMissing;
  const known = Object.hasOwn(WORDING, key);
  const missing = (reason: TextMissingReason, slot?: string): null => {
    sink({ event: "report_text_missing", key: known ? key : UNKNOWN_KEY, ...(slot ? { slot } : {}), reason });
    return null;
  };
  if (!known) return missing("no-template");
  const placeholdersAllowed = options.allowPlaceholders === true && !isProductionRuntime();
  const text = WORDING[key as WordingKey].text;
  const values = slots ?? {};
  const checkOnly: readonly string[] = Object.hasOwn(CHECK_SLOTS, key) ? CHECK_SLOTS[key as keyof typeof CHECK_SLOTS] : [];
  for (const name of [...slotsOfText(text), ...checkOnly]) {
    if (!Object.hasOwn(SLOT_TYPES, name)) return missing("no-template", name);
    const value = Object.hasOwn(values, name) ? values[name] : undefined;
    if (value === undefined || value === null) return missing("no-value", name);
    const placeholder = placeholderKind(value);
    if (placeholder === "forged" || (placeholder === "flagged" && !placeholdersAllowed)) return missing("placeholder", name);
  }
  if (!countsHold(key, values)) return missing("bad-counts");
  for (const name of checkOnly) if (renderSlot(name as SlotName, values[name], false) === null) return missing("bad-value", name);
  const pieces: SentencePiece[] = [];
  let last = 0;
  for (const m of text.matchAll(SLOT)) {
    const name = m[1] as SlotName;
    const words = renderSlot(name, values[name], m.index === 0);
    if (words === null) return missing("bad-value", name);
    pieces.push({ text: text.slice(last, m.index) }, { text: words, slot: name });
    last = m.index + m[0].length;
  }
  pieces.push({ text: text.slice(last) });
  if (!gradesAgree(key, values)) return missing("mismatch");
  const broken = sentenceProblems(pieces, (slot, rule, words) => exemptFromRule(slot as SlotName, rule, words))[0];
  if (broken) return missing("copy-rule", broken.slot);
  return pieces.map((p) => p.text).join("");
}

export type FixedWordingKey = { [K in WordingKey]: [SlotNamesIn<(typeof WORDING)[K]["text"]>] extends [never] ? K : never }[WordingKey];

export function fixedWording(key: FixedWordingKey): string {
  return WORDING[key].text;
}
