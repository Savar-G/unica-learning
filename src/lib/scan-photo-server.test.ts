import { createClient } from "@supabase/supabase-js";
import { afterEach, expect, it, vi } from "vitest";
import type { Database } from "./database";
import { cleanupScanPhotos } from "./scan-photo-server";

vi.mock("server-only", () => ({}));

afterEach(() => { vi.restoreAllMocks(); });

it.each(["PGRST202", "42501"])("preserves rejected photos and cleans terminal rows when retention fails with %s", async code => {
  const now = Date.UTC(2026, 11, 2);
  vi.spyOn(Date, "now").mockReturnValue(now);
  const rows = ["deleted", "expired", "rejected"].map(state => ({ id: state, state, parent_id: "family" }));
  const removed: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/scan_photos")) return Response.json(url.searchParams.get("id") === "gt.rejected" ? [] : rows);
    if (url.pathname.endsWith("/retained_scan_manual_reviews")) {
      expect(JSON.parse(String(init?.body))).toEqual({ p_ids: ["rejected"] });
      return Response.json({ code, message: "unavailable" }, { status: 400 });
    }
    if (url.pathname.includes("/object/list/")) return Response.json([]);
    if (init?.method === "DELETE") {
      removed.push(...JSON.parse(String(init.body)).prefixes);
      return Response.json([]);
    }
    if (url.pathname.endsWith("/expire_scan_photos") || url.pathname.endsWith("/reconcile_scan_cleanup")) return Response.json(true);
    throw new Error("Unexpected request " + url.pathname);
  };
  const db = createClient<Database>("https://example.test", "test-key", { global: { fetch: fetcher } });
  await expect(cleanupScanPhotos(db, now + 1000)).rejects.toThrow("scan_review_retention");
  expect(removed).toEqual(["family/deleted/photo.jpg", "family/expired/photo.jpg"]);
});
