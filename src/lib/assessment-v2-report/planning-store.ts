import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { childPlanAccess } from "@/lib/plan-access";
import type { BankStore } from "@/lib/workbook-v2-bank/types";
import { readReportEnrolment, reportPlanningData } from "./planning-data";

export function supabaseReportPlanningStore(db: SupabaseClient<Database>, bank: BankStore) {
  return reportPlanningData(db, bank, (owner) => readActivePlan(db, owner));
}

async function readActivePlan(db: SupabaseClient<Database>, owner: { parentId: string; childId: string }) {
  const access = await childPlanAccess(owner, { db });
  if (access.reason === "read_failed") throw new Error("v2 report plan: enrolment read");
  return access.open;
}

export function readV2ReportEnrolment(db: SupabaseClient<Database>, owner: { parentId: string; childId: string }) {
  return readReportEnrolment(db, owner, (childOwner) => readActivePlan(db, childOwner));
}
