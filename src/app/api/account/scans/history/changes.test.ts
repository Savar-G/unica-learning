import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { HistoryPage } from "@/lib/scan-history";
vi.mock("server-only", () => ({}));
const fake = vi.hoisted(() => ({ released: true, active: true, signedIn: true, db: null as unknown }));
vi.mock("@/lib/scan-photo-server", () => ({ scanSession: async () => { if (!fake.signedIn) throw Error("signed_out"); return { admin: fake.db, parent: "owner", active: async () => fake.active }; }, scanJson: (data: unknown, status = 200) => Response.json(data, { status }) }));
vi.mock("@/lib/scan-marking-server", () => ({ markingAccess: async () => fake.released }));
import { GET } from "./route";

const uuid = (kind: number, n: number) => `${String(kind).padStart(8, "0")}-4444-4444-8444-${String(n).padStart(12, "0")}`;
const CHILD = uuid(1, 1), BOOK = uuid(2, 1), NOW = Date.parse("2026-12-10T00:00:00Z");
type Photo = { id: string; state: string; created_at: string; expires_at: string; sent_at: string | null };
type Job = { photo_id: string; state: string; blocked_reason: string | null };
type Mark = { id: string; result_version: number; observation: Record<string, unknown> };
type Page = { id: string; page_number: number; day_label: string; scan_photos: Photo[]; scan_marking_jobs: Job[]; scan_marking_items: Mark[] };
type Book = { id: string; number: number; status: string; printed_revision: string; children: { first_name: string }; workbook_pages: Page[] };
let books: Book[], revision: number, owned: boolean, checkFails: boolean, asked: string[], beforeHistory: null | (() => void), serial: number;

const page = (n: number): Page => ({ id: uuid(3, n), page_number: n, day_label: `Day ${Math.ceil(n / 20)}`, scan_photos: [], scan_marking_jobs: [], scan_marking_items: [] });
const observationOf = (mark: Mark, version: number, state: string, result: string | null, extra: object = {}) => Object.assign(mark, { result_version: version,
  observation: { ...mark.observation, state, result, resultVersion: version, method: result ? "parent" : "code", actor: result ? "parent" : "system", ...extra } });
function scan(p: Page) {
  const n = ++serial, photo: Photo = { id: uuid(4, n), state: "saved", created_at: new Date(NOW - 1e6 + n).toISOString(), expires_at: new Date(NOW + 90 * 864e5).toISOString(), sent_at: new Date(NOW - 1e5).toISOString() };
  p.scan_photos.push(photo);
  return photo;
}
function claim(p: Page, photo: Photo) {
  p.scan_marking_jobs.push({ photo_id: photo.id, state: "running", blocked_reason: null });
  if (p.scan_marking_items.length) return;
  for (let q = 1; q <= 3; q++) {
    const identity = { workbookId: BOOK, printedRevision: "frozen", pageId: p.id, itemId: `q${q}` };
    p.scan_marking_items.push({ id: uuid(5, ++serial), result_version: 1, observation: { version: 1, identity, evidence: { photoRevision: photo.id }, readAnswerText: null, regions: [], certainty: "not-read",
      state: "pending", method: "code", result: null, teaching: null, mastery: { eligible: false, reason: "no-teaching-context" }, help: "none", actor: "system", resultVersion: 1 } });
  }
}
function finish(p: Page, result: string) {
  for (const m of p.scan_marking_items) observationOf(m, m.result_version + 1, "parent-checked", result);
  for (const j of p.scan_marking_jobs) j.state = "finished";
  revision++;
}

