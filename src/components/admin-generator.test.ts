import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import type { AuditEntry } from "@/lib/admin-store";
import { GENERATOR_TEXT, ScanCoverageNotice, generatorOf, loadWorkbookGenerator, scanCoverageNotices } from "./admin-generator";

// UNI-260: which generator made a book, and the team notice on a v2 book planned from a book that was not half scanned.
const entry = (action: string, detail: Record<string, unknown>): AuditEntry => ({ id: 1, at: "2026-12-03T10:00:00Z", actor_email: null, action, detail });

it("reads every value but v2 as a v1 book", () => {
  expect([generatorOf("v2"), generatorOf("v1"), generatorOf(null), generatorOf(undefined), generatorOf("V2")]).toEqual(["v2", "v1", "v1", "v1", "v1"]);
  expect(GENERATOR_TEXT).toEqual({ v1: "v1 generator", v2: "v2 book job" });
});

it("shows the scan coverage notices of the book as text, and nothing for a book without them", () => {
  const audit = [entry("workbook-approved", {}), entry("v2-scan-coverage", { notices: ['Sheet "<b>times</b>", attempt 1 (book 1): 0 of 4 pages', 7] })];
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
