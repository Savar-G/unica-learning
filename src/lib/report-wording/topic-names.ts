// Topic names for the report (UNI-365). There is one list of topic names: the workbook generator's own, the `title` of
// each topic in the level's bank snapshot. The report never keeps a second list. This seam reads those titles through
// an injected reader (the v2 report's `V2TopicTitleReader`, which reads the attempt's pinned snapshots) and hands out
// `TopicName` values, the only values a [topic] slot takes.
//
// A topic with no title gets no name: the sentence that needs it is hidden and `report_text_missing` is logged. Only on
// test data, and never on the production deployment, does it get a clearly marked placeholder instead
// ("[Placeholder topic name: Level 6, topic 4]"), so a test report can be read before the bank names every topic.
// Whether this is the production deployment is read here from Vercel's own setting, never taken from the caller, and
// `fillWording` checks it again before it writes a placeholder.
import { levelLabel, topicCodeParts } from "@/lib/workbook-v2-bank/level-names";
import { WORDING } from "./table";
import { stripInvisible } from "./visible-text";

/**
 * A topic's parent-facing name. Made only here, so a slot never takes a raw string. A placeholder counts only as the
 * very value this seam handed out (`isSeamPlaceholder`): an object written to look like one, or a copy, is refused.
 */
export interface TopicName {
  readonly kind: "topic-name";
  readonly label: string;
  /** True only for the marked placeholder of test data. */
  readonly placeholder: boolean;
}

export interface TopicNameOptions {
  /** The report is built from test data (a test family or a fixture). Ignored on the production deployment. */
  testData: boolean;
}

/** The generator's topic titles by topic code ("6-4"), for the given pinned snapshots. */
export type TopicTitleReader = (snapshotIds: readonly string[]) => Promise<Readonly<Record<string, string>>>;

export interface TopicNames {
  /** The name of a topic code, a placeholder on test data off production, else null. */
  name(topicCode: string): TopicName | null;
}

export const PLACEHOLDER_PREFIX = "[Placeholder topic name";
const VISIBLE_PLACEHOLDER_PREFIX = stripInvisible(PLACEHOLDER_PREFIX).toLowerCase();

export function hasPlaceholderMarker(text: string): boolean {
  return stripInvisible(text).toLowerCase().includes(VISIBLE_PLACEHOLDER_PREFIX);
}

const MAX_LABEL = 120;

const named = (label: string, placeholder = false): TopicName => Object.freeze({ kind: "topic-name", label, placeholder });

/** The placeholders this seam made. Private to this module: no caller can add one. */
const SEAM_PLACEHOLDERS = new WeakSet<TopicName>();

/**
 * Whether `topic` is a placeholder this seam made: the frozen value it handed out, so its label cannot have changed. A
 * copy (spread, JSON, structured clone) is not one, and `fillWording` refuses it.
 */
export function isSeamPlaceholder(topic: TopicName): boolean {
  return SEAM_PLACEHOLDERS.has(topic);
}

/**
 * Whether this runtime is the production deployment, from Vercel's own setting: `VERCEL_ENV` on the server, and
 * `NEXT_PUBLIC_VERCEL_ENV`, which Next.js writes into a browser bundle (so each is read by its full name).
 */
export function isProductionRuntime(): boolean {
  return process.env.VERCEL_ENV === "production" || process.env.NEXT_PUBLIC_VERCEL_ENV === "production";
}

function placeholderFor(code: string): TopicName {
  const parts = topicCodeParts(code);
  const where = parts ? `${levelLabel(parts.levelName)}, topic ${parts.topic}` : code;
  const placeholder = named(`${PLACEHOLDER_PREFIX}: ${where}]`, true);
  SEAM_PLACEHOLDERS.add(placeholder);
  return placeholder;
}

/** Topic names from titles already read. */
export function topicNames(titles: Readonly<Record<string, string>>, options: TopicNameOptions): TopicNames {
  return {
    name(code) {
      const title = Object.hasOwn(titles, code) && typeof titles[code] === "string" ? titles[code].trim() : "";
      if (title !== "" && title.length <= MAX_LABEL && !/[\n\r]/.test(title) && !hasPlaceholderMarker(title)) return named(title);
      return options.testData && !isProductionRuntime() ? placeholderFor(code) : null;
    },
  };
}

/** Topic names read from the pinned snapshots through `read`. A read that fails throws, as the report's reader does. */
export async function readTopicNames(read: TopicTitleReader, snapshotIds: readonly string[], options: TopicNameOptions): Promise<TopicNames> {
  return topicNames(await read(snapshotIds), options);
}

/** The four math-fact rows, named from the wording table (they are rows, not bank topics). */
export type FactOperation = "addition" | "subtraction" | "multiplication" | "division";

export function factRowName(operation: FactOperation): TopicName {
  return named(WORDING[`found.${operation}`].text);
}
