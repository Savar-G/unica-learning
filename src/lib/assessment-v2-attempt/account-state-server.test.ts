import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { Database } from "@/lib/database";

vi.mock("server-only", () => ({}));
const { readV2ChildAttempts } = await import("./account-state-server");

const PARENT = "11111111-1111-4111-8111-111111111111";
const CHILD = "33333333-3333-4333-8333-333333333333";

/** A synthetic database answering every read of assessment_v2_attempts with `answer`, recording each request's query. */
function db(answer: () => Response, seen: URLSearchParams[] = []): SupabaseClient<Database> {
  const fetch = async (input: string | URL | Request) => {
    seen.push(new URL(input instanceof Request ? input.url : String(input)).searchParams);
    return answer();
  };
  return createClient<Database>("https://fixture.invalid", "synthetic-key", { auth: { persistSession: false }, global: { fetch } });
}

describe("the family's own v2 attempts of a child", () => {
  it("reads only this parent's attempts of the child, with times as epoch milliseconds", async () => {
    const seen: URLSearchParams[] = [];
    const rows = [
      { id: "a2", child_id: CHILD, status: "in_progress", resume_until: "2026-12-08T00:00:00Z", completed_at: null },
      { id: "a1", child_id: CHILD, status: "completed", resume_until: "2026-12-01T00:00:00Z", completed_at: "2026-11-30T00:00:00Z" },
    ];
    expect(await readV2ChildAttempts(db(() => Response.json(rows), seen), PARENT, CHILD)).toEqual([
      { id: "a2", childId: CHILD, status: "in_progress", resumeUntil: Date.parse("2026-12-08T00:00:00Z"), completedAt: null },
      { id: "a1", childId: CHILD, status: "completed", resumeUntil: Date.parse("2026-12-01T00:00:00Z"), completedAt: Date.parse("2026-11-30T00:00:00Z") },
    ]);
    expect(seen[0].get("parent_id")).toBe(`eq.${PARENT}`);
    expect(seen[0].getAll("child_id")).toEqual(["not.is.null", `eq.${CHILD}`]);
  });

  it("throws when the read fails, so a caller about to start a test fails closed", async () => {
    await expect(readV2ChildAttempts(db(() => Response.json({ message: "down" }, { status: 500 })), PARENT)).rejects.toThrow("assessment v2 child attempts");
  });

  it("throws on a row it does not understand", async () => {
    const row = { id: "a1", child_id: CHILD, status: "abandoned", resume_until: "2026-12-01T00:00:00Z", completed_at: null };
    await expect(readV2ChildAttempts(db(() => Response.json([row])), PARENT)).rejects.toThrow("malformed");
  });
});
