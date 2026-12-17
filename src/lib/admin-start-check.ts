// "Did the test run out of questions before it found this child's limit?" (UNI-383). Staff only: a parent's page must
// never import this file. A warning beside the buttons that make a workbook; it blocks nothing and changes nothing.
import type { Book } from "@/lib/admin-production";
import type { PlacementResult, TopicEvidence } from "@/lib/assessment-v2";
import { comesBefore, topicCodeParts } from "@/lib/workbook-v2-bank/level-names";

/** check: staff should look at the start first. unread: the test could not be read. null: nothing to say. */
export type StartCheck = "check" | "unread" | null;

type Found = Pick<PlacementResult, "status" | "start"> & { topicStates: Pick<TopicEvidence, "topicId" | "verdict">[] };

/** An early sign in which no full topic check failed at or above the start: nothing shows where this child's limit is. */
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

/** Puts each child's check on the books that have none made yet, whose action is the button that makes one. */
export const withStartChecks = (books: Book[], checks: ReadonlyMap<string, StartCheck>): Book[] =>
  books.map((book) => (book.stage === "none" ? { ...book, startCheck: checks.get(book.childId) ?? null } : book));
