import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { Database } from "./database";
import { FROZEN_LEVELS, lowerTablesClient, testOf, type LowerTables } from "./lower-placement.fixture";

vi.mock("server-only", () => ({}));
const { firstPagesEmailStore } = await import("./first-pages-email-store");

const today = new Date().toISOString();
const store = (newest: Record<string, unknown>[], fail: string[] = []) => firstPagesEmailStore(lowerTablesClient({ fail, tables: {
  workbook_first_pages: [{ id: "set", assessment_id: "test", parent_id: "parent", child_id: "child", status: "ready", decision: null, kept_by: null, ready_at: today,
    pdf_path: "parent/book/first.pdf" }],
  assessments: [{ id: "test", completed_at: today }],
  parents: [{ id: "parent", name: "Ana", email: "ana@example.com", deletion_requested_at: null }],
  children: [{ id: "child", first_name: "Leah" }],
  reports: [{ id: "report", assessment_id: "test" }],
  assessment_v2_attempts: newest, bank_levels: FROZEN_LEVELS,
} } satisfies LowerTables), null);

describe("the first pages' email after a newer test", () => {
  it.each([["no newer test", []], ["a newer Level 3 result", [testOf("child", "3-4", today)]]])("is due and admitted with %s", async (_name, newest) => {
    const [due] = await store(newest).due(5);
    expect(due).toMatchObject({ firstPagesId: "set", childName: "Leah" });
    expect(await store(newest).admit(due)).toBe(true);
    expect(await store(newest).blocked(due)).toBeNull();
  });

  it("is never sent once the child is placed in Level 2, or when that cannot be read", async () => {
    const [due] = await store([]).due(5);
    const placed = store([testOf("child", "2-7", today)]), unread = store([], ["assessment_v2_attempts"]);
    expect(await placed.due(5)).toEqual([]);
    expect(await placed.admit(due)).toBe(false);
    expect(await placed.blocked(due)).toBe("the child's newest test placed them below the levels sold");
    expect(await unread.due(5)).toEqual([]);
    expect(await unread.admit(due)).toBe(false);
    expect(await unread.blocked(due)).not.toBeNull();
  });
});

const ready = (assessment_id: string) => ({
  id: `set-${assessment_id}`, assessment_id, parent_id: "parent", child_id: "child", status: "ready", decision: null, kept_by: null,
  pdf_path: `parent/${assessment_id}/first.pdf`,
});

function queue(sets: { id: string }[], log: (id: string, signal?: AbortSignal | null) => Response | Promise<Response>) {
  const pages: URLSearchParams[] = [], logs: URLSearchParams[] = [];
  const db = createClient<Database>("https://fixture.invalid", "synthetic", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
      const { pathname, searchParams: query } = new URL(String(input));
      const table = pathname.split("/").at(-1);
      if (table === "workbook_first_pages") {
        if (query.has("id")) return Response.json(sets.filter((s) => query.get("id") === `eq.${s.id}`));
        pages.push(query);
        const from = Number(query.get("offset"));
        return Response.json(sets.slice(from, from + Number(query.get("limit"))));
      }
      if (table === "email_log") {
        if (init?.method === "HEAD") return new Response(null, { headers: { "content-range": "*/0" } });
        logs.push(query);
        return log(query.get("assessment_id") ?? "", init?.signal);
      }
      if (table === "parents") return Response.json([{ name: "Ana", email: "ana@example.test", deletion_requested_at: null }]);
      if (table === "children") return Response.json([{ first_name: "Leah" }]);
      if (table === "reports") return Response.json([{ id: "report" }]);
      if (table === "assessments") return Response.json([{ completed_at: today }]);
      return Response.json([]);
    } },
  });
  return { pages, logs, due: firstPagesEmailStore(db, null).due };
}

