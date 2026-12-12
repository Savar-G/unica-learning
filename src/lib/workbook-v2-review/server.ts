import "server-only";
import { homedir } from "node:os";
import { REFERENCE_TABLE } from "@/lib/reference-record/import";
import { presignR2Get, readR2Config } from "@/lib/reference-record/r2";
import { adminClient } from "@/lib/supabase-admin";
import { openRenderer, projectAssets } from "@/lib/workbook-v2/render/typst";
import { vercelAssets } from "@/lib/workbook-v2/render/vercel";
import { supabaseBankStore } from "@/lib/workbook-v2-bank/supabase-store";
import { supabaseCommentStore } from "./comments";
import type { SheetReviewDeps } from "./load";
import type { ReferenceReader } from "./reference-panel";
import { supabaseRenderCache } from "./render-cache";

// The seams of the sheet review on the server (UNI-268): Supabase with the secret key (every bank table and the render
// bucket are service-role only, read after the admin check), and the pinned Typst of the book job (the staged linux
// program in a Vercel function, the installed one on a laptop).

/** The seams, or null when the secret key is not set. */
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

/**
 * The reference panel's reads (UNI-271): the cited rows of bank_reference_images (service-role only, read after the
 * admin check) and a five-minute link to each photo in the private R2 bucket. No R2 keys here: no photo links, and the
 * panel says so.
 */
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

/** The name a review or comment is recorded under: the admin's admin_users name, else the email. */
export async function reviewerName(userId: string, email: string): Promise<string> {
  const db = adminClient();
  const { data, error } = db ? await db.from("admin_users").select("name").eq("user_id", userId).limit(1) : { data: null, error: null };
  if (error) console.error("[sheet review] admin name", error.message);
  return data?.[0]?.name?.trim() || email || "Admin";
}
