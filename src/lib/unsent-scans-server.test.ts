import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { setProductObserver, type ProductEvent } from "@/lib/product-monitoring";
import type { MarkingDecision } from "@/lib/scan-marking-access";
import { unsentScans } from "@/lib/unsent-scans-server";
import { unsentText } from "@/lib/unsent-scans";

type Row = Record<string, unknown>;
const REVISION = "a".repeat(28);
const NOW = Date.parse("2026-12-20T12:00:00Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const kids = [{ id: "ava", firstName: "Ava" }, { id: "ben", firstName: "Ben" }, { id: "cam", firstName: "Cam" }];
const open: MarkingDecision = { open: true, reason: "open" };

let tables: Record<string, Row[]>, broken: Set<string>, events: ProductEvent[], asked: string[];

const matches = (value: unknown, filter: string): boolean => {
  if (filter.startsWith("not.")) return !matches(value, filter.slice(4));
  if (filter === "is.null") return value === null;
  if (filter.startsWith("eq.")) return String(value) === filter.slice(3);
  if (filter.startsWith("gt.")) return String(value) > filter.slice(3);
  if (filter.startsWith("in.(")) return filter.slice(4, -1).split(",").map((v) => v.replace(/^"|"$/g, "")).includes(String(value));
  throw new Error(`unknown filter ${filter}`);
};
const db = createClient<Database>("https://unsent.example.test", "synthetic", { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: async (input) => {
  const url = new URL(String(input));
  const table = url.pathname.split("/").at(-1)!;
  asked.push(table);
  if (broken.has(table)) return Response.json({ message: "refused" }, { status: 400 });
  const filters = [...url.searchParams].filter(([key]) => !["select", "order", "offset", "limit"].includes(key));
  const rows = tables[table].filter((row) => filters.every(([key, filter]) => matches(row[key], filter)));
  return Response.json(rows, { headers: { "content-range": `${rows.length ? `0-${rows.length - 1}` : "*"}/${rows.length}` } });
} } });

function photo(id: string, child: string, change: Row = {}, calibration: Row | null = {}) {
  tables.scan_photos.push({ id, parent_id: "family", child_id: child, page_id: `page-${id}`, workbook_id: "book", state: "saved", created_at: ago(120), expires_at: "2027-06-01T00:00:00.000Z",
    printed_revision: REVISION, sent_at: null, send_after: null, send_undone_at: null, photo_check: null, retake_of: null, ...change });
  if (calibration) tables.scan_calibrations.push({ photo_id: id, parent_id: "family", state: "ready", printed_revision: REVISION, sheetCheck: 2, ...calibration });
}
const review = (id: string, change: Row = {}) => tables.scan_manual_reviews.push({ photo_id: id, parent_id: "family", requested_at: ago(30), placed_at: null, dismissed_at: null, until_at: "2026-12-21T00:00:00.000Z", retake_hint: null, ...change });
const problem = { state: "done", version: 1, model: "m", probabilities: { blurry: 0.9 }, problem: "blurry", usd: null, ms: 1, at: ago(119) };
const refused = { state: "refused", reason: "faint" };
const read = (o: Parameters<typeof unsentScans>[2] = {}, children = kids) => unsentScans("family", children, { db, now: NOW, env: {}, decide: async () => open, ...o });
const counts = (childId: string, name: string, ready: number, checking: number, look: number) => ({ childId, name, ready, checking, look });

beforeEach(() => {
  tables = { scan_photos: [], scan_calibrations: [], scan_manual_reviews: [] };
  broken = new Set();
  events = [];
  asked = [];
  setProductObserver((event) => { events.push(event); });
});
afterEach(() => { setProductObserver(null); vi.unstubAllEnvs(); });

describe("the pages a family still has to submit", () => {
  it("counts each child's pages by what the parent can do, in the family's order", async () => {
    photo("b1", "ben"); photo("b2", "ben");
    photo("b3", "ben", { state: "pending" }, null);
    photo("b4", "ben", {}, { state: "running" });
    photo("b5", "ben", {}, null);
    photo("b6", "ben", {}, refused);
    photo("b7", "ben", { photo_check: problem });
    photo("a1", "ava", { photo_check: { state: "pending", token: "t", at: ago(1) } });
    photo("other", "ben", { parent_id: "another-family" });
    photo("stranger", "not-shown");
    expect(await read()).toEqual([counts("ava", "Ava", 0, 1, 0), counts("ben", "Ben", 2, 3, 2)]);
    expect(events).toEqual([]);
  });

  it("asks for nothing more when every page is sent", async () => {
    photo("b1", "ben", { sent_at: ago(5) });
    expect(await read()).toEqual([]);
    expect(asked).toEqual(["scan_photos"]);
  });

  it("drops a page once it is sent, and the child once all are", async () => {
    photo("b1", "ben"); photo("b2", "ben");
    tables.scan_photos[0].sent_at = ago(0);
    expect(await read()).toEqual([counts("ben", "Ben", 1, 0, 0)]);
    tables.scan_photos[1].sent_at = ago(0);
    expect(await read()).toEqual([]);
  });

  it.each<[string, Row, Row]>([
    ["expired by date", { expires_at: ago(1) }, {}],
    ["abandoned while pending", { state: "pending", created_at: ago(24 * 60) }, {}],
    ["deleted or replaced", { state: "deleted" }, {}],
    ["expired", { state: "expired" }, {}],
    ["rejected", { state: "rejected" }, {}],
    ["still uploading", { state: "processing" }, {}],
    ["without a page", { page_id: null }, {}],
    ["of another printing", {}, { printed_revision: "b".repeat(28) }],
  ])("leaves out a photo that is %s", async (_name, change, calibration) => {
    photo("b1", "ben", change, calibration);
    expect(await read()).toEqual([]);
  });

  it("treats an old check, and one the scanner has not claimed, as still checking", async () => {
    photo("b1", "ben", {}, { sheetCheck: 1 });
    expect(await read()).toEqual([counts("ben", "Ben", 0, 1, 0)]);
    photo("b2", "ben");
    expect(await read({ env: { PHOTO_CHECK_FAKE: "clear" } })).toEqual([counts("ben", "Ben", 0, 2, 0)]);
  });
});

