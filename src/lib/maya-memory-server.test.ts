import { expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { dueMayaReviews, parentMemory, snapshot, teachingReader, teachingReport } from "@/lib/maya-memory-server";
import { packageHash } from "@/lib/maya-trace";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { callSeams } from "@/lib/maya-call-seams";

vi.mock("server-only", () => ({}));

const pkg = SAMPLE_PACKAGES["subtract-52-28"];
const row = {
  id: "call-id", workbook: "sample", page: 1, question: 1, at: "2024-03-02T04:15:00Z",
  schema_version: 2, package: pkg, package_hash: packageHash(pkg), channel: "chat", result: "assisted",
  turns: [{ step: "tens", turn: 1, intent: "trade", request: null, help: "hint", move: null, result: "unknown", borrow: false, check: "unknown", text: "secret" }],
};
const raw = { enabled: true, revision: 1, preference: "auto", evidence: [row] };

it("keeps a verified worksheet bound to its snapshot and rejects the same binding on an older book", async () => {
  const teaching = { sheet: "sheet-A", snapshot: "v2-bank" };
  const mark = { ...row, teaching, turns: [], channel: "scan", result: "wrong" };
  const data = { ...raw, asOf: "2026-12-01T00:00:00Z", evidence: [mark] };
  const db = { rpc: () => ({ abortSignal: async () => ({ data, error: null }) }) } as unknown as SupabaseClient<Database>;
  expect(await dueMayaReviews(db, "parent", "child")).toEqual([]);
  data.evidence[0] = { ...mark, package: { ...pkg, id: "v2:item", skill: { ...pkg.skill, skills: [] } } };
  expect(await dueMayaReviews(db, "parent", "child")).toMatchObject([{ ...teaching, days: 2 }]);
});

it("requires a compatible checked package at the exact workbook address and drops unknown codes", () => {
  const result = snapshot({ ...raw, evidence: [
    row, { ...row, question: 2 }, { ...row, schema_version: 30 }, { ...row, package_hash: "changed" },
    { ...row, package: null }, { ...row, id: "other", turns: [{ ...row.turns[0], intent: "secret" }] },
  ] });
  if (!result?.enabled) throw Error("Missing evidence");
  expect(result.evidence).toHaveLength(2);
  expect(result.evidence[0].turns[0].intent).toBe("trade");
  expect(result.evidence[1].turns).toEqual([]);
  expect(JSON.stringify(result)).not.toContain("secret");
  expect(snapshot({ ...raw, preference: "unknown" })).toBeNull();
});

it("keeps the parent read small, honours the independent voice gate and strips account and history details", async () => {
  const rpc = vi.fn(() => ({ abortSignal: async () => ({ data: raw, error: null }) }));
  const db = { rpc } as unknown as SupabaseClient<Database>;
  expect(callSeams(db, { env: { MAYA_MEMORY: "off" } }).teaching).toBeUndefined();
  expect(callSeams(db, { env: { MAYA_MEMORY: "typo" } }).teaching).toBeUndefined();
  const automatic = callSeams(db, { env: {} }).teaching!;
  expect(await automatic("parent", "child", pkg, "voice", new AbortController().signal)).toMatchObject({ revision: 1 });
  rpc.mockClear();
  const load = teachingReader(db, false);
  expect(await load("parent", "child", pkg, "voice", new AbortController().signal)).toBeUndefined();
  expect(rpc).not.toHaveBeenCalled();
  const chat = await load("parent", "child", pkg, "chat", new AbortController().signal);
  expect(chat?.cue).toContain("resume");
  expect(rpc).toHaveBeenCalledWith("read_maya_memory", expect.objectContaining({
    p_focus: { key: ["subtract", [["ones", false, true, false], ["tens", true, false, false]]],
      standard: pkg.skill.standard, item: "sample/1/1", channel: "chat" },
  }));
  const panel = await parentMemory(db, "parent", "child", "America/Vancouver");
  expect(rpc).toHaveBeenLastCalledWith("read_maya_memory", expect.objectContaining({ p_focus: null }));
  expect(panel?.insights[0].lastPractice).toBe("March 1, 2024");
  expect(panel?.insights[0].title).toContain("Subtraction");
  expect(JSON.stringify([chat, panel])).not.toMatch(/secret|call-id|52|28|sample|package_hash/);
  expect(rpc).toHaveBeenCalledWith("read_maya_memory", expect.objectContaining({ p_parent: "parent", p_child: "child" }));
});

it("reads complete history, checks ownership on each page and discards a report when consent changes", async () => {
  const teaching = { version: 1, slot: "a", curriculum: { key: "bc", version: "1" }, eligibility: { mastery: true, scorable: true },
    plannedStep: null, itemStep: { skill: pkg.skill.skills[0], unit: "2.4", step: 1 } };
  const asOf = "2026-12-01T00:00:00Z";
  const recent = Array.from({ length: 256 }, (_, n) => ({ ...row, teaching, id: String(n), at: "2026-10-01T00:00:00Z" }));
  const older = { ...row, at: "2026-01-01T00:00:00Z", teaching };
  let second = { ...raw, asOf, evidence: [older] };
  const rpc = vi.fn((_name: string, args: { p_focus: { before?: string } }) => ({
    abortSignal: async () => ({ data: args.p_focus.before ? second : { ...raw, asOf, evidence: recent }, error: null }),
  }));
  const db = { rpc } as unknown as SupabaseClient<Database>;
  const report = await teachingReport(db, "parent", "child");
  if (report.status !== "ready") throw Error("Missing report");
  expect(report.groups[0].lessons).toBe(257);
  expect(report.groups[0].review).toMatchObject({ skill: pkg.skill.skills[0] });
  expect(rpc).toHaveBeenLastCalledWith("read_maya_memory", expect.objectContaining({ p_parent: "parent", p_child: "child",
    p_focus: { mode: "outcomes", asOf, id: "255", before: recent[255].at } }));
  second = { ...second, revision: 2 };
  expect((await teachingReport(db, "parent", "child")).status).toBe("unavailable");
  second = { ...second, enabled: false };
  expect((await teachingReport(db, "parent", "child")).status).toBe("off");
});
