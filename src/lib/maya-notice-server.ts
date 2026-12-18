import "server-only";
import { chatGate, parentChatChildren } from "@/lib/maya-chat-server";
import { mayaNotice, noticeDue, type MayaNotice } from "@/lib/maya-notice";
import { noticeStore } from "@/lib/maya-notice-store";
import { adminClient } from "@/lib/supabase-auth";

export function serverMayaNotice(): MayaNotice | null {
  const db = adminClient();
  return db && mayaNotice(noticeStore(db));
}

export async function mayaNoticeDue(parentId: string, grade: number | null | undefined, child?: string): Promise<boolean> {
  const db = adminClient();
  if (!db) return false;
  return noticeDue(parentId, mayaNotice(noticeStore(db)), async (parent) => await chatGate(db, parent, grade, child) === "open");
}

export async function mayaNoticeDueForFamily(parentId: string, children: readonly { id: string; grade: number }[]): Promise<boolean> {
  const db = adminClient();
  if (!db) return false;
  return noticeDue(parentId, mayaNotice(noticeStore(db)), async (parent) => (await parentChatChildren(db, parent, children)).size > 0);
}
