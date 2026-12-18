import { hasPlaceholderMarker, isSeamPlaceholder, type TopicName } from "./topic-names";
import { stripInvisible } from "./visible-text";

const PLACEHOLDER_LABEL = /^\[Placeholder topic name: [^[\]{}]+\]$/;

export const SLOT_TYPES = {
  child: { type: "name", about: "The child's first name." },
  parent: { type: "name", about: "The parent's first name (email greeting)." },
  region: { type: "text", about: "The child's province, state or region, as a parent says it." },
  testDate: { type: "date", about: "The day the test finished, in the family's time zone, as \"December 5, 2026\". The only date on the report." },
  year: { type: "year", about: "The year of the copyright notice." },
  level: { type: "level", about: "The Unica level: \"Level 6\", or \"Calc 1\"." },
  W: { type: "workGrade", about: "The grade of the working level's work: \"Grade 6\", or \"Calc 1\"." },
  S: { type: "schoolGrade", about: "The child's school grade in the region's words: \"Grade 7\", or \"Secondary 3\". Never Calc." },
  G: { type: "goalGrade", about: "The goal grade: the school grade when behind, else the next grade." },
  next: { type: "workGrade", about: "The grade after the working level: \"Grade 7\", or \"Calc 1\" after Level 12." },
  afterS: { type: "schoolGrade", about: "The grade after the child's school grade, in the region's words." },
  L: { type: "workGrade", about: "The grade of the start topic's level, when it is below the working level." },
  months: { type: "months", about: "Months to the goal at the Workbook 1 pace, 1 to 6: \"1 month\", \"3 months\"." },
  steps: { type: "steps", about: "Steps on the track, 1 to 3: \"1 step\", \"3 steps\"." },
  topics: { type: "topicCount", about: "A number of topics: \"1 topic\", \"7 topics\"." },
  n: { type: "count", about: "A whole number." },
  i: { type: "count", about: "A position, from 1." },
  N: { type: "count", about: "A total, at least 1." },
  r: { type: "count", about: "Questions right." },
  a: { type: "count", about: "Questions asked, at least 1." },
  count: { type: "count", about: "A whole number." },
  k: { type: "gradesAhead", about: "How many grades the working level is ahead of the school grade, 2 or more (1 has its own line)." },
  by: { type: "byList", about: "The times-table numbers with wrong answers: \"8 and by 9\"." },
  wrote: { type: "answer", about: "What the child wrote, as the question shows it." },
  start: { type: "topic", about: "The topic name Workbook 1 starts with (or the test's start topic)." },
  strength: { type: "topic", about: "A row's name from \"[child]'s strengths\"." },
  gaps: { type: "topics", about: "The gap topics, one or two, joined with \"and\"." },
  weak: { type: "topics", about: "The weak topics the gaps explain, one or two." },
  planLink: { type: "link", about: "The plan link printed on paper: \"unicalearning.com/…\"." },
  callLink: { type: "link", about: "The tracked call link." },
} as const;

export type SlotName = keyof typeof SLOT_TYPES;
type SlotTypeOf<N extends SlotName> = (typeof SLOT_TYPES)[N]["type"];

interface SlotValueByType {
  name: string;
  text: string;
  date: string;
  year: number;
  level: string;
  workGrade: string;
  schoolGrade: string;
  goalGrade: string;
  months: number;
  steps: number;
  topicCount: number;
  count: number;
  gradesAhead: number;
  byList: readonly number[];
  answer: string;
  topic: TopicName;
  topics: readonly TopicName[];
  link: string;
}

export type SlotValue<N extends SlotName> = SlotValueByType[SlotTypeOf<N>];

export type SlotNamesIn<S extends string> = S extends `${string}[${infer N}]${infer Rest}` ? (N extends SlotName ? N : never) | SlotNamesIn<Rest> : never;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const RAW_TOKEN = /[{}]|\[[A-Za-z]+\]/;
const LINE_CONTROL = /[\p{Cc}\p{Zl}\p{Zp}]/u;
function isLine(value: unknown, max: number): value is string {
  if (typeof value !== "string" || value.trim().length > max || LINE_CONTROL.test(value)) return false;
  const visible = stripInvisible(value);
  return visible !== "" && !RAW_TOKEN.test(visible);
}
const isTopic = (v: unknown): v is TopicName => typeof v === "object" && v !== null && (v as TopicName).kind === "topic-name" && isLine((v as TopicName).label, 120);
const isDense = (v: unknown): v is readonly unknown[] => Array.isArray(v) && Array.from({ length: v.length }, (_, i) => Object.hasOwn(v, i)).every(Boolean);

