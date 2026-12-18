import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { MAX_WORDINGS, mergeHistory, type WordingHistory, type WordingHistoryStore } from "@/lib/maya";

const clean = (heard: unknown): WordingHistory => {
  if (typeof heard !== "object" || heard === null || Array.isArray(heard)) return {};
  return Object.fromEntries(Object.entries(heard).filter(([, at]) => typeof at === "number" && Number.isFinite(at)));
};

export function wordingHistoryStore(admin: SupabaseClient<Database>): WordingHistoryStore {
  return {
    async read(childId) {
      const { data, error } = await admin.from("maya_wording_history").select("heard").eq("child_id", childId).maybeSingle();
      if (error) throw new Error(`maya wording history read: ${error.message}`);
      return clean(data?.heard);
    },
    async record(childId, heard) {
      const sent = mergeHistory({}, heard);
      if (Object.keys(sent).length === 0) return;
      const { error } = await admin.rpc("record_maya_wordings", { p_child: childId, p_heard: sent, p_max: MAX_WORDINGS });
      if (error) throw new Error(`maya wording history record: ${error.code ?? ""} ${error.message}`.trim());
    },
  };
}
