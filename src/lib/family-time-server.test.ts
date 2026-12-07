import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { Database } from "@/lib/database";
import { familyProvince, familyZone } from "@/lib/family-time";
import { familyRetryTime, loadFamilyProvince, loadFamilyRegion, loadFamilyZone, loadFamilyZones } from "@/lib/family-time-server";
vi.mock("server-only", () => ({}));

const children = [
  { id: "z", created_at: "2021-01-01", province: "BC" },
  { id: "b", created_at: "2020-01-01", province: "AB" },
  { id: "a", created_at: "2020-01-01", province: "ON" },
];

describe("R425M-3 one family province", () => {
  it.each([[children], [[...children].reverse()]])("uses creation time, then child ID, regardless of activity", (rows) => {
    expect(familyZone({ province: familyProvince(rows) })).toBe("America/Toronto");
    expect(familyZone({ province: familyProvince(rows.filter((c) => c.id !== "a")) })).toBe("America/Edmonton");
  });

  it.each([false, true])("uses the same fallback for session and admin reads, admin=%s", async (admin) => {
    const requests: URL[] = [];
    const db = createClient<Database>("https://fixture.invalid", "key", { auth: { persistSession: false }, global: { fetch: async (input) => {
      const url = new URL(String(input)); requests.push(url);
      if (url.pathname.endsWith("parents")) return Response.json({ postal: null, time_zone: null });
      const rows = [...children].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
      return Response.json(rows[0]);
    } } });
    expect(await loadFamilyProvince(db, "parent", admin)).toBe("ON");
    expect(requests[0].pathname).toBe(admin ? "/rest/v1/rpc/admin_children" : "/rest/v1/children");
    expect(requests[0].searchParams.get("parent_id")).toBe("eq.parent");
    expect(requests[0].searchParams.get("order")).toBe("created_at.asc,id.asc");
    expect(requests[0].searchParams.get("limit")).toBe("1");
    expect(await familyRetryTime(db, Date.parse("2026-11-09T06:30:00Z"))).toEqual({
      retryWhen: "1:30 a.m. on Monday, November 9", retryTime: "1:30 a.m.",
    });
  });
});

describe("one family's zone for the scan results page (#715)", () => {
  const client = (parent: Record<string, unknown> | null) => {
    const requests: URL[] = [];
    const db = createClient<Database>("https://fixture.invalid", "key", { auth: { persistSession: false }, global: { fetch: async (input) => {
      const url = new URL(String(input)); requests.push(url);
      if (url.pathname.endsWith("parents")) return Response.json(parent);
      return Response.json(children[2]);
    } } });
    return { db, requests };
  };
  it("reads that parent's own zone, then postal code, then the oldest child's province", async () => {
    const valid = client({ postal: "V3S 1A1", time_zone: "America/Halifax" });
    expect(await loadFamilyZone(valid.db, "parent")).toBe("America/Halifax");
    expect(valid.requests.every((u) => u.searchParams.get(u.pathname.endsWith("parents") ? "id" : "parent_id") === "eq.parent")).toBe(true);
    expect(familyZone({ postal: "M5V 2T6" })).toEqual(await loadFamilyZone(client({ postal: "M5V 2T6", time_zone: null }).db, "parent"));
    expect(await loadFamilyZone(client({ postal: null, time_zone: "Not/AZone" }).db, "parent")).toBe("America/Toronto");
  });
});


describe("batched family zones", () => {
  it("matches individual reads and uses two queries for several families", async () => {
    const parents = [
      { id: "zone", postal: "V3S 1A1", time_zone: "America/Halifax" },
      { id: "postal", postal: "M5V 2T6", time_zone: null },
      { id: "province", postal: null, time_zone: null },
    ];
    const kids = [
      { id: "a", parent_id: "province", first_name: "A", created_at: "2020-01-01", province: "AB" },
      { id: "b", parent_id: "province", first_name: "B", created_at: "2021-01-01", province: "ON" },
    ];
    const requests: URL[] = [];
    const db = createClient<Database>("https://fixture.invalid", "key", { auth: { persistSession: false }, global: { fetch: async (input) => {
      const url = new URL(String(input)); requests.push(url);
      const isParent = url.pathname.endsWith("parents"), param = url.searchParams.get(isParent ? "id" : "parent_id")!;
      const rows = isParent ? parents : kids;
      if (param.startsWith("eq.")) {
        const id = param.slice(3);
        const matches = rows.filter((r) => ("parent_id" in r ? r.parent_id : r.id) === id);
        return Response.json(matches[0] ?? null);
      }
      return Response.json(rows);
    } } });
    const ids = ["zone", "postal", "province", "missing"];
    expect(await loadFamilyZones(db, [])).toEqual(new Map());
    expect(requests).toHaveLength(0);
    const batched = await loadFamilyZones(db, ids);
    expect(requests).toHaveLength(2);
    for (const id of ids) expect(batched.get(id)).toBe(await loadFamilyZone(db, id));
    expect([...batched.values()]).toEqual(["America/Halifax", "America/Toronto", "America/Edmonton", "America/Vancouver"]);
  });
});

