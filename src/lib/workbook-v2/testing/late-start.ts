// A child who starts late in a level: an invented level of 20 topics of 10 sheets, each sheet a copy of a sheet of the
// facts fixture under a new id, and the new sheets that are left from a topic to the end of the level. All content is
// invented. A book planned from it may take every sheet that is left, and end on a short last day.
import type { QueueEntry } from "../assemble/position";
import { currentFactsSnapshot as factsSnapshot } from "./current-facts-snapshot";

export const LATE_START_TOPICS = 20;
export const LATE_START_SHEETS_PER_TOPIC = 10;

const sheetId = (topic: number, sheet: number) => `topic-${topic}-sheet-${sheet}`;

/** The invented level, as the JSON of a snapshot. */
export function lateStartSnapshot(): unknown {
  const designs = factsSnapshot.sheets;
  const topics = Array.from({ length: LATE_START_TOPICS }, (_, t) => ({
    id: `topic-${t + 1}`, code: `${factsSnapshot.level.name}-${t + 1}`, title: `Invented topic ${t + 1}`,
    sheets: Array.from({ length: LATE_START_SHEETS_PER_TOPIC }, (_, s) => sheetId(t + 1, s + 1)),
  }));
  const sheets = topics.flatMap((topic, t) => topic.sheets.map((id, s) => {
    const index = t * LATE_START_SHEETS_PER_TOPIC + s;
    return { ...structuredClone(designs[index % designs.length]), id, firstPage: 2 * index + 1 };
  }));
  return { ...structuredClone(factsSnapshot), id: "invented-late-start-v1", topics, sheets };
}

/** The new sheets from the first sheet of topic `from` to the end of the level (or to the end of topic `to`), in level order. */
export function lateStartQueue(from: number, to = LATE_START_TOPICS): QueueEntry[] {
  return Array.from({ length: to - from + 1 }, (_, t) => from + t)
    .flatMap((topic) => Array.from({ length: LATE_START_SHEETS_PER_TOPIC }, (_, s): QueueEntry => ({ sheetId: sheetId(topic, s + 1), attempt: 1, reason: "new" })));
}
