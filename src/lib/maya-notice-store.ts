import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { NoticeStore } from "@/lib/maya-notice";

export function noticeStore(db: SupabaseClient<Database>): NoticeStore {
  return {
    async read(parentId, version) {
      const { data, error } = await db.from("maya_notice_acceptances").select("parent_id, notice_version, accepted_by, accepted_at")
        .eq("parent_id", parentId).eq("notice_version", version).maybeSingle();
      if (error) throw new Error(`maya notice read: ${error.message}`);
      return data && { parentId: data.parent_id, version: data.notice_version, acceptedBy: data.accepted_by, acceptedAt: data.accepted_at };
    },
    async save({ parentId, version, acceptedBy }) {
      const { error } = await db.from("maya_notice_acceptances").insert({ parent_id: parentId, notice_version: version, accepted_by: acceptedBy });
      if (error && error.code !== "23505") throw new Error(`maya notice save: ${error.message}`);
    },
  };
}
