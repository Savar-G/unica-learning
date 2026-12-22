import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { NOTICE_BASES, type NoticeSave, type NoticeStore } from "@/lib/maya-notice";

const SAVES: readonly NoticeSave[] = ["saved", "withdrawn", "unavailable"];

export function noticeStore(db: SupabaseClient<Database>): NoticeStore {
  return {
    async read(parentId, version) {
      const { data, error } = await db.from("maya_notice_acceptances").select("parent_id, notice_version, accepted_by, accepted_at, basis")
        .eq("parent_id", parentId).eq("notice_version", version).maybeSingle();
      if (error) throw new Error(`maya notice read: ${error.message}`);
      if (!data) return null;
      const basis = NOTICE_BASES.find((b) => b === data.basis);
      if (!basis) throw new Error("maya notice read: unknown basis");
      return { parentId: data.parent_id, version: data.notice_version, acceptedBy: data.accepted_by, acceptedAt: data.accepted_at, basis };
    },
    async save({ parentId, version, acceptedBy, planStart }) {
      const { data, error } = await db.rpc("accept_maya_notice", { p_parent: parentId, p_version: version, p_by: acceptedBy,
        ...(planStart && { p_basis: "plan_start", p_shown_at: planStart.shownAt, p_accepted_at: planStart.at }) });
      if (error) throw new Error(`maya notice save: ${error.message}`);
      const saved = SAVES.find((s) => s === data);
      if (!saved) throw new Error("maya notice save: unknown answer");
      return saved;
    },
  };
}