const WORK_GRADE = /^(Grade (?:[1-9]|1[0-2])|Calc [12])$/;
const SCHOOL_GRADE = /^(Kindergarten|Grade (?:[1-9]|1[0-2])|Secondary [1-5])$/;
const LEVEL = /^(Level (?:[1-9]|1[0-2])|Calc [12])$/;
const LINK_CHARS = /^[A-Za-z0-9\-._~:/?#@!$&'()*+,;=%]+$/;
const IPV4 = /^\d+(?:\.\d+){3}$/;
const MAX_LINK_DECODES = 4;
const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

function isLink(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 300 || !LINK_CHARS.test(value)) return false;
  const printed = value.startsWith("unicalearning.com/");
  if (!printed && !value.startsWith("https://")) return false;
  const address = printed ? `https://${value}` : value;
  const authority = address.slice("https://".length).split(/[/?#]/, 1)[0];

  try {
    const url = new URL(address);
    if (authority !== url.host || url.port !== "" || !HOST.test(url.hostname) || IPV4.test(url.hostname)) return false;

    let decoded = value;
    for (let pass = 0; pass <= MAX_LINK_DECODES; pass++) {
      if (LINE_CONTROL.test(decoded) || RAW_TOKEN.test(stripInvisible(decoded)) || hasPlaceholderMarker(decoded)) return false;
      const encoded = pass === 0 ? decoded : decoded.replace(/%(?![0-9a-f]{2})/gi, "%25");
      const next = decodeURIComponent(encoded);
      if (next === decoded) return true;
      decoded = next;
    }
  } catch {
    return false;
  }
  return false;
}

export function gradeNumber(label: string): number | null {
  if (label === "Kindergarten") return 0;
  const m = /^(Grade|Level|Secondary|Calc) (\d{1,2})$/.exec(label);
  if (!m) return null;
  const n = Number(m[2]);
  return m[1] === "Secondary" ? n + 6 : m[1] === "Calc" ? 12 + n : n;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const TEST_DATE = new RegExp(`^(${MONTHS.join("|")}) ([1-9]|[12]\\d|3[01]), (20\\d\\d)$`);

function isTestDate(value: unknown): value is string {
  const m = typeof value === "string" ? TEST_DATE.exec(value) : null;
  if (!m) return false;
  const [month, day, year] = [MONTHS.indexOf(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(year, month, day));
  return date.getUTCMonth() === month && date.getUTCDate() === day;
}

export function midSentence(topic: TopicName): string {
  const label = topic.label.trim();
  return !topic.placeholder && /^[A-Z][a-z]/.test(label) ? label[0].toLowerCase() + label.slice(1) : label;
}

const byWords = (ns: readonly number[]) => (ns.length === 1 ? String(ns[0]) : `${ns.slice(0, -1).join(", by ")} and by ${ns[ns.length - 1]}`);

export function renderSlot(name: SlotName, value: unknown, atStart: boolean): string | null {
  const type = SLOT_TYPES[name].type;
  switch (type) {
    case "name": return isLine(value, 60) ? value.trim() : null;
    case "text": return isLine(value, 80) ? value.trim() : null;
    case "date": return isTestDate(value) ? value : null;
    case "year": return isCount(value) && value >= 2000 && value <= 2999 ? String(value) : null;
    case "level": return typeof value === "string" && LEVEL.test(value) ? value : null;
    case "workGrade": return typeof value === "string" && WORK_GRADE.test(value) ? value : null;
    case "schoolGrade": return typeof value === "string" && SCHOOL_GRADE.test(value) ? value : null;
    case "goalGrade": return typeof value === "string" && (WORK_GRADE.test(value) || SCHOOL_GRADE.test(value)) ? value : null;
    case "months": return isCount(value) && value >= 1 && value <= 6 ? plural(value, "month", "months") : null;
    case "steps": return isCount(value) && value >= 1 && value <= 3 ? plural(value, "step", "steps") : null;
    case "topicCount": return isCount(value) && value >= 1 ? plural(value, "topic", "topics") : null;
    case "count": return isCount(value) ? String(value) : null;
    case "gradesAhead": return isCount(value) && value >= 2 && value <= 13 ? String(value) : null;
    case "byList": return isDense(value) && value.length >= 1 && value.length <= 12 && value.every((n) => isCount(n) && n >= 1 && n <= 12) && new Set(value).size === value.length ? byWords(value as readonly number[]) : null;
    case "answer": return isLine(value, 40) ? value.trim() : null;
    case "topic": return isTopic(value) ? (atStart ? value.label.trim() : midSentence(value)) : null;
    case "topics": {
      if (!isDense(value) || value.length < 1 || value.length > 2 || !value.every(isTopic)) return null;
      return value.map((topic, i) => (atStart && i === 0 ? topic.label.trim() : midSentence(topic))).join(" and ");
    }
    case "link": return isLink(value) ? value : null;
  }
}

type Exemption = { rule: string; when?: (words: string) => boolean };
const BARE_FRACTION = /^-?(\d{1,4}\s*\/\s*\d{1,4}|\d{0,6}\.\d{1,6})$/;
const NO_DIGIT = (words: string) => !/\d/.test(words);
export const COPY_RULE_EXEMPTIONS: Readonly<Partial<Record<SlotName, readonly Exemption[] | "all">>> = {
  testDate: [{ rule: "no-dates" }],
  year: [{ rule: "no-dates" }],
  wrote: [{ rule: "no-short-dates", when: (words) => BARE_FRACTION.test(words.trim()) }],
  child: [{ rule: "no-dates", when: NO_DIGIT }, { rule: "maya-named" }],
  parent: [{ rule: "no-dates", when: NO_DIGIT }, { rule: "maya-named" }],
  planLink: "all",
  callLink: "all",
};

export function exemptFromRule(name: SlotName, ruleId: string, words: string): boolean {
  const exempt = COPY_RULE_EXEMPTIONS[name];
  if (exempt === "all") return true;
  const found = exempt?.find((e) => e.rule === ruleId);
  return found !== undefined && (found.when?.(words) ?? true);
}

export function placeholderKind(value: unknown): "none" | "flagged" | "forged" {
  const one = (v: unknown): "none" | "flagged" | "forged" => {
    if (typeof v === "string") return hasPlaceholderMarker(v) ? "forged" : "none";
    if (!isTopic(v)) return "none";
    const marked = hasPlaceholderMarker(v.label);
    if (v.placeholder === true) return isSeamPlaceholder(v) && PLACEHOLDER_LABEL.test(v.label) ? "flagged" : "forged";
    return marked ? "forged" : "none";
  };
  if (!Array.isArray(value)) return one(value);
  const kinds = Array.from({ length: value.length }, (_, i) => one(value[i]));
  return kinds.includes("forged") ? "forged" : kinds.includes("flagged") ? "flagged" : "none";
}
