import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { childProfileStore } from "@/lib/child-profile-store";
import type { Database } from "@/lib/database";
import { readMarkHistory } from "@/lib/mark-history";
import { mark, scanMarkingReader } from "@/lib/scan-marking-reader";
import { firstObservation, type ExpectedItem } from "@/lib/scan-observation";
import { scanMarkSource } from "@/lib/workbook-v2-results/server";

vi.mock("server-only", () => ({}));

const parent = "parent", child = "child";
const uuid = (n: number, prefix = "00000000") => `${prefix}-0000-0000-0000-${n.toString(16).padStart(12, "0")}`;
function row(id: string, pending = false) {
  const expected: ExpectedItem = {
    identity: { workbookId: "book", printedRevision: "print", pageId: "page", itemId: `v2:${id}` },
    method: pending ? "code" : "parent", number: 1, scoredRegions: [], teaching: null, mastery: { eligible: false, reason: "no-teaching-context" },
  };
  const observation = firstObservation(expected, "photo");
  if (!pending) Object.assign(observation, { state: "parent-checked", actor: "parent", result: "right" });
  return {
    id, parent_id: parent, child_id: child, expected, observation, result_version: 1, original_event: null, event_id: null,
    evidence_at: "2026-12-01T12:34:56.123456+00:00", model: "model", prompt: "prompt",
  };
}
const history = (n: number) => Array.from({ length: n }, (_, i) => row(uuid(i + 1)));
type Row = ReturnType<typeof row>;

function fixture(rows: Row[], cap = 1000) {
  const actions: string[] = [], pages: URLSearchParams[] = [];
  const state = {
    access: true, revisions: Array<number | null>(), active: 0, peak: 0, counted: 0, missingCount: false,
    intercept: async (_page: URLSearchParams, _signal?: AbortSignal | null): Promise<Response | undefined> => undefined,
  };
  const db = createClient<Database>("https://fixture.invalid", "fixture", { auth: { persistSession: false }, global: {
    fetch: async (input, init) => {
      const { pathname, searchParams: params } = new URL(String(input));
      if (pathname.endsWith("/children")) return Response.json([{ parent_id: parent }]);
      if (pathname.endsWith("/rpc/scan_marking_command")) {
        const { p_action, p_parent, p_data } = JSON.parse(String(init?.body));
        actions.push(p_action);
        if (!state.access || p_parent !== parent || p_data.child !== child) return Response.json(null);
        if (p_action === "revision") return Response.json(state.revisions.length ? state.revisions.shift() : 1);
        if (p_action !== "effective") throw Error("unexpected command");
        return Response.json(rows.filter(r => r.id > (p_data.after ?? uuid(0))).slice(0, 100));
      }
      if (!pathname.endsWith("/scan_marking_items")) throw Error("unexpected read");
      if (params.get("parent_id") !== "eq.parent" || params.get("child_id") !== "eq.child" ||
        new Headers(init?.headers).get("prefer") !== "count=exact" || !init?.signal) throw Error("unguarded read");
      if (init?.method === "HEAD") {
        state.counted++;
        if (state.missingCount) return new Response(null);
        return new Response(null, { headers: { "content-range": `*/${rows.filter(r => r.id > uuid(0)).length}` } });
      }
      if (init?.method !== "GET") throw Error("unexpected method");
      pages.push(params);
      state.peak = Math.max(state.peak, ++state.active);
      try {
        const replaced = await state.intercept(params, init.signal);
        if (replaced) return replaced;
        const [after, through] = params.getAll("id").map(v => v.slice(v.indexOf(".") + 1));
        const pending = params.has("observation->>state");
        const matches = rows.filter(r => r.id > after && (!through || r.id <= through) && (!pending || r.observation.state === "pending"));
        const offset = Number(params.get("offset"));
        return Response.json(matches.slice(offset, offset + Math.min(cap, Number(params.get("limit")))), {
          headers: { "content-range": `*/${matches.length}` },
        });
      } finally { state.active--; }
    },
  } });
  return { db, actions, pages, state, read: () => readMarkHistory(db, parent, child) };
}

