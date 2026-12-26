import "server-only";
import { homedir } from "node:os";
import { REFERENCE_TABLE } from "@/lib/reference-record/storage-names";
import { presignR2Get, readR2Config } from "@/lib/reference-record/r2";
import { adminClient } from "@/lib/supabase-admin";
import { openRenderer, projectAssets } from "@/lib/workbook-v2/render/typst";
import { vercelAssets } from "@/lib/workbook-v2/render/vercel";
import { supabaseBankStore } from "@/lib/workbook-v2-bank/supabase-store";
import { supabaseCommentStore } from "./comments";
import type { SheetReviewDeps } from "./load";
import type { ReferenceReader } from "./reference-panel";
import { supabaseRenderCache } from "./render-cache";

export function sheetReviewDeps(): SheetReviewDeps | null {
  const db = adminClient();
  if (!db) return null;
  return {
    bank: supabaseBankStore(db),
    comments: supabaseCommentStore(db),
    cache: supabaseRenderCache(db),
    renderer: () => openRenderer(process.env.VERCEL ? vercelAssets(process.cwd()) : projectAssets(process.cwd(), homedir(), process.platform, process.arch)),
    now: () => performance.now(),
    references: referenceReader(db),
  };
}

function referenceReader(db: NonNullable<ReturnType<typeof adminClient>>): ReferenceReader {
  const r2 = readR2Config(process.env);
  return {
    async readRecords(sourceRefs) {
      const { data, error } = await db.from(REFERENCE_TABLE).select("source_ref, kind, path, transcript, transcript_status").in("source_ref", [...sourceRefs]);
      if (error) throw new Error(`reference records: ${error.message}`);
      return data ?? [];
    },
    photoLink: (path) => (r2 ? presignR2Get(r2, path) : null),
  };
}

export async function reviewerName(userId: string, email: string): Promise<string> {
  const db = adminClient();
  const { data, error } = db ? await db.from("admin_users").select("name").eq("user_id", userId).limit(1) : { data: null, error: null };
  if (error) console.error("[sheet review] admin name", error.message);
  return data?.[0]?.name?.trim() || email || "Admin";
}
