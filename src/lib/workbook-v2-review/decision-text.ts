// The words of each review decision on the sheet review page (UNI-268): on its buttons and in its history. No imports
// but a type, so the page's client controls can read it.
import type { ReviewDecision } from "@/lib/workbook-v2-bank/types";

export const DECISION_TEXT: Record<ReviewDecision, { button: string; done: string }> = {
  approved: { button: "Approve", done: "Approved" },
  changes_requested: { button: "Ask for changes", done: "Changes asked" },
  rejected: { button: "Reject", done: "Rejected" },
};
