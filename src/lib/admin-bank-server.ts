import "server-only";
import { ladderLines } from "@/lib/admin-curriculum-levels";
import { supabaseCurriculumStore } from "@/lib/admin-curriculum-store";
import { adminClient } from "@/lib/supabase-admin";
import { supabaseBankStore } from "@/lib/workbook-v2-bank/supabase-store";
import { supabaseCommentStore } from "@/lib/workbook-v2-review/comments";
import { supabaseRenderCache } from "@/lib/workbook-v2-review/render-cache";
import type { AdminBankDeps } from "./admin-bank-load";

// Workbooks > Bank (UNI-267) on the server: Supabase with the secret key, read after the admin check (the bank tables,
// the sign-offs and the render bucket are service-role only), and the ladders prepared in the repository.

/** The seams, or null when the secret key is not set. */
export function adminBankDeps(): AdminBankDeps | null {
  const db = adminClient();
  if (!db) return null;
  const curriculum = supabaseCurriculumStore(db);
  return {
    bank: supabaseBankStore(db),
    comments: supabaseCommentStore(db),
    signoffs: (levelName) => curriculum.signoffs(levelName),
    ladder: ladderLines,
    cache: supabaseRenderCache(db),
  };
}