function pick(row: Record<string, unknown>, select: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  let depth = 0, start = 0;
  const parts: string[] = [];
  for (let i = 0; i <= select.length; i++) {
    if (select[i] === "(") depth++;
    if (select[i] === ")") depth--;
    if (i === select.length || (select[i] === "," && depth === 0)) { parts.push(select.slice(start, i)); start = i + 1; }
  }
  for (const part of parts) {
    const open = part.indexOf("(");
    const name = (open < 0 ? part : part.slice(0, open)).split("!")[0], inner = open < 0 ? null : part.slice(open + 1, -1);
    if (!(name in row)) throw new Error(`no column ${name}`);
    const value = row[name];
    out[name] = inner === null ? value : Array.isArray(value) ? value.map(v => pick(v, inner)) : pick(value as Record<string, unknown>, inner);
  }
  return out;
}
const shipped = (workbook?: string | null) => books.filter(b => b.status === "shipped" && (!workbook || b.id === workbook));
function history(filter: { workbook?: string; after?: string }) {
  const rows = shipped(filter.workbook).flatMap(b => b.workbook_pages.map(p => ({ b, p }))).filter(({ p }) => !filter.after || p.id > filter.after).sort((x, y) => (x.p.id < y.p.id ? -1 : 1)).slice(0, 100);
  return { budget: null, pages: rows.map(({ b, p }) => ({ id: p.id, childId: CHILD, childName: b.children.first_name, workbookId: b.id, book: b.number, revision: b.printed_revision, day: p.day_label, pageNumber: p.page_number, spend: [],
    photos: p.scan_photos.map(s => ({ id: s.id, state: s.state, at: s.created_at, expiresAt: s.expires_at, sentAt: s.sent_at })),
    jobs: p.scan_marking_jobs.map(j => ({ photo: j.photo_id, state: j.state, blocked: j.blocked_reason, dispatches: 1 })),
    marks: p.scan_marking_items.map((m, i) => ({ expected: { identity: m.observation.identity, number: i + 1, method: "code", scoredRegions: ["a"], mastery: m.observation.mastery, teaching: null }, observation: m.observation,
      original_event: null, event_id: null, evidence_at: "2026-12-01T00:00:00Z", model: null, prompt: null })) })) };
}
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  Object.assign(fake, { released: true, active: true, signedIn: true });
  revision = 0; serial = 0; owned = true; checkFails = false; asked = []; beforeHistory = null;
  books = [{ id: BOOK, number: 2, status: "shipped", printed_revision: "frozen", children: { first_name: "Synthetic" }, workbook_pages: Array.from({ length: 200 }, (_, i) => page(i + 1)) }];
  for (const p of books[0].workbook_pages) { claim(p, scan(p)); finish(p, "right"); }
  fake.db = createClient<Database>("https://synthetic.invalid", "synthetic", { global: { fetch: async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/workbooks")) {
      asked.push("check");
      expect(url.searchParams.get("parent_id")).toBe("eq.owner"); expect(url.searchParams.get("child_id")).toBe(`eq.${CHILD}`); expect(url.searchParams.get("status")).toBe("eq.shipped");
      if (checkFails) return Response.json({ code: "PGRST200", message: "synthetic" }, { status: 400 });
      return Response.json(shipped(url.searchParams.get("id")?.slice(3)).map(b => pick(b as unknown as Record<string, unknown>, url.searchParams.get("select")!)));
    }
    const args = JSON.parse(String(init?.body));
    asked.push(args.p_action);
    expect(args).toMatchObject({ p_parent: "owner", p_data: { child: CHILD } });
    if (!owned) return Response.json(null);
    if (args.p_action === "revision") return Response.json(revision);
    beforeHistory?.(); beforeHistory = null;
    return Response.json(history(args.p_data));
  } } });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

type Reply = { pages: HistoryPage[]; after: string | null; version: string | null; unchanged?: boolean };
type Query = Record<string, string>;
async function get(query: Query = {}) {
  asked = [];
  const response = await GET(new Request(`https://synthetic.invalid/api/account/scans/history?${new URLSearchParams({ child: CHILD, workbook: BOOK, status: "all", all: "1", ...query })}`));
  return { status: response.status, body: await response.json() as Reply, asked: [...asked].sort() };
}
const first = () => books[0].workbook_pages[0];

