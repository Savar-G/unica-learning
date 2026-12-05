// The typed slots of the report wording table (UNI-365). Each [slot] in a template has one type here, and the fill
// function checks every value against it before it writes a sentence: a missing or malformed value hides the sentence.
// Numbers are counts, never shares, so no slot can print a percentage. The only date slot is the test date.
import type { TopicName } from "./topic-names";

/** What each slot holds, and how the review page explains it. */
export const SLOT_TYPES = {
  child: { type: "name", about: "The child's first name." },
  parent: { type: "name", about: "The parent's first name (email greeting)." },
  region: { type: "text", about: "The child's province, state or region, as a parent says it." },
  testDate: { type: "date", about: "The day the test finished, in the family's time zone. The only date on the report." },
  year: { type: "year", about: "The year of the copyright notice." },
  level: { type: "level", about: "The Unica level: \"Level 6\", or \"Calc 1\"." },
  W: { type: "grade", about: "The grade of the working level's work: \"Grade 6\", or \"Calc 1\"." },
  S: { type: "grade", about: "The child's school grade in the region's words: \"Grade 7\", or \"Secondary 3\"." },
  G: { type: "grade", about: "The goal grade: the school grade when behind, else the next grade." },
  next: { type: "grade", about: "The grade after the working level: \"Grade 7\", or \"Calc 1\" after Level 12." },
  afterS: { type: "grade", about: "The grade after the child's school grade." },
  L: { type: "grade", about: "The grade of the start topic's level, when it is below the working level." },
  months: { type: "months", about: "Months to the goal at the Workbook 1 pace, 1 to 6: \"1 month\", \"3 months\"." },
  steps: { type: "steps", about: "Steps on the track, 1 to 3: \"1 step\", \"3 steps\"." },
  topics: { type: "topicCount", about: "A number of topics: \"1 topic\", \"7 topics\"." },
  n: { type: "count", about: "A whole number." },
  i: { type: "count", about: "A position, from 1." },
  N: { type: "count", about: "A total, at least 1." },
  r: { type: "count", about: "Questions right." },
  a: { type: "count", about: "Questions asked, at least 1." },
  count: { type: "count", about: "A whole number." },
  by: { type: "byList", about: "The times-table numbers with wrong answers: \"8 and by 9\"." },
  wrote: { type: "answer", about: "What the child wrote, as the question shows it." },
  start: { type: "topic", about: "The topic name Workbook 1 starts with (or the test's start topic)." },
  strength: { type: "topic", about: "A row's name from \"Strong at\"." },
  gaps: { type: "topics", about: "The gap topics, one or two, joined with \"and\"." },
  weak: { type: "topics", about: "The weak topics the gaps explain, one or two." },
  planLink: { type: "link", about: "The plan link printed on paper: \"unicalearning.com/…\"." },
  callLink: { type: "link", about: "The tracked call link." },
} as const;

export type SlotName = keyof typeof SLOT_TYPES;
type SlotTypeOf<N extends SlotName> = (typeof SLOT_TYPES)[N]["type"];

/** The value each slot type takes. */
interface SlotValueByType {
  name: string;
  text: string;
  date: string;
  year: number;
  level: string;
  grade: string;
  months: number;
  steps: number;
  topicCount: number;
  count: number;
  byList: readonly number[];
  answer: string;
  topic: TopicName;
  topics: readonly TopicName[];
  link: string;
}

export type SlotValue<N extends SlotName> = SlotValueByType[SlotTypeOf<N>];

/** The slot names in a template's text, as a type. */
export type SlotNamesIn<S extends string> = S extends `${string}[${infer N}]${infer Rest}` ? (N extends SlotName ? N : never) | SlotNamesIn<Rest> : never;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const isLine = (v: unknown, max: number): v is string => typeof v === "string" && v.trim() !== "" && v.trim().length <= max && !/[\n\r]/.test(v);
const isTopic = (v: unknown): v is TopicName => typeof v === "object" && v !== null && (v as TopicName).kind === "topic-name" && isLine((v as TopicName).label, 120);

const GRADE = /^(Kindergarten|Grade (?:[1-9]|1[0-2])|Secondary [1-5]|Calc [12])$/;
const LEVEL = /^(Level (?:[1-9]|1[0-2])|Calc [12])$/;
const LINK = /^(https:\/\/[^\s]+|unicalearning\.com\/[^\s]*)$/;

/** A topic name in the middle of a sentence: "Adding three fractions" reads "adding three fractions". A name that
 * starts with an acronym ("BEDMAS"), and a placeholder, stay as they are. */
export function midSentence(topic: TopicName): string {
  const label = topic.label.trim();
  return !topic.placeholder && /^[A-Z][a-z]/.test(label) ? label[0].toLowerCase() + label.slice(1) : label;
}

/** "8", "8 and by 9", "6, by 7 and by 8". */
const byWords = (ns: readonly number[]) => (ns.length === 1 ? String(ns[0]) : `${ns.slice(0, -1).join(", by ")} and by ${ns[ns.length - 1]}`);

/** The words of one slot value, or null when the value does not fit its type. `atStart`: the slot opens the sentence. */
export function renderSlot(name: SlotName, value: unknown, atStart: boolean): string | null {
  const type = SLOT_TYPES[name].type;
  switch (type) {
    case "name": return isLine(value, 60) ? value.trim() : null;
    case "text": return isLine(value, 80) ? value.trim() : null;
    case "date": return isLine(value, 40) ? value.trim() : null;
    case "year": return isCount(value) && value >= 2000 && value <= 2999 ? String(value) : null;
    case "level": return typeof value === "string" && LEVEL.test(value) ? value : null;
    case "grade": return typeof value === "string" && GRADE.test(value) ? value : null;
    case "months": return isCount(value) && value >= 1 && value <= 6 ? plural(value, "month", "months") : null;
    case "steps": return isCount(value) && value >= 1 && value <= 9 ? plural(value, "step", "steps") : null;
    case "topicCount": return isCount(value) && value >= 1 ? plural(value, "topic", "topics") : null;
    case "count": return isCount(value) ? String(value) : null;
    case "byList": return Array.isArray(value) && value.length >= 1 && value.length <= 12 && value.every((n) => isCount(n) && n >= 1 && n <= 12) && new Set(value).size === value.length ? byWords(value) : null;
    case "answer": return isLine(value, 40) ? value.trim() : null;
    case "topic": return isTopic(value) ? (atStart ? value.label.trim() : midSentence(value)) : null;
    case "topics": {
      if (!Array.isArray(value) || value.length < 1 || value.length > 2 || !value.every(isTopic)) return null;
      return value.map((topic, i) => (atStart && i === 0 ? topic.label.trim() : midSentence(topic))).join(" and ");
    }
    case "link": return typeof value === "string" && LINK.test(value) ? value : null;
  }
}

/** Whether a slot value is a placeholder topic name (only test data ever has one). */
export function holdsPlaceholder(value: unknown): boolean {
  if (isTopic(value)) return value.placeholder;
  return Array.isArray(value) && value.some((v) => isTopic(v) && v.placeholder);
}
