import { parsePageRef, methodRef } from "@/lib/reference-method/identity";
import { methodRowOf } from "@/lib/reference-method/import";
import type { TopicMethodRecord } from "@/lib/reference-method/types";
import { NOT_STATED } from "@/lib/reference-record";
import { PAGES_PER_TOPIC, SHEETS_PER_TOPIC, SIDES, TOPICS_PER_LEVEL, type LevelKey, type TopicMap, type TopicMapEntry } from "./types";

// The first and the last Unica page of a topic.
export function unicaPagesOf(topic: number): [number, number] {
  return [(topic - 1) * PAGES_PER_TOPIC + 1, topic * PAGES_PER_TOPIC];
}

export const topicCode = (key: Pick<LevelKey, "unicaLevel">, topic: number): string => `${key.unicaLevel}-${topic}`;

// When the contents chart prints no sheet range, each topic is ten sheets in order.
function referenceSheetsOf(record: TopicMethodRecord): { sheets: [number, number]; from: TopicMapEntry["referenceSheetsFrom"] } {
  const range = record.evidence.topic.sheet_range;
  if (range !== NOT_STATED) return { sheets: [range[0], range[1]], from: "contents" };
  return { sheets: [(record.topic - 1) * SHEETS_PER_TOPIC + 1, record.topic * SHEETS_PER_TOPIC], from: "ten_in_order" };
}

// Pages that the evidence cannot put in any topic (a machine_read record, or a title of no topic) but whose sheet is in
// the range of this topic. They have a photo, and no line may cite them.
function unplacedIn(refs: readonly string[], [first, last]: [number, number]): string[] {
  return refs.filter((ref) => {
    const parsed = parsePageRef(ref);
    return parsed.ok && parsed.page.sheet >= first && parsed.page.sheet <= last;
  });
}

export type TopicMapBuild = { ok: true; map: TopicMap } | { ok: false; problems: string[] };

// The map of the level from its method records, in the order of the topics.
export function buildTopicMap(key: LevelKey, methods: readonly TopicMethodRecord[]): TopicMapBuild {
  const problems: string[] = [];
  const topics = methods.map((record): TopicMapEntry => {
    const { evidence } = record;
    const ref = methodRef(record);
    const { sheets, from } = referenceSheetsOf(record);
    const [first, last] = sheets;
    if (last - first + 1 !== SHEETS_PER_TOPIC) {
      problems.push(`${ref}: the contents chart gives ${last - first + 1} sheets, and a Unica topic has ${SHEETS_PER_TOPIC}`);
    }
    for (const page of evidence.pages) {
      const parsed = parsePageRef(page.ref);
      if (!parsed.ok || parsed.page.sheet < first || parsed.page.sheet > last || !(SIDES as readonly string[]).includes(parsed.page.side)) {
        const how = from === "contents" ? "that the contents chart gives" : "that the topic holds when each topic is ten sheets in order";
        problems.push(`${page.ref} is outside the sheets ${first} to ${last} ${how}. Correct the contents record, or the page`);
      }
    }
    const isVerified = (p: TopicMethodRecord["evidence"]["pages"][number]): boolean =>
      p.facts === "used" && p.status !== "machine_read" && !p.machine_read;
    const used = evidence.pages.filter(isVerified).map((p) => p.ref);
    const countSide = (side: string): number => SHEETS_PER_TOPIC - used.filter((r) => r.endsWith(side)).length;
    const { title, std_time_min: time } = evidence.topic;
    if (title === NOT_STATED || title.trim() === "") problems.push(`${ref}: the contents chart gives no title`);
    const row = methodRowOf(record);
    return {
      topic: record.topic,
      code: topicCode(key, record.topic),
      title: title === NOT_STATED ? "" : title,
      stdTimeMin: time === NOT_STATED ? "not_stated" : [time[0], time[1]],
      unicaPages: unicaPagesOf(record.topic),
      sheets: SHEETS_PER_TOPIC,
      referenceSheets: sheets,
      referenceSheetsFrom: from,
      photographed: used,
      notVerified: [
        ...evidence.pages.filter((p) => !isVerified(p)).map((p) => p.ref),
        ...unplacedIn(evidence.unplaced_pages.pages, sheets),
      ],
      unphotographedA: countSide("a"),
      unphotographedB: countSide("b"),
      gaps: {
        noMethod: evidence.gaps.filter((g) => g.kind === "no_method").length,
        stepNotKnown: evidence.gaps.filter((g) => g.kind === "step_not_known").length,
      },
      method: { ref, status: row.status, digest: row.digest },
    };
  });
  const map: TopicMap = { kind: "level_topic_map", ...key, topics };
  problems.push(...checkTopicMap(map));
  return problems.length > 0 ? { ok: false, problems } : { ok: true, map };
}

// The rules of every map, also of one that a person edited.
export function checkTopicMap(map: TopicMap): string[] {
  const problems: string[] = [];
  if (map.topics.length !== TOPICS_PER_LEVEL) problems.push(`the map has ${map.topics.length} topics, and a level has ${TOPICS_PER_LEVEL}`);
  const seen = new Set<number>();
  map.topics.forEach((entry, i) => {
    const at = `topics[${i}]`;
    const n = i + 1;
    if (seen.has(entry.topic)) problems.push(`${at}: topic ${entry.topic} is in the map twice`);
    seen.add(entry.topic);
    if (entry.topic !== n) problems.push(`${at}: must be topic ${n}, not ${entry.topic}: the topics are 1 to ${TOPICS_PER_LEVEL} in order`);
    if (entry.code !== topicCode(map, n)) problems.push(`${at}: the code must be ${topicCode(map, n)}, not ${entry.code}`);
    if (typeof entry.title !== "string" || entry.title.trim() === "") problems.push(`${at}: the working title is empty`);
    const [first, last] = unicaPagesOf(n);
    if (entry.unicaPages?.[0] !== first || entry.unicaPages?.[1] !== last) {
      problems.push(`${at}: the Unica pages must be ${first} to ${last}, not ${entry.unicaPages?.join(" to ")}`);
    }
    if (entry.sheets !== SHEETS_PER_TOPIC) problems.push(`${at}: a topic has ${SHEETS_PER_TOPIC} sheets, not ${entry.sheets}`);
    const before = map.topics[i - 1]?.referenceSheets;
    if (before && entry.referenceSheets[0] <= before[1]) problems.push(`${at}: its reference sheets overlap the sheets of the topic before it`);
  });
  return problems;
}
