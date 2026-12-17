import { describe, expect, it, vi } from "vitest";
import { FROZEN_LEVELS, lowerTablesClient, testOf, type LowerTables } from "./lower-placement.fixture";

// UNI-383: first pages made before a newer test placed the child in Level 2 are never emailed as "the workbook we'd mail".
vi.mock("server-only", () => ({}));
const { firstPagesEmailStore } = await import("./first-pages-email-store");

const today = new Date().toISOString();
const store = (newest: Record<string, unknown>[], fail: string[] = []) => firstPagesEmailStore(lowerTablesClient({ fail, tables: {
  workbook_first_pages: [{ id: "set", assessment_id: "test", parent_id: "parent", child_id: "child", status: "ready", decision: null, kept_by: null, ready_at: today,
    result: { files: { pdf: { path: "parent/book/first.pdf" } } } }],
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
