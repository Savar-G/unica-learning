import type { Book } from "@/lib/admin-production";
import type { PlacementResult, TopicEvidence } from "@/lib/assessment-v2";
import { comesBefore, topicCodeParts } from "@/lib/workbook-v2-bank/level-names";

export type StartCheck = "check" | "unread" | null;

type Found = Pick<PlacementResult, "status" | "start"> & { topicStates: Pick<TopicEvidence, "topicId" | "verdict">[] };

export function foundNoLimit({ status, start, topicStates }: Found): boolean {
  if (status !== "early-sign" || !start) return false;
  const from = topicCodeParts(start.topicId);
  if (!from) throw new Error("start check: the start cannot be read");
  return !topicStates.some(({ topicId, verdict }) => {
    const topic = topicCodeParts(topicId);
    if (!topic) throw new Error("start check: a topic cannot be read");
    return verdict === false && !comesBefore(topic, from.levelName, from.topic);
  });
}

export const withStartChecks = (books: Book[], checks: ReadonlyMap<string, StartCheck>): Book[] =>
  books.map((book) => (book.stage === "none" ? { ...book, startCheck: checks.get(book.childId) ?? null } : book));
