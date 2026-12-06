import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { childPlanAccess } from "@/lib/plan-access";
import type { BankStore } from "@/lib/workbook-v2-bank/types";
import { reportPlanningData } from "./planning-data";

/** The page reads the product gate. Email composes its words from stored plan facts instead. */
export function supabaseReportPlanningStore(db: SupabaseClient<Database>, bank: BankStore) {
  return reportPlanningData(db, bank, async (owner) => {
    const access = await childPlanAccess(owner, { db });
    if (access.reason === "read_failed") throw new Error("v2 report plan: enrolment read");
    return access.open;
  });
}
