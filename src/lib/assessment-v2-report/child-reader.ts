import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { childNameOf } from "./view";

export interface V2ReportChild {
  firstName: string | null;
  province: string | null;
  country: string | null;
  subdivision: string | null;
  postal: string | null;
  timeZone: string | null;
}

export type V2ChildReader = (parentId: string, childId: string) => Promise<V2ReportChild | null>;

export function supabaseV2ChildReader(db: SupabaseClient<Database>): V2ChildReader {
  return async (parentId, childId) => {
    const [child, parent] = await Promise.all([
      db.from("children").select("first_name, province, country, subdivision").eq("id", childId).eq("parent_id", parentId).maybeSingle(),
      db.from("parents").select("postal, time_zone").eq("id", parentId).maybeSingle(),
    ]);
    if (child.error) throw new Error(`v2 report child: ${child.error.message}`);
    if (parent.error) throw new Error(`v2 report parent: ${parent.error.message}`);
    if (!child.data) return null;
    return {
      firstName: childNameOf(child.data.first_name),
      province: child.data.province,
      country: child.data.country,
      subdivision: child.data.subdivision,
      postal: parent.data?.postal ?? null,
      timeZone: parent.data?.time_zone ?? null,
    };
  };
}
