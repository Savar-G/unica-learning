import { levelLabel, topicCodeParts } from "@/lib/workbook-v2-bank/level-names";
import { WORDING } from "./table";
import { stripInvisible } from "./visible-text";

export interface TopicName {
  readonly kind: "topic-name";
  readonly label: string;
  readonly placeholder: boolean;
}

export interface TopicNameOptions {
  testData: boolean;
}

export type TopicTitleReader = (snapshotIds: readonly string[]) => Promise<Readonly<Record<string, string>>>;

export interface TopicNames {
  name(topicCode: string): TopicName | null;
}

export const PLACEHOLDER_PREFIX = "[Placeholder topic name";
const VISIBLE_PLACEHOLDER_PREFIX = stripInvisible(PLACEHOLDER_PREFIX).toLowerCase();

export function hasPlaceholderMarker(text: string): boolean {
  return stripInvisible(text).toLowerCase().includes(VISIBLE_PLACEHOLDER_PREFIX);
}

const MAX_LABEL = 120;

const named = (label: string, placeholder = false): TopicName => Object.freeze({ kind: "topic-name", label, placeholder });

const SEAM_PLACEHOLDERS = new WeakSet<TopicName>();

export function isSeamPlaceholder(topic: TopicName): boolean {
  return SEAM_PLACEHOLDERS.has(topic);
}

// External (Next.js): only inlines process.env.NEXT_PUBLIC_* into browser bundles when referenced by static property names.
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

export function topicNames(titles: Readonly<Record<string, string>>, options: TopicNameOptions): TopicNames {
  return {
    name(code) {
      const title = Object.hasOwn(titles, code) && typeof titles[code] === "string" ? titles[code].trim() : "";
      if (title !== "" && title.length <= MAX_LABEL && !/[\n\r]/.test(title) && !hasPlaceholderMarker(title)) return named(title);
      return options.testData && !isProductionRuntime() ? placeholderFor(code) : null;
    },
  };
}

export async function readTopicNames(read: TopicTitleReader, snapshotIds: readonly string[], options: TopicNameOptions): Promise<TopicNames> {
  return topicNames(await read(snapshotIds), options);
}

export type FactOperation = "addition" | "subtraction" | "multiplication" | "division";

export function factRowName(operation: FactOperation): TopicName {
  return named(WORDING[`found.${operation}`].text);
}
