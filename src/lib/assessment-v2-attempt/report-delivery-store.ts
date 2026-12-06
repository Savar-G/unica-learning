import type { AssessmentV2Db } from "./supabase-store";

export type DeliveryOutcome = "sent" | "failed";
export type DeliveryState = "sending" | DeliveryOutcome;
type DeliveryAdmission = { status: "started" | "sending"; id: string } | { status: "sent" } | { status: "unavailable" };

export interface ReportDeliveryStore {
  start(attemptId: string, parentId: string | null): Promise<DeliveryAdmission>;
  finish(id: string, state: DeliveryOutcome): Promise<void>;
  read(attemptId: string, id: string): Promise<DeliveryState | null>;
}

export function supabaseReportDeliveryStore(db: AssessmentV2Db): ReportDeliveryStore {
  return {
    async start(attemptId, parentId) {
      const { data, error } = await db.rpc("start_assessment_v2_report_delivery", {
        p_attempt_id: attemptId, ...(parentId ? { p_parent_id: parentId } : {}),
      });
      if (error) throw new Error(`assessment v2 delivery start (${error.code})`);
      if (data && typeof data === "object" && "status" in data) {
        const { status } = data;
        if (status === "sent") return { status };
        if (status === "unavailable") return { status };
        if ((status === "started" || status === "sending") && "id" in data && typeof data.id === "string") return { status, id: data.id };
      }
      throw new Error("assessment v2 delivery start: unexpected answer");
    },
    async finish(id, state) {
      const { error } = await db.rpc("finish_assessment_v2_report_delivery", { p_id: id, p_state: state });
      if (error) throw new Error(`assessment v2 delivery finish (${error.code})`);
    },
    async read(attemptId, id) {
      const { data, error } = await db.rpc("read_assessment_v2_report_delivery", { p_attempt_id: attemptId, p_id: id });
      if (error) throw new Error(`assessment v2 delivery read (${error.code})`);
      return data === "sent" || data === "sending" || data === "failed" ? data : null;
    },
  };
}
