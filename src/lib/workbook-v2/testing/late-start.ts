import type { QueueEntry } from "../assemble/position";
import { currentFactsSnapshot as factsSnapshot } from "./current-facts-snapshot";

export const LATE_START_TOPICS = 20;
export const LATE_START_SHEETS_PER_TOPIC = 10;

const sheetId = (topic: number, sheet: number) => `topic-${topic}-sheet-${sheet}`;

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

export function lateStartQueue(from: number, to = LATE_START_TOPICS): QueueEntry[] {
  return Array.from({ length: to - from + 1 }, (_, t) => from + t)
    .flatMap((topic) => Array.from({ length: LATE_START_SHEETS_PER_TOPIC }, (_, s): QueueEntry => ({ sheetId: sheetId(topic, s + 1), attempt: 1, reason: "new" })));
}