describe("full scan mark history", () => {
  it.each([0, 1, 99])("uses just the guarded RPC for %i marks", async n => {
    const rows = history(n), f = fixture(rows);
    expect(await f.read()).toEqual(rows.map(mark));
    expect(f.actions).toEqual(["effective"]);
    expect(f.pages).toHaveLength(0);
  });

  it("reads the entire history even when the server cap requires over a thousand requests", async () => {
    const rows = history(1001), f = fixture(rows, 1);
    const items = await f.read();
    expect(items).toEqual(rows.map(mark));
    expect(f.pages.length).toBeGreaterThan(1000);
    expect(f.state.peak).toBeLessThanOrEqual(4);
  });

  it("matches the original reader with sparse ranges, exact boundaries, a low cap and out-of-order completion", async () => {
    const rows = [row(uuid(0)), ...history(133), row(uuid(0, "40000000")), row(uuid(1, "40000000")),
      row(uuid(0, "80000000")), row(uuid(0, "c0000000")), row("ffffffff-ffff-ffff-ffff-ffffffffffff")];
    const f = fixture(rows, 13);
    const gate = Promise.withResolvers<void>();
    f.state.intercept = async params => {
      const upper = params.getAll("id")[1];
      if (upper?.startsWith("lte.4")) await gate.promise;
      if (params.get("id")?.startsWith("gt.c")) gate.resolve();
      return undefined;
    };
    const result = await f.read();
    expect(f.actions).toEqual(["effective", "revision", "revision"]);
    expect(f.state.peak).toBe(4);
    for (const p of f.pages) {
      expect(p.get("parent_id")).toBe("eq.parent");
      expect(p.get("child_id")).toBe("eq.child");
      expect(p.get("order")).toBe("id.asc");
    }
    expect(result).toEqual(await scanMarkingReader(f.db).effective(parent, child));
  });

  it("reads a skewed last range through many capped pages, including pending versions", async () => {
    const rows = Array.from({ length: 181 }, (_, i) => row(uuid(i, "ff000000"), i % 2 === 0));
    const f = fixture(rows, 17);
    expect(await f.read()).toEqual(rows.map(mark));
    expect(f.pages.filter(p => p.get("observation->>state") === "eq.pending").length).toBe(6);
  });

  it("rejects foreign scopes, even after a successful read", async () => {
    const f = fixture(history(100));
    await f.read();
    const accesses = f.pages.length;
    await expect(readMarkHistory(f.db, "other", child)).rejects.toThrow("marking_shape");
    await expect(readMarkHistory(f.db, parent, "sibling")).rejects.toThrow("marking_shape");
    f.state.access = false;
    await expect(f.read()).rejects.toThrow("marking_shape");
    expect(f.pages).toHaveLength(accesses);
  });

  it("uses a fresh snapshot after the probe and checks that the revision still matches", async () => {
    const rows = history(101), f = fixture(rows);
    f.state.intercept = async () => { rows[0].model = "changed before bulk read"; return undefined; };
    expect((await f.read())?.[0].model).toBe("changed before bulk read");
    f.state.revisions.push(1, 2);
    await expect(scanMarkSource(f.db).marks(parent, child)).rejects.toThrow("marking_store");
    f.state.revisions.push(1, null);
    await expect(scanMarkSource(f.db).marks(parent, child)).rejects.toThrow("marking_store");
  });

  it("stops when the account becomes unavailable during the read", async () => {
    const f = fixture(history(104), 30);
    f.state.intercept = async () => { f.state.access = false; return undefined; };
    await expect(scanMarkSource(f.db).marks(parent, child)).rejects.toThrow("marking_store");
    expect(f.actions.at(-1)).toBe("revision");
  });

  it("stops before the direct read on a refused revision and refuses an aborted query", async () => {
    const f = fixture(history(100));
    f.state.revisions.push(null);
    await expect(f.read()).rejects.toThrow("marking_revision_shape");
    expect(f.pages).toHaveLength(0);
    f.state.intercept = async () => { throw new DOMException("Aborted", "AbortError"); };
    await expect(f.read()).rejects.toThrow("marking_store");
    expect(f.pages).toHaveLength(1);
  });

  it("retries the entire profile snapshot when the revision moves", async () => {
    const rows = history(110), f = fixture(rows, 40);
    f.state.revisions.push(1, 2, 2, 2, 2);
    expect(await childProfileStore(f.db).marks?.(child)).toEqual({ revision: 2, items: rows.map(mark) });
    expect(f.actions.filter(a => a === "effective")).toHaveLength(2);
    f.state.revisions.push(1, 2, 3, 4, 5, 6);
    await expect(childProfileStore(f.db).marks?.(child)).rejects.toThrow("marking_profile_changed");
  });

  it("refuses an inserted mark or changed pending observation without a revision bump", async () => {
    const rows = history(102), f = fixture(rows, 40);
    rows[0] = row(uuid(1), true);
    f.state.intercept = async () => { if (f.pages.length === 2) rows.push(row(uuid(103))); return undefined; };
    await expect(f.read()).resolves.toBeNull();
    f.state.intercept = async params => {
      if (params.has("observation->>state")) rows[0].result_version++;
      return undefined;
    };
    await expect(f.read()).resolves.toBeNull();
  });

  it("checks for a new mark behind the cursor and refuses a missing final count", async () => {
    const rows = history(142).slice(1), f = fixture(rows, 100);
    f.state.intercept = async () => {
      if (f.pages.length === 2) rows.unshift(row(uuid(1)));
      return undefined;
    };
    await expect(f.read()).resolves.toBeNull();
    expect(f.state.counted).toBe(1);
    f.state.missingCount = true;
    await expect(f.read()).rejects.toThrow("marking_store");
  });

  it.each(["revision", "access", "drop", "persistent changes"] as const)(
    "bounds the pending-change retry for v2 results (%s)", async reason => {
      const rows = history(120), f = fixture(rows, 100);
      rows[0] = row(uuid(1), true);
      f.state.intercept = async params => {
        if (!params.has("observation->>state")) return undefined;
        if (reason === "drop") throw new TypeError("connection lost");
        rows[0].result_version++;
        rows[0].observation.resultVersion++;
        if (reason === "revision") f.state.revisions.push(2);
        if (reason === "access") f.state.access = false;
        return undefined;
      };
      await expect(scanMarkSource(f.db).marks(parent, child)).rejects.toThrow("marking_store");
      expect(f.actions.filter(action => action === "effective")).toHaveLength(reason === "persistent changes" ? 2 : 1);
    });

  it.each(["empty", "missing count", "oversized", "repeated", "bad id", "foreign parent", "foreign child", "invalid observation", "identity"] as const)(
    "refuses a malformed later page (%s)", async kind => {
      const rows = history(120), f = fixture(rows, 100);
      f.state.intercept = async params => {
        if (params.get("id") !== "gt." + uuid(100)) return undefined;
        const item = rows[100];
        if (kind === "repeated") item.id = uuid(100);
        if (kind === "bad id") item.id = "invalid";
        if (kind === "foreign parent") item.parent_id = "other";
        if (kind === "foreign child") item.child_id = "sibling";
        if (kind === "invalid observation") item.observation.resultVersion = 0;
        if (kind === "identity") item.expected.identity = { ...item.expected.identity, itemId: "mismatch" };
        return Response.json(kind === "empty" ? [] : rows.slice(100), {
          headers: kind === "missing count" ? {} : { "content-range": kind === "oversized" ? "*/100001" : "*/20" },
        });
      };
      await expect(f.read()).rejects.toThrow(kind === "invalid observation" ? "marking_observation" : kind === "identity" ? "marking_identity" : "marking_shape");
    });

  it("aborts outstanding pages and refuses a dropped request without retrying it", async () => {
    const f = fixture(history(130), 50);
    let aborted = 0;
    f.state.intercept = async (params, signal) => {
      if (!params.getAll("id")[1] && f.pages.length === 1) return undefined;
      if (params.get("id") === "gt." + uuid(50)) throw new TypeError("dropped");
      await new Promise<void>(resolve => signal?.addEventListener("abort", () => { aborted++; resolve(); }, { once: true }));
      throw new DOMException("Aborted", "AbortError");
    };
    await expect(f.read()).rejects.toThrow("marking_store");
    expect(aborted).toBe(3);
    expect(f.pages).toHaveLength(5);
  });
});