describe("UNI-361 the oldest child's country and subdivision", () => {
  // Quebec and US children are stored with province "other"; the tie on created_at is broken by child ID.
  const kids = [
    { id: "c", parent_id: "us", created_at: "2020-01-01", province: "other", country: "US", subdivision: "CA" },
    { id: "z", parent_id: "qc", created_at: "2021-01-01", province: "BC", country: "CA", subdivision: "BC" },
    { id: "b", parent_id: "qc", created_at: "2020-01-01", province: "other", country: "US", subdivision: "NY" },
    { id: "a", parent_id: "qc", created_at: "2020-01-01", province: "other", country: "CA", subdivision: "QC" },
    { id: "d", parent_id: "legacy", created_at: "2020-01-01", province: "ON", country: null, subdivision: null },
  ];
  const fixture = () => {
    const requests: URL[] = [];
    const db = createClient<Database>("https://fixture.invalid", "key", { auth: { persistSession: false }, global: { fetch: async (input) => {
      const url = new URL(String(input)); requests.push(url);
      const isParent = url.pathname.endsWith("parents"), param = url.searchParams.get(isParent ? "id" : "parent_id")!;
      if (isParent) return Response.json(param.startsWith("eq.") ? { postal: null, time_zone: null } : ["us", "qc", "legacy"].map((id) => ({ id, postal: null, time_zone: null })));
      const ids = param.startsWith("eq.") ? [param.slice(3)] : param.slice(4, -1).split(",");
      const rows = kids.filter((k) => ids.includes(k.parent_id)).sort((x, y) => x.created_at.localeCompare(y.created_at) || x.id.localeCompare(y.id));
      return Response.json(param.startsWith("eq.") ? rows[0] ?? null : rows);
    } } });
    return { db, requests };
  };

  it.each([false, true])("reads the region with the province for session and admin reads, admin=%s", async (admin) => {
    const { db, requests } = fixture();
    expect(await loadFamilyRegion(db, "qc", admin)).toEqual({ province: "other", country: "CA", subdivision: "QC" });
    expect(requests[0].pathname).toBe(admin ? "/rest/v1/rpc/admin_children" : "/rest/v1/children");
    expect(requests[0].searchParams.get("select")).toBe("id,created_at,province,country,subdivision");
    expect(requests[0].searchParams.get("order")).toBe("created_at.asc,id.asc");
    expect(requests[0].searchParams.get("limit")).toBe("1");
    expect(await loadFamilyProvince(db, "qc", admin)).toBe("other");
    expect(await loadFamilyRegion(db, "none", admin)).toEqual({ province: null, country: null, subdivision: null });
  });

  it("gives a Quebec family Eastern time for one family, a batch and a retry time", async () => {
    const { db, requests } = fixture();
    expect(await loadFamilyZone(db, "qc")).toBe("America/Toronto");
    expect(await loadFamilyZone(db, "us")).toBe("America/Los_Angeles");
    expect(await loadFamilyZone(db, "legacy")).toBe("America/Toronto");
    requests.length = 0;
    expect(await loadFamilyZones(db, ["qc", "us", "legacy"])).toEqual(new Map([["qc", "America/Toronto"], ["us", "America/Los_Angeles"], ["legacy", "America/Toronto"]]));
    expect(requests.find((u) => u.pathname.endsWith("children"))?.searchParams.get("select")).toBe("id,parent_id,first_name,province,country,subdivision,created_at");
    // Sunday 9:30 p.m. Pacific is already Monday in Quebec.
    const at = Date.parse("2026-11-09T05:30:00Z");
    const session = createClient<Database>("https://fixture.invalid", "key", { auth: { persistSession: false }, global: { fetch: async (input) => {
      const url = new URL(String(input));
      return Response.json(url.pathname.endsWith("parents") ? { postal: null, time_zone: null } : kids[3]);
    } } });
    expect(await familyRetryTime(session, at)).toEqual({ retryWhen: "12:30 a.m. on Monday, November 9", retryTime: "12:30 a.m." });
  });
});