describe("scanning for first pages emails", () => {
  it("skips only confirmed sends and checks the individual log for every other candidate in order", async () => {
    const sets = [ready("sent"), { ...ready("dropped"), decision: "drop" }, { ...ready("missing"), pdf_path: null },
      ...["also-sent", "claimed", "exhausted", "retry", "fresh", "later"].map(ready)];
    const scan = queue(sets, (id) => {
      if (id.startsWith("in.")) return Response.json([{ assessment_id: "sent" }], { status: 206 });
      if (id === "eq.also-sent") return Response.json([{ status: "sent", attempts: 1 }]);
      if (id === "eq.claimed") return Response.json([{ status: "claimed", attempts: 1 }]);
      if (id === "eq.exhausted") return Response.json([{ status: "failed", attempts: 3 }]);
      if (id === "eq.retry") return Response.json([{ id: "retry-log", status: "failed", attempts: 2 }]);
      return Response.json([]);
    });
    expect(await scan.due(2)).toMatchObject([
      { assessmentId: "retry", retry: { logId: "retry-log", attempts: 2 }, pdfPath: "parent/retry/first.pdf" },
      { assessmentId: "fresh", retry: null, pdfPath: "parent/fresh/first.pdf" },
    ]);
    expect(Object.fromEntries(scan.pages[0])).toMatchObject({
      select: "id,assessment_id,parent_id,child_id,pdf_path:result->files->pdf->path,decision,kept_by",
      order: "ready_at.asc,id.asc", status: "eq.ready", kept_by: "is.null", limit: "100",
    });
    expect(Object.fromEntries(scan.logs[0])).toMatchObject({
      select: "assessment_id", kind: "eq.first_pages", status: "eq.sent", assessment_id: "in.(sent,also-sent,claimed,exhausted,retry,fresh,later)",
    });
    expect(scan.logs.slice(1).map((q) => q.get("assessment_id"))).toEqual(["eq.also-sent", "eq.claimed", "eq.exhausted", "eq.retry", "eq.fresh"]);
  });

  it("reads one log batch for a full page of sends and checks a lone next candidate directly", async () => {
    const sets = Array.from({ length: 101 }, (_, i) => ready(String(i)));
    const scan = queue(sets, (id) => Response.json(id.startsWith("in.") ? sets.slice(0, 100) : []));
    expect(await scan.due(1)).toMatchObject([{ assessmentId: "100" }]);
    expect(scan.logs.map((q) => q.get("assessment_id"))).toEqual([expect.stringMatching(/^in\./), "eq.100"]);
  });

  it.each(["error", "disconnect", "timeout"])("falls back after one optional %s, including on later pages", async (fault) => {
    const sets = Array.from({ length: 102 }, (_, i) => ready(String(i)));
    let timedOut = false;
    const scan = queue(sets, (id, signal) => {
      if (!id.startsWith("in.")) return Response.json(id === "eq.101" ? [] : [{ status: "sent", attempts: 1 }]);
      if (fault === "disconnect") throw new TypeError("fetch failed");
      if (fault === "timeout" && signal) return new Promise<Response>((_, reject) => {
        signal.addEventListener("abort", () => { timedOut = true; reject(signal.reason); }, { once: true });
      });
      return Response.json({ message: "unavailable" }, { status: 503 });
    });
    expect(await scan.due(1)).toMatchObject([{ assessmentId: "101" }]);
    expect(timedOut).toBe(fault === "timeout");
    expect(scan.pages.map((q) => q.get("offset"))).toEqual(["0", "100"]);
    expect(scan.logs.filter((q) => q.get("assessment_id")?.startsWith("in."))).toHaveLength(1);
    expect(scan.logs.slice(1).map((q) => q.get("assessment_id"))).toEqual(sets.map((s) => `eq.${s.assessment_id}`));
  });

  it("still fails if the required log cannot be read", async () => {
    const scan = queue([ready("sent"), ready("unknown")], (id) => id.startsWith("in.")
      ? Response.json([{ assessment_id: "sent" }]) : Response.json({ message: "log unavailable" }, { status: 400 }));
    await expect(scan.due(1)).rejects.toThrow("first pages email log load: log unavailable");
  });
});