describe("pages about to be sent, and Undo", () => {
  it.each([[-0.1, 0], [-9, 0], [10, 0], [19, 0], [21, 1], [-11, 1]])("a hold that ended %s minutes ago leaves %s to remind about", async (minutes, ready) => {
    photo("b1", "ben", { send_after: ago(minutes) });
    expect(await read()).toEqual(ready ? [counts("ben", "Ben", 1, 0, 0)] : []);
  });
  it("reminds about a page whose send the parent undid", async () => {
    photo("b1", "ben", { send_after: ago(1), send_undone_at: ago(1) });
    expect(await read()).toEqual([counts("ben", "Ben", 1, 0, 0)]);
  });
  it("still shows a held page that has a photo problem, because it will not send itself", async () => {
    photo("b1", "ben", { send_after: ago(1), photo_check: problem });
    expect(await read()).toEqual([counts("ben", "Ben", 0, 0, 1)]);
  });
});

describe("pages with the team", () => {
  it.each<[string, Row, Row]>([
    ["its retake", { page_id: null, retake_of: "b1" }, {}],
    ["another photo of the page", { page_id: "page-b1" }, {}],
    ["an unmatched photo that names it", { page_id: null }, { retake_hint: "b1" }],
  ])("leaves out a refused page when the team has %s", async (_name, candidate, asking) => {
    photo("b1", "ben", {}, refused);
    photo("retake", "ben", { state: "rejected", ...candidate }, null);
    review("retake", asking);
    expect(await read()).toEqual([]);
  });
  it.each<[string, Row]>([["never asked", { requested_at: null }], ["dismissed", { dismissed_at: ago(1) }], ["past its time", { until_at: ago(1) }]])("asks for another look when the review was %s", async (_name, change) => {
    photo("b1", "ben", {}, refused);
    photo("retake", "ben", { state: "rejected", retake_of: "b1" }, null);
    review("retake", change);
    expect(await read()).toEqual([counts("ben", "Ben", 0, 0, 1)]);
  });
  it.each<[string, Row, Row]>([["an unmatched photo", {}, { retake_hint: "b1" }], ["a retake", { retake_of: "b1", page_id: "page-b1" }, {}]])("asks for another look again once the parent deletes %s from the team's queue", async (_name, candidate, asking) => {
    photo("b1", "ben", {}, refused);
    photo("retake", "ben", { state: "deleted", page_id: null, ...candidate }, null);
    review("retake", asking);
    expect(await read()).toEqual([counts("ben", "Ben", 0, 0, 1)]);
  });
  it("leaves out a page the team placed", async () => {
    photo("b1", "ben"); photo("b2", "ben");
    review("b1", { placed_at: ago(2), until_at: ago(1) });
    expect(await read()).toEqual([counts("ben", "Ben", 1, 0, 0)]);
  });
});

describe("children who cannot submit, and reads that fail", () => {
  it.each(["no_plan", "ended", "paused", "payment_failed", "off"] as const)("leaves out only the child whose submission is closed: %s", async (reason) => {
    photo("a1", "ava"); photo("b1", "ben");
    expect(await read({ decide: async (_family, child) => (child === "ava" ? { open: false, reason } : open) })).toEqual([counts("ben", "Ben", 1, 0, 0)]);
    expect(events).toEqual([]);
  });
  it.each<[string, () => Promise<MarkingDecision>]>([
    ["cannot be read", async () => ({ open: false, reason: "read_failed" })],
    ["throws", async () => { throw new Error("down"); }],
  ])("reports a plan that %s and keeps the other child", async (_name, decide) => {
    photo("a1", "ava"); photo("b1", "ben");
    expect(await read({ decide: (_family, child) => (child === "ava" ? decide() : Promise.resolve(open)) })).toEqual([counts("ben", "Ben", 1, 0, 0)]);
    expect(events).toEqual([{ code: "dashboard.request_failed", attributes: { step: "stack" } }]);
  });
  it.each(["scan_photos", "scan_calibrations", "scan_manual_reviews"])("shows no reminder rather than a wrong count when %s cannot be read", async (table) => {
    photo("b1", "ben");
    broken.add(table);
    expect(await read()).toEqual([]);
    expect(events).toEqual([{ code: "dashboard.request_failed", attributes: { step: "stack" } }]);
  });
  it("reports a missing database client, and reads nothing for a family without children", async () => {
    expect(await read({ db: null })).toEqual([]);
    expect(events).toHaveLength(1);
    expect(await read({}, [])).toEqual([]);
    expect(asked).toEqual([]);
  });
  it("reads every page of a large pile", async () => {
    for (let i = 0; i < 230; i++) photo(`b${i}`, "ben");
    expect(await read()).toEqual([counts("ben", "Ben", 230, 0, 0)]);
    expect(asked.filter((t) => t === "scan_calibrations")).toHaveLength(3);
  });
});

it.each([
  [counts("ben", "Ben", 1, 0, 0), "1 page is ready to send."],
  [counts("ben", "Ben", 3, 1, 2), "3 pages are ready to send. 1 page still needs checking. 2 pages need another look."],
  [counts("ben", "Ben", 0, 2, 1), "2 pages still need checking. 1 page needs another look."],
])("says what is left for %j", (scans, text) => { expect(unsentText(scans)).toBe(text); });
