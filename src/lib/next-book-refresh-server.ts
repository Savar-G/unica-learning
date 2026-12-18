import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { toJson, type Database } from "./database";
import { nextBookSnapshotStore } from "./next-book-snapshot-store";
import { draftNewMarks, type ApprovalCheckDeps, type ApprovalNote, type DraftNewMarks } from "./next-book-refresh";
import { approveDraft, type ShipActor } from "./workbook-ship";
import { workbookShipStore } from "./workbook-ship-store";

export async function draftNewMarksOnServer(db: SupabaseClient<Database>, draftId: string): Promise<DraftNewMarks> {
  try { return await draftNewMarks(nextBookSnapshotStore(db), draftId); }
  catch { return { kind: "unavailable" }; }
}

function noteApprovedWithNewMarks(db: SupabaseClient<Database>) {
  return async (n: ApprovalNote): Promise<void> => {
    const { data, error } = await db.rpc("note_workbook_approved_with_new_marks", {
      p_draft: n.draftId, p_by: n.actor.id, p_by_email: n.actor.email ?? "", p_detail: toJson(n.detail),
    });
    if (error) throw new Error(`approval note: ${error.message}`);
    const answer = data as { status?: string; reason?: string } | null;
    if (answer?.status !== "noted") throw new Error(`approval note refused: ${answer?.reason ?? "no answer"}`);
  };
}

export function approvalCheckDeps(db: SupabaseClient<Database>, o: { runId: string; revision: number; actor: ShipActor }): ApprovalCheckDeps {
  return {
    store: nextBookSnapshotStore(db),
    async runDraft(runId) {
      const run = await db.from("workbook_runs").select("draft_id, snapshot_id").eq("id", runId).maybeSingle();
      if (run.error) throw new Error(`approval run read: ${run.error.message}`);
      return run.data?.draft_id ? { draftId: run.data.draft_id, snapshotId: run.data.snapshot_id } : null;
    },
    approve: () => approveDraft(workbookShipStore(db), o),
    note: noteApprovedWithNewMarks(db),
  };
}
