import { existsSync, readFileSync } from "node:fs";
import { beforeEach, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({ client: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase-auth", () => ({ adminClient: f.client }));
const { LOOKS_PER_DAY, saveFindings, toLookAt, weeklyText } = await import("@/lib/problem-agent");

const now = Date.parse("2026-12-27T13:00:00Z");
const row = (id: string, more: object = {}) => ({ id, status: "new", first_seen_at: "2026-12-26T10:00:00Z", reopened_at: null, looked_at: null, ...more });
beforeEach(() => { f.client.mockReset(); });

it("picks new problems nobody has looked into, the longest waiting first, three a day", () => {
  const rows = [row("d", { first_seen_at: "2026-12-26T13:00:00Z" }), row("c", { first_seen_at: "2026-12-26T12:00:00Z" }), row("a"), row("b", { first_seen_at: "2026-12-26T11:00:00Z" }),
    row("taken", { status: "fixing" }), row("fixed", { status: "fixed" }), row("old", { looked_at: "2026-12-20T13:00:00Z" })];
  expect(toLookAt(rows, now)).toEqual(["a", "b", "c"]);
  expect(toLookAt([...rows, row("yesterday", { looked_at: "2026-12-27T06:30:00Z" }), row("x", { looked_at: "2026-12-27T09:00:00Z" }), row("y", { looked_at: "2026-12-27T12:55:00Z" })], now)).toEqual(["a"]);
});

it("saves on an open problem only, not on one that came back since, and keeps an earlier fix address when none is given", async () => {
  const query = { update: vi.fn(), eq: vi.fn(), neq: vi.fn(), or: vi.fn(), select: vi.fn().mockResolvedValue({ data: [{ id: "p1" }], error: null }) };
  query.update.mockReturnValue(query); query.eq.mockReturnValue(query); query.neq.mockReturnValue(query); query.or.mockReturnValue(query);
  f.client.mockReturnValue({ from: () => query });
  expect(await saveFindings("p1", { affects: null, cause: "C", fix: null, fixUrl: null }, "2026-12-27T13:00:00.000Z", AbortSignal.timeout(1000))).toBe(true);
  expect(query.update).toHaveBeenCalledWith({ affects: null, cause: "C", fix: null, looked_at: expect.any(String) });
  expect(query.neq).toHaveBeenCalledWith("status", "fixed");
  expect(query.or).toHaveBeenCalledWith("reopened_at.is.null,reopened_at.lte.2026-12-27T13:00:00.000Z");
  query.select.mockResolvedValue({ data: [], error: null });
  expect(await saveFindings("p1", { affects: null, cause: "C", fix: null, fixUrl: null }, "2026-12-27T13:00:00.000Z", AbortSignal.timeout(1000))).toBe(false);
});

it("keeps the weekly note short and free of mentions", () => {
  const text = weeklyText("- Photos <!channel>\n\n• two\nthree\nfour\nfive\nsix");
  expect(text.split("\n")).toHaveLength(6);
  expect(text).toContain("• Photos &lt;!channel&gt;\n• two\n");
  expect(text).not.toContain("six");
});

it("has instructions that match this address, key and daily limit", () => {
  const guide = readFileSync("docs/problem-agent.md", "utf8");
  expect(guide).toContain("https://unicalearning.com/api/problem-agent");
  expect(existsSync("src/app/api/problem-agent/route.ts")).toBe(true);
  expect(guide).toContain("$PROBLEM_AGENT_KEY");
  expect(guide).toContain(`${LOOKS_PER_DAY} at most`);
});
