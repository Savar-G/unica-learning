import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import type { AuditEntry } from "@/lib/admin-store";
import { readFileSync, readdirSync } from "node:fs";
import { DATABASE_CHECKS } from "@/lib/database.checks";
import { GENERATOR_TEXT, SCAN_COVERAGE_ACTION, ScanCoverageNotice, generatorOf, loadWorkbookGenerator, scanCoverageNotices } from "./admin-generator";

// UNI-260: which generator made a book, and the team notice on a v2 book planned from a book that was not half scanned.
const entry = (action: string, detail: Record<string, unknown>): AuditEntry => ({ id: 1, at: "2026-12-03T10:00:00Z", actor_email: null, action, detail });

it("reads every value but v2 as a v1 book", () => {
  expect([generatorOf("v2"), generatorOf("v1"), generatorOf(null), generatorOf(undefined), generatorOf("V2")]).toEqual(["v2", "v1", "v1", "v1", "v1"]);
  expect(GENERATOR_TEXT).toEqual({ v1: "v1 generator", v2: "v2 book job" });
});

it("shows the scan coverage notices of the book as text, and nothing for a book without them", () => {
  const audit = [entry("workbook-approved", {}), entry(SCAN_COVERAGE_ACTION, { notices: ['Sheet "<b>times</b>", attempt 1 (book 1): 0 of 4 pages', 7] })];
  expect(scanCoverageNotices(audit)).toEqual(['Sheet "<b>times</b>", attempt 1 (book 1): 0 of 4 pages']);
  const html = renderToStaticMarkup(createElement(ScanCoverageNotice, { audit }));
  expect(html).toContain("less than half of its pages scanned");
  expect(html).toContain("&lt;b&gt;times&lt;/b&gt;");
  expect(renderToStaticMarkup(createElement(ScanCoverageNotice, { audit: [entry("workbook-approved", {})] }))).toBe("");
});

it("reads the generator of the workbook with the admin's session, and throws on a failed read", async () => {
  const session = (answer: { data: unknown; error: unknown }) => ({ userId: "a", email: "a@example.invalid",
    db: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => answer }) }) }) } }) as unknown as Parameters<typeof loadWorkbookGenerator>[0];
  expect(await loadWorkbookGenerator(session({ data: { generator: "v2" }, error: null }), "w")).toBe("v2");
  expect(await loadWorkbookGenerator(session({ data: null, error: null }), "w")).toBe("v1");
  await expect(loadWorkbookGenerator(session({ data: null, error: { message: "x" } }), "w")).rejects.toThrow("workbook generator read");
});

it("names the notice with an action that workbook_audit_action_check accepts, the same action that note_v2_scan_coverage writes", () => {
  const check = DATABASE_CHECKS.find((c) => c.name === "workbook_audit_action_check")!.definition;
  const pattern = /action ~ '([^']+)'::text/.exec(check)![1];
  expect(pattern).toBe("^[a-z][a-z-]{1,40}$");
  expect(SCAN_COVERAGE_ACTION).toMatch(new RegExp(pattern));
  expect("v2-scan-coverage").not.toMatch(new RegExp(pattern));
  const files = readdirSync("supabase/migrations").filter((f) => /_workbook_v2_scan_coverage_(notice|test_family)\.sql$/.test(f));
  expect(files).toHaveLength(2);
  for (const file of files) {
    const actions = [...readFileSync(`supabase/migrations/${file}`, "utf8").matchAll(/action = '([^']+)'|'([a-z0-9-]+)', v_detail/g)].map((m) => m[1] ?? m[2]);
    expect(new Set(actions)).toEqual(new Set([SCAN_COVERAGE_ACTION]));
  }
});
