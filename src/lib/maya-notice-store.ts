import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { NOTICE_BASES, type NoticeSave, type NoticeStore } from "@/lib/maya-notice";

const SAVES: readonly NoticeSave[] = ["saved", "unavailable"];
const COLUMNS = "parent_id, notice_version, accepted_by, accepted_at";

const beforeBasis = (error: { code: string; message: string }) => error.code === "42703" && /\bbasis\b/.test(error.message);

export function noticeStore(db: SupabaseClient<Database>): NoticeStore {
  const row = (parentId: string, version: string) => <T extends string>(columns: T) => db.from("maya_notice_acceptances").select(columns)
    .eq("parent_id", parentId).eq("notice_version", version).maybeSingle();
  return {
    async read(parentId, version) {
      const read = row(parentId, version);
      let { data, error } = await read(`${COLUMNS}, basis` as const);
      if (error && beforeBasis(error)) {
        const old = await read(COLUMNS);
        error = old.error;
        data = old.data && { ...old.data, basis: "agreed" };
      }
      if (error) throw new Error(`maya notice read: ${error.message}`);
      if (!data) return null;
      const basis = NOTICE_BASES.find((b) => b === data.basis);
      if (!basis) throw new Error("maya notice read: unknown basis");
      return { parentId: data.parent_id, version: data.notice_version, acceptedBy: data.accepted_by, acceptedAt: data.accepted_at, basis };
    },
    async save({ parentId, version, acceptedBy }) {
      const { data, error } = await db.rpc("accept_maya_notice", { p_parent: parentId, p_version: version, p_by: acceptedBy });
      if (error?.code === "PGRST202") {
        const old = await db.from("maya_notice_acceptances").insert({ parent_id: parentId, notice_version: version, accepted_by: acceptedBy });
        if (old.error && old.error.code !== "23505") throw new Error(`maya notice save: ${old.error.message}`);
        return "saved";
      }
      if (error) throw new Error(`maya notice save: ${error.message}`);
      const saved = SAVES.find((s) => s === data);
      if (!saved) throw new Error("maya notice save: unknown answer");
      return saved;
    },
  };
}
