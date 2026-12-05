import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Grade } from "@/lib/assessment";
import { CA_SUBDIVISIONS, LEGACY_PROVINCES, US_SUBDIVISIONS, type Region } from "@/lib/assessment-v2-attempt/regions";
import { v2Purchase } from "@/lib/assessment-v2-report/purchase";
import { statusFor, type CurriculumId } from "@/lib/signup";
import { startTest } from "@/lib/test-attempt";
import { memoryAttemptStore } from "@/lib/test-attempt-memory";

// A parent sets where one child lives (UNI-346). The fake secret-key client keeps the rows as the database does: the
// update is filtered on the child and the parent, and the family write fence refuses a family being deleted.
vi.mock("server-only", () => ({}));

type Row = Record<string, unknown>;
const store = vi.hoisted(() => ({
  parent: "parent-1" as string | null,
  noKey: false,
  failed: false,
  fenced: new Set<string>(),
  // What the database writes over the update before the row comes back (a trigger, or another write that won), or null.
  rewrite: null as Record<string, unknown> | null,
  children: [] as Record<string, unknown>[],
}));

function admin() {
  return {
    from: () => {
      const filters: [string, unknown][] = [];
      let change: Row = {};
      const run = () => {
        if (store.failed) return { data: null, error: { code: "08006", message: "connection failed" } };
        const found = store.children.filter((row) => filters.every(([k, v]) => row[k] === v));
        if (found.some((row) => store.fenced.has(row.parent_id as string))) return { data: null, error: { code: "55000", message: "family_unavailable" } };
        for (const row of found) Object.assign(row, change, store.rewrite);
        return { data: found.map((r) => ({ ...r })), error: null };
      };
      const query = {
        update: (row: Row) => { change = row; return query; },
        eq: (k: string, v: unknown) => { filters.push([k, v]); return query; },
        select: () => query,
        then: (resolve: (r: ReturnType<typeof run>) => unknown) => resolve(run()),
      };
      return query;
    },
  };
}

vi.mock("@/lib/supabase-auth", () => ({
  sessionClient: async () => ({}),
  parentId: async () => store.parent,
  adminClient: () => (store.noKey ? null : admin()),
}));

import { POST } from "./route";

const MINE = "7f1c2a4e-1b2c-4d3e-8f90-123456789abc";
const THEIRS = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const send = (id: string, body: unknown, headers: Record<string, string> = {}) => POST(new Request(`https://unica.test/api/account/children/${id}/region`, {
  method: "POST",
  headers: { origin: "https://unica.test", "content-type": "application/json", ...headers },
  body: typeof body === "string" ? body : JSON.stringify(body),
}), { params: Promise.resolve({ id }) });
const child = (id: string) => store.children.find((c) => c.id === id)!;

beforeEach(() => {
  store.parent = "parent-1";
  store.noKey = false;
  store.failed = false;
  store.fenced = new Set();
  store.rewrite = null;
  // A legacy child: added before Add child asked for the country, so it has none and province "other".
  store.children = [
    { id: MINE, parent_id: "parent-1", province: "other", country: null, subdivision: null },
    { id: THEIRS, parent_id: "parent-2", province: "BC", country: null, subdivision: null },
  ];
});

