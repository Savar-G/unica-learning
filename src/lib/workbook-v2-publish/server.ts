import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { adminClient } from "@/lib/supabase-admin";
import { openRenderer, projectAssets } from "@/lib/workbook-v2/render/typst";
import { vercelAssets } from "@/lib/workbook-v2/render/vercel";
import type { JobDeps } from "./job";
import { v2Files, v2PublishStore } from "./supabase-store";

export function serverDeps(o: { testFamiliesOnly?: boolean } = {}): JobDeps | null {
  const db = adminClient();
  if (!db) return null;
  return {
    historyWriter: process.env.WORKBOOK_V2_COMPACT_HISTORY === "on" ? "compact" : "legacy",
    store: v2PublishStore(db, { testFamiliesOnly: o.testFamiliesOnly }),
    files: v2Files(db),
    renderer: () => openRenderer(process.env.VERCEL ? vercelAssets(process.cwd()) : projectAssets(process.cwd(), homedir(), process.platform, process.arch)),
    now: () => new Date(),
    clock: () => performance.now(),
    uuid: randomUUID,
    token: () => randomBytes(18).toString("base64url"),
  };
}
