import { beforeEach, expect, it, vi } from "vitest";
import type { DraftMarksStore } from "@/lib/next-book-refresh";

vi.mock("server-only", () => ({}));
const newest = vi.hoisted(() => ({ lower: vi.fn() }));
vi.mock("@/lib/lower-placement", async (original) => ({ ...await original<typeof import("@/lib/lower-placement")>(), lowerPlacement: newest.lower }));

const h = vi.hoisted(() => ({
  later: [] as Promise<unknown>[],
  captureDb: null as unknown,
  approvals: 0,
  newMarks: false,
  checkDown: false,
  notes: [] as { name: string; args: Record<string, unknown> }[],
}));

vi.mock("next/server", () => ({
  after: (cb: () => unknown) => { h.later.push(Promise.resolve().then(cb)); },
}));
vi.mock("@/lib/admin-store", () => ({ adminSession: async () => ({ userId: "00000000-0000-4000-8000-0000000000ad", email: "admin@example.com" }) }));
vi.mock("@/lib/supabase-auth", () => ({
  adminClient: (signal?: AbortSignal) => (signal ? h.captureDb : {
    approval: true,
    rpc: async (name: string, args: Record<string, unknown>) => { h.notes.push({ name, args }); return { data: { status: "noted" }, error: null }; },
    from: (t: string) => {
      if (t !== "workbook_runs") throw new Error("no such table here");
      return { select: (columns: string) => {
        if (columns === "child_id") return { eq: () => ({ maybeSingle: async () => ({ data: { child_id: "child-1" }, error: null }) }) };
        if (columns !== "draft_id, snapshot_id") throw new Error("no such read here");
        return ({ eq: () => ({ maybeSingle: async () => ({ data: { draft_id: "draft-2", snapshot_id: h.newMarks || h.checkDown ? "snap-1" : null }, error: null }) }) });
      } };
    },
  }),
}));
vi.mock("@/lib/next-book-snapshot-store", () => ({ draftMarksStore: (): DraftMarksStore => ({
  latestForDraft: async () => h.newMarks ? { id: "snap-1", revision: 1, plan: null } : null,
  drawnForDraft: async () => {
    if (h.checkDown) throw new Error("database down");
    return h.newMarks ? { id: "snap-1", revision: 1, plan: null } : null;
  },
  read: async () => ({ frozen: { ledger: [], held: [] } }),
  evidence: async () => [{ key: "k1", version: 1, day: 8, pageId: "p8" }],
}) }));
vi.mock("@/lib/workbook-ship-store", () => ({ workbookShipStore: () => ({}) }));
vi.mock("@/lib/workbook-ship", () => ({
  approveDraft: async () => { h.approvals++; return { status: "approved", workbookId: "00000000-0000-4000-8000-000000000077" }; },
}));

import { POST } from "./route";

const RUN = "00000000-0000-4000-8000-000000000042";
const approve = (extra: Record<string, unknown> = {}) => POST(new Request(`https://unicalearning.com/api/admin/workbooks/runs/${RUN}/approve`, {
  method: "POST", headers: { origin: "https://unicalearning.com", "content-type": "application/json" }, body: JSON.stringify({ revision: 2, ...extra }),
}), { params: Promise.resolve({ id: RUN }) } as never);

const throwing = { from: () => { throw new Error("database down"); }, rpc: () => { throw new Error("database down"); } };
const hanging = (() => {
  const never: unknown = new Proxy(() => {}, { get: (_t, k) => (k === "then" ? () => {} : never), apply: () => never });
  return { from: () => never, rpc: () => never };
})();

beforeEach(() => { newest.lower.mockReset().mockResolvedValue(null); h.later = []; h.captureDb = null; h.approvals = 0; h.newMarks = false; h.checkDown = false; h.notes = []; });

it("answers ok when the capture's client is missing: the capture uses the approval's client", async () => {
  h.captureDb = null;
  const res = await approve();
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true, workbookId: "00000000-0000-4000-8000-000000000077" });
  expect(h.approvals).toBe(1);
  expect(h.later).toHaveLength(1);
  await expect(h.later[0]).resolves.toEqual({ status: "retry", reason: "error" });
});

it("answers ok when the capture throws, and the capture itself never throws", async () => {
  h.captureDb = throwing;
  const res = await approve();
  expect(await res.json()).toEqual({ ok: true, workbookId: "00000000-0000-4000-8000-000000000077" });
  await expect(h.later[0]).resolves.toEqual({ status: "retry", reason: "error" });
});

it("answers ok at once when the capture hangs", async () => {
  h.captureDb = hanging;
  const res = await approve();
  expect(await res.json()).toEqual({ ok: true, workbookId: "00000000-0000-4000-8000-000000000077" });
  const state = await Promise.race([h.later[0].then(() => "settled"), new Promise(r => setTimeout(() => r("still waiting"), 50))]);
  expect(state).toBe("still waiting");
});

it("asks \"Update first?\" when the next-book draft has new marks, and approves anyway on request", async () => {
  h.newMarks = true;
  const asked = await approve();
  expect(asked.status).toBe(409);
  expect(await asked.json()).toEqual({ ok: false, askUpdate: "New marks since this draft: Day 8 (1 page)" });
  expect(h.approvals).toBe(0);
  const anyway = await approve({ despiteNewMarks: true });
  expect(await anyway.json()).toEqual({ ok: true, workbookId: "00000000-0000-4000-8000-000000000077" });
  expect(h.approvals).toBe(1);
});

it("holds a next-book approval when the check cannot be read, and approves anyway on request", async () => {
  h.checkDown = true;
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const asked = await approve();
  expect(asked.status).toBe(409);
  expect(await asked.json()).toEqual({ ok: false, askUpdate: "The new marks could not be checked", checkUnavailable: true });
  expect(h.approvals).toBe(0);
  const anyway = await approve({ despiteNewMarks: true });
  expect(await anyway.json()).toEqual({ ok: true, workbookId: "00000000-0000-4000-8000-000000000077" });
  expect(h.approvals).toBe(1);
  expect(h.notes.map((n) => n.name)).toEqual(["note_workbook_approved_with_new_marks"]);
  expect(h.notes[0].args).toMatchObject({ p_draft: "draft-2", p_detail: { revision: 2, checkUnavailable: true } });
  error.mockRestore();
});

it("approves nothing for a child placed lower since, until the placed level is typed, then still asks about new marks", async () => {
  newest.lower.mockResolvedValue({ levelId: "level-2", levelName: "2", live: false });
  h.newMarks = true;
  for (const extra of [{}, { placedLevel: "Level 3" }, { placedLevel: "" }, { despiteNewMarks: true }]) {
    const res = await approve(extra);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ ok: false, confirmLevel: "Level 2" });
  }
  expect(await (await approve({ placedLevel: "Level 2" })).json()).toHaveProperty("askUpdate");
  expect(h.approvals).toBe(0);
  expect((await approve({ placedLevel: "Level 2", despiteNewMarks: true })).status).toBe(200);
  expect(h.approvals).toBe(1);
});

it("approves nothing when the newest test cannot be read", async () => {
  newest.lower.mockRejectedValue(new Error("down"));
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  expect((await approve({ placedLevel: "Level 2" })).status).toBe(503);
  expect(h.approvals).toBe(0);
  error.mockRestore();
});
