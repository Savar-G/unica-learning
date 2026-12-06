// Fills one sentence of the wording table (UNI-365). A sentence is shown only when its key is in the table and every
// slot holds a value of the slot's type; otherwise it is hidden (null) and `report_text_missing` goes to the sink.
// The event carries the key, the slot and the reason, never a slot's value, so no child's name or answer leaves here; a
// key that is not in the table is logged as UNKNOWN_KEY, never as given. A filled sentence that breaks a copy rule
// (./copy-rules.ts) is hidden too. The placeholder marker is checked on every slot whatever the caller asks: only a
// placeholder the topic-name seam flagged may print, only when the caller allows it and never on the production
// deployment; the marker anywhere else (a topic name not flagged, a plain string) is always refused. A level line is
// hidden ("mismatch") when its level, work grade and school grade disagree (Level N with Grade N; the Calc lines only
// for a Calc level; behind, at and ahead by the school grade, which CHECK_SLOTS asks for where the line does not print it).
// The goal lines require a higher goal grade, and the Clear line requires the test's highest work grade.
import { sentenceProblems, type SentencePiece } from "./copy-rules";
import { exemptFromRule, gradeNumber, placeholderKind, renderSlot, SLOT_TYPES, type SlotName, type SlotNamesIn, type SlotValue } from "./slots";
import { WORDING, type WordingKey } from "./table";
import { isProductionRuntime } from "./topic-names";

export type TextMissingReason = "no-template" | "no-value" | "bad-value" | "placeholder" | "bad-counts" | "mismatch" | "copy-rule";

/** The key logged for a key that is not in the table: the caller's input never reaches the log. */
export const UNKNOWN_KEY = "(unknown key)";

export interface TextMissingEvent {
  event: "report_text_missing";
  /** A key of the table, or UNKNOWN_KEY. */
  key: string;
  slot?: string;
  reason: TextMissingReason;
}

export type TextMissingSink = (event: TextMissingEvent) => void;

/**
 * These sentences need the school grade [S] for validation even when they print only the work grade [W].
 */
export const CHECK_SLOTS = {
  "where.at": ["S"],
  "where.startAt": ["S"],
  "where.ahead": ["S"],
  "where.aheadMore": ["S"],
} as const satisfies Partial<Record<WordingKey, readonly SlotName[]>>;

type CheckSlotsOf<K extends WordingKey> = K extends keyof typeof CHECK_SLOTS ? (typeof CHECK_SLOTS)[K][number] : never;
type PrintedSlotsOf<K extends WordingKey> = SlotNamesIn<(typeof WORDING)[K]["text"]>;
type PrintedSlots<K extends WordingKey> = { readonly [N in PrintedSlotsOf<K>]?: SlotValue<N> | null };

/**
 * The slots of one entry. The validation-only keys in CHECK_SLOTS must be present. A key with no slots takes no
 * fields, so a stray field is a compile error there too.
 */
export type SlotsOf<K extends WordingKey> = [PrintedSlotsOf<K> | CheckSlotsOf<K>] extends [never]
  ? { readonly [field: string]: never }
  : [CheckSlotsOf<K>] extends [never]
    ? PrintedSlots<K>
    : PrintedSlots<K> & { readonly [N in CheckSlotsOf<K>]: SlotValue<N> | null };

/**
 * The arguments of `fillWording`: one tuple per key, so the slots always belong to the key given. A key whose type is
 * a union of keys matches no tuple and is a compile error, as its slots could belong to either.
 */
export type FillArgs = { [K in WordingKey]: [key: K, slots: SlotsOf<K>, options?: FillOptions] }[WordingKey];

export interface FillOptions {
  /** Where `report_text_missing` goes; the server logger by default. */
  onMissing?: TextMissingSink;
  /** Lets a placeholder the topic-name seam flagged through on test data. Ignored on the production deployment. */
  allowPlaceholders?: boolean;
}

