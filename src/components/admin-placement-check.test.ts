import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildPlacementCheck, type PlacementCheckInput } from "@/lib/admin-placement-check";

// Assessment > Placement check (UNI-334): the page in its empty and populated states, the admin gate, and no polling.

const state = vi.hoisted(() => ({ load: null as unknown, admin: true }));
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("404"); } }));
vi.mock("@/components/admin-frame", () => ({
  AdminFrame: ({ children, title, lead }: { children: unknown; title: unknown; lead: unknown }) => createElement("div", { "data-frame": "admin" }, createElement("h1", null, title as never), createElement("p", null, lead as never), children as never),
}));
vi.mock("@/lib/admin-store", () => ({
  requireAdmin: async () => { if (!state.admin) throw new Error("404"); return { db: null, userId: "admin", email: "admin@example.invalid" }; },
}));
vi.mock("@/lib/admin-placement-check-server", () => ({ loadPlacementCheck: async () => state.load }));
afterEach(() => { state.load = null; state.admin = true; });

const { default: PlacementCheckPage, metadata } = await import("@/app/(product)/admin/placement-check/page");
const text = (html: string) => html.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const render = async () => renderToStaticMarkup(await PlacementCheckPage());

/** The input with plain arrays, so a test can add rows. */
type Input = { [K in keyof PlacementCheckInput]: PlacementCheckInput[K] extends readonly (infer E)[] ? E[] : PlacementCheckInput[K] };
const REAL = "33333333-3333-4333-8333-333333333333";
const empty: PlacementCheckInput = { excludedParentIds: [], children: [], attempts: [], answers: [], workbooks: [], sheets: [], results: [], sheetTopics: [] };

function populated(): Input {
  const input: Input = { ...empty, children: [], attempts: [], answers: [], workbooks: [], sheets: [], results: [], sheetTopics: [] };
  const kids = [["c1", "Ava", 4, 0], ["c2", "Ben", 1, 3], ["c3", "Cy", 3, 1]] as const;
  for (const [childId, name, mastered, repeat] of kids) {
    input.children.push({ childId, parentId: REAL, name });
    input.attempts.push({ attemptId: `att-${childId}`, parentId: REAL, childId, completedAt: "2026-11-20T18:00:00.000Z", start: { levelId: "lvl-3", topicId: "3-4" }, workingLevel: "3", reportOnly: false, committedStart: true });
    input.workbooks.push({ workbookId: `wb-${childId}`, parentId: REAL, childId, createdAt: "2026-11-21T00:00:00.000Z" });
    for (let i = 0; i < mastered + repeat; i++) {
      const sheetId = `${childId}-s${i}`;
      input.sheets.push({ workbookId: `wb-${childId}`, parentId: REAL, childId, sheetId, attempt: 1, day: 1 + (i % 5), snapshotId: "level-3-v1" });
      input.results.push({ workbookId: `wb-${childId}`, parentId: REAL, childId, sheetId, attempt: 1, result: i < mastered ? "mastered" : "repeat" });
      input.sheetTopics.push({ snapshotId: "level-3-v1", sheetId, levelId: "lvl-3", topicId: "3-4", topicKey: "topic-fractions" });
    }
  }
  input.answers.push({ attemptId: "att-c1", questionId: "q-secret-id-17", levelId: "lvl-3", topicId: "3-4", right: false, topicKey: "topic-fractions", snapshotName: "level-3-test-v1" });
  input.children.push({ childId: "c4", parentId: REAL, name: "Di" });
  input.attempts.push({ attemptId: "att-c4", parentId: REAL, childId: "c4", completedAt: "2026-11-25T18:00:00.000Z", start: { levelId: "lvl-5", topicId: "5-2" }, workingLevel: null, reportOnly: false, committedStart: true });
  return input;
}

describe("the placement check page", () => {
  it("is admin only and never indexed", async () => {
    state.admin = false;
    await expect(PlacementCheckPage()).rejects.toThrow("404");
    expect(metadata.robots).toMatchObject({ index: false });
  });

  it("renders a clean empty state on day 1", async () => {
    state.load = { ok: true, check: buildPlacementCheck(empty) };
    const html = await render();
    expect(text(html)).toContain("Placement check");
    expect(text(html)).toContain("No child has a finished v2 placement test with a start yet.");
    expect(html).not.toContain("<table");
  });

  it("renders the summary by level, each child and the disagreeing questions", async () => {
    state.load = { ok: true, check: buildPlacementCheck(populated()) };
    const html = await render();
    const t = text(html);
    expect(t).toContain("By start level");
    expect(t).toMatch(/Level 3 1 1 1 0 3/);
    expect(t).toMatch(/Level 5 0 0 0 1 1/);
    expect(t).toContain("Ava");
    expect(t).toContain("100% (4 of 4 mastered)");
    expect(t).toContain("25% (1 of 4 mastered)");
    expect(t).toContain("Too low");
    expect(t).toContain("Too high");
    expect(t).toContain("Started right");
    expect(t).toContain("No Workbook 1 yet");
    expect(t).toContain("Test questions that disagree with Workbook 1");
    // The question id sits in the closed technical details, beside its topic and counts.
    expect(html).toMatch(/<details class="adm-tech"><summary>Technical details<\/summary><p>Question: q-secret-id-17<\/p>/);
    expect(html).toContain("<p>Topic id: topic-fractions</p>");
    expect(html).toContain('href="/admin/children/c1"');
  });

  it("says so when the check cannot be read", async () => {
    state.load = { ok: false, reason: "unavailable" };
    expect(text(await render())).toContain("The placement check cannot be read right now.");
  });

  it("refuses to show numbers when the team family list fails its check", async () => {
    state.load = { ok: false, reason: "exclusions_unverified" };
    const html = await render();
    expect(text(html)).toContain("The placement check is not shown: the list of team families could not be checked");
    expect(html).not.toContain("<table");
  });

  it("never polls: no client code, timers or refreshes", () => {
    for (const file of [
      "src/app/(product)/admin/placement-check/page.tsx",
      "src/components/admin-placement-check.tsx",
      "src/lib/admin-placement-check-server.ts",
      "src/lib/admin-placement-check.ts",
    ]) {
      const source = readFileSync(file, "utf8");
      expect(source, file).not.toMatch(/["']use client["']|setInterval|setTimeout|useEffect|router\.refresh|http-equiv|export const revalidate/);
    }
  });
});
