import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { answerDays, validAnswerPositions, type ParentWorkbookAnswerSource } from "@/lib/parent-workbook-answers";
import { workbookDeliveryStore } from "@/lib/workbook-delivery-store";
import { workbookAnswerDay, workbookStore } from "@/lib/workbook-store";

export function parentWorkbookAnswerSource(session: SupabaseClient<Database>, parent: string): ParentWorkbookAnswerSource {
  return {
    async child(id) {
      const { data, error } = await session.from("children").select("id, parent_id, first_name").eq("id", id).eq("parent_id", parent).maybeSingle();
      if (error) throw new Error("Answer key child read failed");
      return data ? { id: data.id, parentId: data.parent_id, firstName: data.first_name } : null;
    },
    async workbook(id) {
      const { data, error } = await session.from("workbooks").select("id, parent_id, child_id, number, status").eq("id", id).eq("parent_id", parent).eq("status", "shipped").maybeSingle();
      if (error) throw new Error("Answer key workbook read failed");
      return data ? { id: data.id, parentId: data.parent_id, childId: data.child_id, number: data.number, status: data.status } : null;
    },
    async delivery(id) {
      const receipt = await workbookDeliveryStore(session).receipt(id);
      if (!receipt) return null;
      return { workbookId: receipt.workbookId, parentId: receipt.parentId, childId: receipt.childId, number: receipt.number, deliveredAt: receipt.deliveredAt };
    },
    async content(id, day) {
      if (day) {
        const content = await workbookAnswerDay(session, parent, id, day);
        if (!content) return null;
        if (content !== "fallback" && validAnswerPositions(content.index)) return { ...content, days: answerDays(content.index) };
      }
      return workbookStore(session).workbook(id);
    },
  };
}
