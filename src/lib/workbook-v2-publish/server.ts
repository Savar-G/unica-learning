import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { buildLookAlikeRows, storeLookAlikeRows } from "@/lib/scan-look-alikes-store";
import { adminClient } from "@/lib/supabase-admin";
import { openRenderer, projectAssets } from "@/lib/workbook-v2/render/typst";
import { vercelAssets } from "@/lib/workbook-v2/render/vercel";
import type { JobDeps } from "./job";
import { v2Files, v2PublishStore } from "./supabase-store";

// The seams of the v2 book job on the server: Supabase with the secret key, the pinned Typst (the staged linux program in
// a Vercel function, the installed one on a laptop), the clock, and random ids and QR tokens.

/**
 * The job's seams, or null when the secret key is not set. `testFamiliesOnly`: the store lets only test families through
 * (the synthetic publish check), not the whole v2 group (UNI-408).
 */
export function serverDeps(o: { testFamiliesOnly?: boolean } = {}): JobDeps | null {
  const db = adminClient();
  if (!db) return null;
  return {
    historyWriter: process.env.WORKBOOK_V2_COMPACT_HISTORY === "on" ? "compact" : "legacy",
    store: v2PublishStore(db, { testFamiliesOnly: o.testFamiliesOnly }),
    files: v2Files(db),
    async indexLookAlikes({ workbookId, printedRevision }, files) {
      if (!printedRevision) return;
      const bytes = new Map(files.filter((f) => f.contentType === "image/png").map((f) => [f.path, f.bytes]));
      try {
        const { rows } = await buildLookAlikeRows(db, { workbookId, printedRevision }, async (path) => bytes.get(path) ?? null);
        await storeLookAlikeRows(db, rows);
      } catch {
        console.warn("v2 publish: page look-alike lists unavailable; scans will compare the full book");
      }
    },
    renderer: () => openRenderer(process.env.VERCEL ? vercelAssets(process.cwd()) : projectAssets(process.cwd(), homedir(), process.platform, process.arch)),
    now: () => new Date(),
    clock: () => performance.now(),
    uuid: randomUUID,
    token: () => randomBytes(18).toString("base64url"),
  };
}