describe("setting a child's region", () => {
  it("gives a legacy 'other' child a Canadian region, so its report reaches the purchase step", async () => {
    const before = v2Purchase({ status: "placed", reportOnly: false, country: null, province: "other" });
    expect(before).toEqual({ kind: "none", reason: "no-region" });
    const res = await send(MINE, { country: "ca", subdivision: "nl" });
    expect(res.status).toBe(200);
    // The answer names the cleaned region the row holds, not the body's spelling.
    expect(await res.json()).toEqual({ ok: true, region: { country: "CA", subdivision: "NL" } });
    // Newfoundland has no v1 curriculum, so the v1 province stays "other".
    expect(child(MINE)).toMatchObject({ province: "other", country: "CA", subdivision: "NL" });
    const after = v2Purchase({ status: "placed", reportOnly: false, country: child(MINE).country as string, province: "other" });
    expect(after).toMatchObject({ kind: "purchase", currency: "CAD" });
  });

  // The v1 province follows every region change (regionColumns): the five named provinces keep their code, every other
  // Canadian region and every US state is "other". Every old province, every region.
  const regions: Region[] = [
    ...Object.keys(CA_SUBDIVISIONS).map((subdivision) => ({ country: "CA" as const, subdivision })),
    ...Object.keys(US_SUBDIVISIONS).map((subdivision) => ({ country: "US" as const, subdivision })),
  ];
  const expectedProvince = (region: Region): CurriculumId =>
    region.country === "CA" ? LEGACY_PROVINCES.find((p) => p === region.subdivision) ?? "other" : "other";
  it.each(["BC", "AB", "SK", "MB", "ON", "other"])("writes the v1 province of the new region over the old province %s", async (old) => {
    for (const region of regions) {
      Object.assign(child(MINE), { province: old, country: "CA", subdivision: old === "other" ? "QC" : old });
      const res = await send(MINE, region);
      expect(res.status).toBe(200);
      // The answer names the region the row now holds, which the form shows as saved.
      expect(await res.json()).toEqual({ ok: true, region });
      expect(child(MINE)).toEqual({ id: MINE, parent_id: "parent-1", ...region, province: expectedProvince(region) });
    }
  });

  it("starts the next v1 test and builds its v1 report on the corrected province", async () => {
    Object.assign(child(MINE), { province: "BC", country: "CA", subdivision: "BC" });
    // A BC child corrected to Ontario, Quebec or Washington: no v1 card step any more, only the waitlist; back to BC, the card.
    for (const [region, card] of [[{ country: "CA", subdivision: "ON" }, "waitlist"], [{ country: "CA", subdivision: "QC" }, "waitlist"], [{ country: "US", subdivision: "WA" }, "waitlist"], [{ country: "CA", subdivision: "BC" }, "reserved"]] as const) {
      expect((await send(MINE, region)).status).toBe(200);
      const province = child(MINE).province as CurriculumId;
      // The v1 test start reads children.province (attemptStore.child): the new test is built for the corrected province.
      const { store } = memoryAttemptStore({ children: [{ id: MINE, parentId: "parent-1", grade: 4 as Grade, province }] });
      const started = await startTest(store, "parent-1", MINE, Date.UTC(2026, 11, 5), { restart: false, newSeed: () => 7 });
      if (!started.ok) throw new Error("the test did not start");
      expect((await store.load("parent-1", started.id))?.test.profile.province).toBe(region.subdivision === "QC" || region.country === "US" ? "other" : region.subdivision);
      // The v1 report's next step (reportModel, src/lib/assessment/report.ts) is the card only where statusFor says so.
      expect(statusFor(province)).toBe(card);
    }
  });

  it("answers the region the row holds, not the region the request sent", async () => {
    store.rewrite = { country: "US", subdivision: "WA" };
    const res = await send(MINE, { country: "CA", subdivision: "ON" });
    expect(await res.json()).toEqual({ ok: true, region: { country: "US", subdivision: "WA" } });
    // A row that holds no region from the list is not a saved region.
    store.rewrite = { country: null, subdivision: null };
    expect(await (await send(MINE, { country: "CA", subdivision: "ON" })).json()).toEqual({ ok: false, error: "store_failed" });
  });

  it("stores a US state; a US child still has no purchase step", async () => {
    expect((await send(MINE, { country: "US", subdivision: "TX" })).status).toBe(200);
    expect(child(MINE)).toMatchObject({ country: "US", subdivision: "TX" });
    expect(v2Purchase({ status: "placed", reportOnly: false, country: "US", province: "other" })).toEqual({ kind: "none", reason: "no-price" });
  });

  it("answers not found for another family's child, and changes nothing", async () => {
    const res = await send(THEIRS, { country: "CA", subdivision: "ON" });
    expect(res.status).toBe(404);
    expect(child(THEIRS)).toMatchObject({ country: null, subdivision: null });
  });

  it.each([
    ["a country not on the list", { country: "MX", subdivision: "JA" }],
    ["a subdivision of the other country", { country: "CA", subdivision: "TX" }],
    ["no subdivision", { country: "CA" }],
    ["no body object", "\"CA\""],
  ])("refuses %s", async (_name, body) => {
    expect((await send(MINE, body)).status).toBe(400);
    expect(child(MINE)).toMatchObject({ country: null, subdivision: null });
  });

  it("refuses another site, a form post, a signed-out parent, a bad id, bad JSON and a body that is too large", async () => {
    const good = { country: "CA", subdivision: "BC" };
    expect((await send(MINE, good, { origin: "https://evil.test" })).status).toBe(403);
    expect((await send(MINE, good, { "content-type": "application/x-www-form-urlencoded" })).status).toBe(415);
    expect((await send(MINE, { ...good, pad: "x".repeat(600) })).status).toBe(413);
    expect((await send("not-a-uuid", good)).status).toBe(404);
    expect((await send(MINE, "{")).status).toBe(400);
    store.parent = null;
    expect((await send(MINE, good)).status).toBe(401);
    expect(child(MINE)).toMatchObject({ country: null, subdivision: null });
  });

  // A family already queued for deletion never reaches this route: src/proxy.ts answers 410 family_deleted
  // (src/proxy-family-delete.test.ts). The 409 here is the race: a deletion queued between the proxy's read and the write.
  it("answers unavailable for a family being deleted, and a failed write as store_failed", async () => {
    store.fenced.add("parent-1");
    expect(await (await send(MINE, { country: "CA", subdivision: "BC" })).json()).toEqual({ ok: false, error: "unavailable" });
    store.fenced.clear();
    store.failed = true;
    expect((await send(MINE, { country: "CA", subdivision: "BC" })).status).toBe(502);
    store.failed = false;
    store.noKey = true;
    expect((await send(MINE, { country: "CA", subdivision: "BC" })).status).toBe(503);
    expect(child(MINE)).toMatchObject({ country: null, subdivision: null });
  });
});