it("answers a 200-page book in one reply, and asks only the change check when nothing changed", async () => {
  const full = await get();
  expect(full.body.pages).toHaveLength(200); expect(full.body.after).toBeNull();
  expect(full.body.pages.map(p => p.pageNumber)).toEqual(Array.from({ length: 200 }, (_, i) => i + 1));
  expect(full.asked).toEqual(["check", "history", "history", "history", "revision"]);
  const again = await get({ known: full.body.version! });
  expect(again).toEqual({ status: 200, body: { unchanged: true }, asked: ["check", "revision"] });
});

it("keeps 25 pages in the older list and in the replies of an open tab from before this change", async () => {
  for (const query of [{ all: "" }, { all: "1", workbook: "" }] as Query[]) {
    const { body } = await get(query);
    expect(body.pages).toHaveLength(25); expect(body.after).toBe(body.pages[24].id);
    const next = await get({ ...query, after: body.after! });
    expect(next.body.pages[0].pageNumber).toBe(26);
  }
});

const changes: [string, () => void][] = [
  ["a new photo", () => { scan(first()); }],
  ["a deleted photo", () => { first().scan_photos[0].state = "deleted"; }],
  ["a photo that is sent", () => { first().scan_photos[0].sent_at = new Date(NOW).toISOString(); }],
  ["a photo with another expiry time", () => { first().scan_photos[0].expires_at = new Date(NOW + 1000).toISOString(); }],
  ["a photo that expires as time passes", () => { vi.setSystemTime(NOW + 91 * 864e5); }],
  ["a photo filed under another page", () => { books[0].workbook_pages[1].scan_photos.push(first().scan_photos.pop()!); }],
  ["a new job", () => { first().scan_marking_jobs.push({ photo_id: uuid(4, 9999), state: "queued", blocked_reason: null }); }],
  ["a job that changes state", () => { first().scan_marking_jobs[0].state = "queued"; }],
  ["a job that stops", () => { first().scan_marking_jobs[0].blocked_reason = "attempts"; }],
  ["a new mark", () => { first().scan_marking_items.push({ ...first().scan_marking_items[0], id: uuid(5, 9999) }); }],
  ["a mark changed without the child's revision", () => { const m = first().scan_marking_items[0]; observationOf(m, m.result_version + 1, "pending", null, { certainty: "uncertain", issue: "covered" }); }],
  ["the child's marking revision", () => { revision++; }],
  ["a page that is gone", () => { books[0].workbook_pages.pop(); }],
  ["another printing of the book", () => { books[0].printed_revision = "again"; }],
  ["a renamed child", () => { books[0].children.first_name = "Renamed"; }],
  ["a new release of the site", () => { vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "next"); }],
];
it.each(changes)("reads the whole book again after %s", async (_kind, change) => {
  const { version } = (await get()).body;
  change();
  const next = await get({ known: version! });
  vi.unstubAllEnvs();
  expect(next.body.unchanged).toBeUndefined();
  expect(next.asked).toContain("history");
  expect(next.body.version).not.toBe(version);
});