const SLOT = /\[([A-Za-z]+)\]/g;

/** The slot names of a template, in order. */
export function slotsOfText(text: string): string[] {
  return [...text.matchAll(SLOT)].map((m) => m[1]);
}

/** Logs `report_text_missing` on the server: the key, the slot and the reason only. */
export const logReportTextMissing: TextMissingSink = (event) => {
  console.warn(`[report] ${event.event}`, JSON.stringify(event));
};

/** Keys whose level is a numbered level and whose [W] is that level's grade: Level N matches Grade N. */
const NUMBERED_LEVEL_KEYS: ReadonlySet<string> = new Set(["where.behind", "where.at", "where.ahead", "where.aheadMore", "full.level"]);
/** Keys written only for a Calc level, which has no grade to match. */
const CALC_LEVEL_KEYS: ReadonlySet<string> = new Set(["where.aheadCalc", "full.levelCalc"]);

/**
 * Whether the level, the work grade and the school grade agree with the sentence (values already of their types):
 * Level N with Grade N; the Calc lines only for a Calc level; behind: the school grade above [W]; at: equal; ahead: one
 * below; k grades ahead: exactly [k] below. Goals must be above the work grade. Clear requires Calc 2 or Grade 12.
 */
function gradesAgree(key: string, values: Readonly<Record<string, unknown>>): boolean {
  if (key === "where.clearLine") return values.W === "Calc 2" || values.W === "Grade 12";
  if (key === "where.startAt" || key === "where.startDifferent") {
    const w = gradeNumber(String(values.W));
    const s = gradeNumber(String(values.S));
    return String(values.W).startsWith("Grade ") && w !== null && s !== null
      && (key === "where.startAt" ? w === s : w !== s);
  }
  if (key === "reach.goalMonths" || key === "reach.goalPace" || key === "reach.goalCatchUpMonths" || key === "reach.goalCatchUpPace") {
    const work = gradeNumber(String(values.W));
    const goal = gradeNumber(String(values.G));
    return work !== null && goal !== null && goal > work;
  }
  const level = String(values.level ?? "");
  if (CALC_LEVEL_KEYS.has(key)) return level.startsWith("Calc ");
  if (!NUMBERED_LEVEL_KEYS.has(key)) return true;
  const w = gradeNumber(String(values.W));
  if (!level.startsWith("Level ") || !String(values.W).startsWith("Grade ") || gradeNumber(level) !== w || w === null) return false;
  if (key === "full.level") return true;
  const s = gradeNumber(String(values.S));
  if (s === null) return false;
  if (key === "where.behind") return s > w;
  if (key === "where.at") return s === w;
  if (key === "where.ahead") return w - s === 1;
  return w - s === values.k;
}

/** Checks across slots that a single slot cannot make. */
function countsHold(key: string, values: Readonly<Record<string, unknown>>): boolean {
  if (key === "found.right") return typeof values.a === "number" && values.a >= 1 && typeof values.r === "number" && values.r <= values.a;
  if (key === "reach.workbookStart") return typeof values.N === "number" && typeof values.i === "number" && values.i >= 1 && values.i <= values.N;
  if (key === "included.viewerPage") return typeof values.n === "number" && typeof values.i === "number" && values.i >= 1 && values.i <= values.n;
  return true;
}

/**
 * The sentence `key` with its slots filled, or null when it must be hidden (an unknown key, a missing or malformed
 * slot, a placeholder topic name where none is allowed). Each hidden sentence sends one `report_text_missing`.
 */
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

/** The keys of the table's fixed strings (no slots). */
export type FixedWordingKey = { [K in WordingKey]: [SlotNamesIn<(typeof WORDING)[K]["text"]>] extends [never] ? K : never }[WordingKey];

/** A fixed string of the table. */
export function fixedWording(key: FixedWordingKey): string {
  return WORDING[key].text;
}
