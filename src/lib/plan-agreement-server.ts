import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { mayaNotice, type NoticeStore } from "@/lib/maya-notice";
import { noticeStore } from "@/lib/maya-notice-store";
import type { CardEvidence, SavedCards } from "@/lib/saved-card";

export const NOTICE_METADATA = "maya_notice";
const TRIES = 2;

async function save(parentId: string, version: string, seen: unknown, planStart: { shownAt: string; at: string }, store: NoticeStore): Promise<"done" | "pending"> {
  for (let tried = 1; ; tried++) {
    try {
      await mayaNotice(store, version).accept(parentId, parentId, seen, planStart);
      return "done";
    } catch (error) {
      if (tried < TRIES) continue;
      console.error("[plan agreement] not saved", error instanceof Error ? error.message : "unknown");
      return "pending";
    }
  }
}

export async function saveCheckoutAgreement(evidence: CardEvidence, store: NoticeStore): Promise<"done" | "pending"> {
  const { [NOTICE_METADATA]: version, parent_id: parent } = evidence.metadata;
  if (!version || !parent || !evidence.openedAt) return "done";
  return save(parent, version, version, { shownAt: evidence.openedAt, at: evidence.savedAt }, store);
}

export async function saveRestartAgreement(parentId: string, seen: unknown, current: string, store: NoticeStore, now = new Date()): Promise<"done" | "pending"> {
  const at = now.toISOString();
  return save(parentId, current, seen, { shownAt: at, at }, store);
}

export const checkoutAgreements = (db: SupabaseClient<Database>): NonNullable<SavedCards["agree"]> =>
  (evidence) => saveCheckoutAgreement(evidence, noticeStore(db));
