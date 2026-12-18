import "server-only";
import { homedir } from "node:os";
import { adminClient } from "@/lib/supabase-admin";
import { openRenderer, projectAssets } from "@/lib/workbook-v2/render/typst";
import { vercelAssets } from "@/lib/workbook-v2/render/vercel";
import { supabaseBankStore } from "@/lib/workbook-v2-bank/supabase-store";
import { supabaseCommentStore } from "./comments";
import type { SheetReviewDeps } from "./load";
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
  };
}

export async function reviewerName(userId: string, email: string): Promise<string> {
  const db = adminClient();
  const { data, error } = db ? await db.from("admin_users").select("name").eq("user_id", userId).limit(1) : { data: null, error: null };
  if (error) console.error("[sheet review] admin name", error.message);
  return data?.[0]?.name?.trim() || email || "Admin";
}