it("never says unchanged when the answer would differ, over random photo, job and mark changes", async () => {
  books[0].workbook_pages = books[0].workbook_pages.slice(0, 6);
  let seed = 7;
  const pickOne = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
  const steps: ((p: Page) => void)[] = [
    p => { scan(p); }, p => { const s = p.scan_photos.at(-1); if (s) s.state = ["saved", "deleted", "expired", "rejected"][pickOne(4)]; },
    p => { const s = p.scan_photos.at(-1); if (s) s.sent_at = null; }, p => { const s = p.scan_photos.at(-1); if (s && !p.scan_marking_jobs.some(j => j.photo_id === s.id)) claim(p, s); },
    p => { const j = p.scan_marking_jobs.at(-1); if (j) Object.assign(j, { state: "queued", blocked_reason: ["pending", "budget"][pickOne(2)] }); },
    p => { const j = p.scan_marking_jobs.at(-1); if (j) Object.assign(j, { state: "finished", blocked_reason: ["attempts", "unfinished", null][pickOne(3)] }); },
    p => { finish(p, ["right", "wrong", "blank"][pickOne(3)]); }, p => { const m = p.scan_marking_items.at(-1); if (m) observationOf(m, m.result_version + 1, "pending", null); },
    () => {}, () => { vi.setSystemTime(Date.now() + pickOne(30) * 864e5); },
  ];
  let last = (await get()).body, unchanged = 0;
  for (let i = 0; i < 400; i++) {
    steps[pickOne(steps.length)](books[0].workbook_pages[pickOne(6)]);
    const truth = (await get()).body, reply = (await get({ known: last.version! })).body;
    if (reply.unchanged) { unchanged++; expect(truth.pages).toEqual(last.pages); } else expect(reply).toEqual(truth);
    last = truth;
  }
  expect(unchanged).toBeGreaterThan(20); expect(unchanged).toBeLessThan(300);
}, 60_000);

it("shows a change that lands between the check and the read, and still reads again next time", async () => {
  beforeHistory = () => { observationOf(first().scan_marking_items[0], 3, "parent-checked", "wrong"); revision++; };
  const { body } = await get();
  expect(body.pages[0].wrong).toBe(1);
  expect((await get({ known: body.version! })).asked).toContain("history");
});

describe("the cheap reply keeps every check", () => {
  it.each([["another family's child", () => { owned = false; }], ["an ended session", () => { fake.active = false; }], ["a family without marking", () => { fake.released = false; }]])("refuses %s", async (_name, block) => {
    const { version } = (await get()).body;
    block();
    const next = await get({ known: version! });
    expect(next.status).toBe(404); expect(next.body).toEqual({ error: "refused" }); expect(next.asked).not.toContain("history");
  });
  it("refuses a signed-out request, and a version that this route never gave", async () => {
    const { version } = (await get()).body;
    fake.signedIn = false; await expect(get({ known: version! })).rejects.toThrow("signed_out"); fake.signedIn = true;
    expect((await get({ known: "not-a-version" })).status).toBe(400); expect(asked).toEqual([]);
  });
  it("does not accept the version of another question", async () => {
    const { version } = (await get()).body;
    for (const other of [{ status: "review" }, { all: "" }, { after: uuid(3, 25) }] as Query[]) expect((await get({ ...other, known: version! })).asked).toContain("history");
  });
});

it("reads everything, and gives no version, when the check fails or is too large to trust", async () => {
  const { version } = (await get()).body, log = vi.spyOn(console, "error").mockImplementation(() => {});
  checkFails = true;
  const failed = await get({ known: version! });
  expect(failed.body.pages).toHaveLength(200); expect(failed.body.version).toBeNull(); expect(log).toHaveBeenCalledWith("[scan history] change check failed", "PGRST200");
  checkFails = false;
  first().scan_photos = Array.from({ length: 1000 }, (_, i) => ({ ...first().scan_photos[0], id: uuid(6, i) }));
  const large = await get({ known: version! });
  expect(large.body.pages).toHaveLength(200); expect(large.body.version).toBeNull();
});

it("every database writer that changes a mark also raises the mark's version, which the check reads", () => {
  const sql = readdirSync("supabase/migrations").filter(name => name.endsWith(".sql")).map(name => readFileSync(`supabase/migrations/${name}`, "utf8"));
  const writes = sql.flatMap(text => text.split(";").filter(part => /(update|insert into) public\.scan_marking_items/.test(part) || /scan_marking_items\.result_version/.test(part)));
  const changing = writes.filter(part => /set\s+observation\s*=/.test(part));
  expect(changing.length).toBeGreaterThan(10);
  expect(changing.filter(part => !/result_version\s*=\s*(m\.|scan_marking_items\.)?result_version\s*\+\s*1/.test(part))).toEqual([]);
  expect(sql.filter(text => /delete from public\.scan_marking_items/.test(text))).toEqual([]);
});
