// Fills one sentence of the wording table (UNI-365). A sentence is shown only when its key is in the table and every
// slot holds a value of the slot's type; otherwise it is hidden (null) and `report_text_missing` goes to the sink.
// The event carries the key, the slot and the reason, never a slot's value, so no child's name or answer leaves here; a
// key that is not in the table is logged as UNKNOWN_KEY, never as given. A filled sentence that breaks a copy rule
// (./copy-rules.ts) is hidden too, and a placeholder topic name is refused on the production deployment whatever the
// caller asks.
import { sentenceProblems, type SentencePiece } from "./copy-rules";
import { exemptFromRule, holdsPlaceholder, renderSlot, SLOT_TYPES, type SlotName, type SlotNamesIn, type SlotValue } from "./slots";
import { WORDING, type WordingKey } from "./table";
import { isProductionRuntime } from "./topic-names";

export type TextMissingReason = "no-template" | "no-value" | "bad-value" | "placeholder" | "bad-counts" | "copy-rule";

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

/** The slots of one entry, typed from its template. */
export type SlotsOf<K extends WordingKey> = { readonly [N in SlotNamesIn<(typeof WORDING)[K]["text"]>]?: SlotValue<N> | null };

export interface FillOptions {
  /** Where `report_text_missing` goes; the server logger by default. */
  onMissing?: TextMissingSink;
  /** Lets a marked placeholder topic name through on test data. Ignored on the production deployment. */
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
export function fillWording<K extends WordingKey>(key: K, slots: SlotsOf<K>, options: FillOptions = {}): string | null {
  return fill(key, slots, options);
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
  for (const name of slotsOfText(text)) {
    if (!Object.hasOwn(SLOT_TYPES, name)) return missing("no-template", name);
    const value = Object.hasOwn(values, name) ? values[name] : undefined;
    if (value === undefined || value === null) return missing("no-value", name);
    if (!placeholdersAllowed && holdsPlaceholder(value)) return missing("placeholder", name);
  }
  if (!countsHold(key, values)) return missing("bad-counts");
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
  const broken = sentenceProblems(pieces, (slot, rule) => exemptFromRule(slot as SlotName, rule))[0];
  if (broken) return missing("copy-rule", broken.slot);
  return pieces.map((p) => p.text).join("");
}

/** The keys of the table's fixed strings (no slots). */
export type FixedWordingKey = { [K in WordingKey]: [SlotNamesIn<(typeof WORDING)[K]["text"]>] extends [never] ? K : never }[WordingKey];

/** A fixed string of the table. */
export function fixedWording(key: FixedWordingKey): string {
  return WORDING[key].text;
}
