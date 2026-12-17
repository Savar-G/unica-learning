import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/lib/database";

const fake = vi.hoisted(() => ({ service: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase-auth", () => ({ adminClient: () => fake.service }));
import { contactNoteText, followUpNote, isFollowedUp, placedLowerRows, reopenNote, type PlacedLowerInput } from "@/lib/admin-placed-lower";
import { loadPlacedLower } from "@/lib/admin-placed-lower-server";

// Made-up families only.
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const RESULT = id(101);
const NOW = Date.parse("2026-12-18T20:00:00Z");
type Row = Record<string, unknown>;

const input = (over: Partial<PlacedLowerInput> = {}): PlacedLowerInput => ({
  tests: [{ resultId: RESULT, childId: "leah", parentId: "fam", completedAt: "2026-12-10T00:00:00Z", placed: { level: "Level 2", topic: "2-7" } }],
  children: [{ id: "leah", parent_id: "fam", first_name: "Leah" }], parents: [{ id: "fam", name: "Pat", email: "pat@example.invalid", phone: "555-0100" }],
  plans: [], cards: [], books: [], runs: [], reservations: [], waitlistJoins: [], notes: new Map([["fam", []]]), ...over,
});

describe("what a child has", () => {
  it("lists a plan, a saved card, books and drafts, and leaves out a child with none of them", () => {
    expect(placedLowerRows(input())).toEqual([]);
    expect(placedLowerRows(input({ plans: [{ child_id: "leah", kind: "not_started" }], cards: [{ child_id: "other" }] }))).toEqual([]);
    const [row] = placedLowerRows(input({
      plans: [{ child_id: "leah", kind: "ended" }], cards: [{ child_id: "leah" }],
      books: [{ id: "b2", child_id: "leah", number: 2, status: "draft" }, { id: "b1", child_id: "leah", number: 1, status: "shipped" }],
      runs: [{ child_id: "leah", number: 2, status: "done", draft_id: "b2" }, { child_id: "leah", number: 1, status: "done", draft_id: "old" }, { child_id: "leah", number: 3, status: "done", draft_id: "d3" }],
    }));
    expect(row).toMatchObject({ child: "Leah", parent: { name: "Pat", email: "pat@example.invalid", phone: "555-0100" }, placed: { level: "Level 2", topic: "2-7" },
      has: ["Ended plan", "Saved card", "Book 1 shipped", "Book 2 draft", "Book 3 draft"] });
  });

  it("leaves voided books and earlier drafts out but counts a new replacement", () => {
    const books = [{ id: "b2", child_id: "leah", number: 2, status: "voided", voided_at: "2026-11-02T00:00:00Z" }] as const;
    const earlier = { child_id: "leah", number: 1, status: "done", draft_id: "old", created_at: "2026-11-01T00:00:00Z" };
    const runs = [earlier, { ...earlier, number: 2, draft_id: "b2" }];
    expect(placedLowerRows(input({ books, runs }))).toEqual([]);
    const replacement = { ...earlier, draft_id: "new", created_at: "2026-11-03T00:00:00Z" };
    expect(placedLowerRows(input({ books, runs: [...runs, replacement] }))[0].has).toEqual(["Book 1 draft"]);
    expect(placedLowerRows(input({ books: [...books, { id: "new", child_id: "leah", number: 1, status: "approved" }], runs }))[0].has).toEqual(["Book 1 approved"]);
  });

  it.each([["queued", "Book 1 being made"], ["running", "Book 1 being made"], ["done", "Book 1 draft"]])("counts a %s run with no stored book", (status, text) => {
    expect(placedLowerRows(input({ runs: [{ child_id: "leah", number: 1, status, draft_id: null }] }))[0].has).toEqual([text]);
  });

  it("counts a book the newer maker reserved, once: as reserved until it is stored, then by its status", () => {
    const reservations = [{ child_id: "leah", workbook_id: "v2", workbook_number: 2 }, { child_id: "other", workbook_id: "v9", workbook_number: 9 }];
    expect(placedLowerRows(input({ reservations }))[0].has).toEqual(["Book 2 reserved, not published"]);
    expect(placedLowerRows(input({ reservations, books: [{ id: "v2", child_id: "leah", number: 2, status: "draft" }] }))[0].has).toEqual(["Book 2 draft"]);
  });
});

describe("whether staff followed up", () => {
  const cards = [{ child_id: "leah" }, { child_id: "sam" }];
  const note = (at: string, text: string, childId: string | null = "leah", noteId = id(Date.parse(at) % 1_000_000_000_000)) =>
    ({ id: noteId, at, childId, by: "Staff", note: text });
  const status = (notes: ReturnType<typeof note>[] | null) => placedLowerRows(input({ cards, notes: new Map([["fam", notes]]) }))[0];

  it("is a follow-up note on this child since this result, the newest one", () => {
    const row = status([note("2026-12-11T00:00:00Z", followUpNote(RESULT, " Called Pat. ")), note("2026-12-12T00:00:00Z", followUpNote(RESULT, "Emailed too."))]);
    expect(row.followUp).toMatchObject({ at: "2026-12-12T00:00:00Z", by: "Staff", text: "Emailed too." });
    expect(isFollowedUp(row)).toBe(true);
  });

  it("is not a note about something else, a note on a sibling or the family, or a follow-up before this result", () => {
    for (const other of [note("2026-12-11T00:00:00Z", "Asked for the address."), note("2026-12-11T00:00:00Z", followUpNote(RESULT, "About Sam."), "sam"), note("2026-12-11T00:00:00Z", followUpNote(RESULT, "Both."), null)]) {
      const row = status([other]);
      expect(row.followUp).toBeNull();
      // The family was still contacted, so staff see that before they contact them again.
      expect(row.otherContact).toEqual({ at: "2026-12-11T00:00:00Z", by: "Staff" });
    }
    expect(status([note("2026-12-09T00:00:00Z", followUpNote(RESULT, "An earlier result."))])).toMatchObject({ followUp: null, otherContact: null });
  });

  it("puts a follow-up saved by mistake back in front, with why, until a newer follow-up", () => {
    const mistake = note("2026-12-11T00:00:00Z", followUpNote(RESULT, "Wrong family."));
    const undo = reopenNote(RESULT, mistake.id, id(900), " Meant Sam. ");
    const back = note("2026-12-12T00:00:00Z", undo);
    const row = status([back, mistake]);
    expect(row).toMatchObject({ followUp: null, reopened: { at: "2026-12-12T00:00:00Z", by: "Staff", text: "Meant Sam." }, otherContact: { at: "2026-12-11T00:00:00Z" } });
    expect(isFollowedUp(row)).toBe(false);
    expect(status([note("2026-12-13T00:00:00Z", followUpNote(RESULT, "Called Pat.")), back, mistake])).toMatchObject({ followUp: { text: "Called Pat." }, reopened: null, otherContact: null });
    // Reopening a sibling's row changes nothing here.
    expect(status([note("2026-12-12T00:00:00Z", reopenNote(RESULT, mistake.id, id(901), "Sam's."), "sam"), mistake])).toMatchObject({ followUp: { text: "Wrong family." }, reopened: null });
  });

  it("leaves a late note from an old result and an untagged follow-up in contact history", () => {
    for (const text of [followUpNote(id(102), "Called about the previous result."), "Level follow-up: Called Pat."]) {
      const old = note("2026-12-12T00:00:00Z", text);
      expect(status([old])).toMatchObject({ followUp: null, reopened: null, otherContact: { at: old.at, by: "Staff" } });
    }
  });

  it("does not let a later reopen of an older note undo a new follow-up", () => {
    const first = note("2026-12-11T00:00:00.000001Z", followUpNote(RESULT, "First."), "leah", id(203));
    const second = note("2026-12-11T00:00:00.000002Z", followUpNote(RESULT, "Second."), "leah", id(202));
    const stale = note("2026-12-11T00:00:00.000003Z", reopenNote(RESULT, first.id, id(900), "Late reopen."));
    expect(status([first, stale, second])).toMatchObject({ followUp: { id: second.id, text: "Second." }, reopened: null });
  });

  it("never displays the binding IDs as contact-note text", () => {
    expect(contactNoteText(followUpNote(RESULT, "Called Pat."))).toBe("Level follow-up: Called Pat.");
    expect(contactNoteText(reopenNote(RESULT, id(202), id(900), "Wrong note."))).toBe("Level follow-up reopened: Wrong note.");
    expect(contactNoteText("Level follow-up: untagged history.")).toBe("Level follow-up: untagged history.");
  });

  it("says so when the notes could not be read, and keeps the row in front", () => {
    expect(status(null).followUp).toBe("unread");
    expect(isFollowedUp(status(null))).toBe(false);
  });

  it("puts families not followed up first, the oldest result first, with siblings together", () => {
    const test = (childId: string, parentId: string, day: string) => ({ resultId: childId === "d" ? RESULT : id(Number(day)), childId, parentId, completedAt: `2026-12-${day}T00:00:00Z`, placed: { level: "Level 2", topic: "2-1" } });
    const rows = placedLowerRows(input({
      tests: [test("a", "f1", "12"), test("b", "f2", "11"), test("c", "f1", "09"), test("d", "f3", "01")], cards: ["a", "b", "c", "d"].map((child_id) => ({ child_id })),
      notes: new Map([["f1", []], ["f2", []], ["f3", [note("2026-12-02T00:00:00Z", followUpNote(RESULT, "Done."), "d")]]]),
    }));
    expect(rows.map((row) => row.childId)).toEqual(["c", "a", "b", "d"]);
  });
});

describe("the reads", () => {
  const attempt = (n: number, child: number, parent: number, start: string | null, at: string, over: Row = {}): Row =>
    ({ id: id(n), child_id: id(child), parent_id: id(parent), completed_at: at, status: "completed", placed: start ? "placed" : "clear", start: start ? { levelId: `level-${start[0]}`, topicId: start } : null, ...over });
  let tables: Record<string, Row[]>, down: string[], calls: { name: string; body: Row; url: URL }[], errors: ReturnType<typeof vi.spyOn>;

  /** PostgREST over made-up rows: the filters, orders and pages the reads use, and the notes function's own limit of 51. */
  const client = () => createClient<Database>("https://synthetic.invalid", "synthetic", { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: async (request, init) => {
    const url = new URL(String(request)), name = url.pathname.split("/").at(-1)!, body = JSON.parse(String(init?.body ?? "{}")) as Row;
    calls.push({ name, body, url });
    if (down.includes(name)) return Response.json({ message: "pat@example.invalid is down" }, { status: 500 });
    let rows = [...(tables[name] ?? [])];
    if (name === "admin_customer_history") {
      const from = Date.parse(String(body.p_from)), to = Date.parse(String(body.p_to));
      if (to - from > 366 * 86_400_000) return Response.json({ message: "Invalid activity filters" }, { status: 400 });
      rows = rows.filter((row) => row.parent_id === body.p_parent && row.type === body.p_type && Date.parse(String(row.at)) >= from && Date.parse(String(row.at)) < to)
        .sort((a, b) => String(b.at).localeCompare(String(a.at)) || String(b.key).localeCompare(String(a.key)))
        .filter((row) => !body.p_after_at || String(row.at) < String(body.p_after_at) || (row.at === body.p_after_at && String(row.key) < String(body.p_after_key)));
      return Response.json(rows.slice(0, 51));
    }
    for (const [key, value] of url.searchParams) {
      if (["select", "order", "offset", "limit"].includes(key)) continue;
      if (value.startsWith("eq.")) rows = rows.filter((row) => String(row[key]) === value.slice(3));
      else if (value.startsWith("in.(")) rows = rows.filter((row) => value.slice(4, -1).split(",").includes(String(row[key])));
      else if (value === "not.is.null") rows = rows.filter((row) => row[key] != null);
      else throw new Error(`filter ${key}=${value}`);
    }
    for (const order of (url.searchParams.get("order") ?? "").split(",").filter(Boolean).reverse()) {
      const [key, way] = order.split(".");
      rows.sort((a, b) => String(a[key]).localeCompare(String(b[key])) * (way === "desc" ? -1 : 1));
    }
    const offset = Number(url.searchParams.get("offset") ?? 0);
    return Response.json(rows.slice(offset, offset + Number(url.searchParams.get("limit") ?? rows.length)));
  } } });
  const note = (n: number, at: string, text: string, child: number | null = 1): Row => ({ key: `activity:${id(n)}`, at, parent_id: id(11), child_id: child && id(child), workbook_id: null, type: "note",
    actor: "team", actor_id: id(99), actor_name: "Staff", label: "Contact note", href: "/admin", note: text, family_name: "Pat", child_name: "Leah", test: false });
  const load = (hidden: string[] = []) => loadPlacedLower({ db: client(), userId: id(99), email: "admin@example.invalid" }, { hidden }, NOW);

  beforeEach(() => {
    calls = []; down = [];
    errors = vi.spyOn(console, "error").mockImplementation(() => {});
    tables = {
      assessment_v2_attempts: [attempt(101, 1, 11, "2-7", "2026-12-10T00:00:00Z"), attempt(102, 2, 12, "3-4", "2026-12-10T00:00:00Z")],
      admin_children: [{ id: id(1), parent_id: id(11), first_name: "Leah" }, { id: id(2), parent_id: id(12), first_name: "Sam" }],
      admin_parents: [{ id: id(11), name: "Pat", email: "pat@example.invalid", phone: null }, { id: id(12), name: "Alex", email: "alex@example.invalid", phone: null }],
      admin_card_setups: [{ id: id(201), child_id: id(1), card_saved_at: "2026-11-01T00:00:00Z" }, { id: id(202), child_id: id(2), card_saved_at: "2026-11-01T00:00:00Z" }],
      child_plan_states: [{ child_id: id(1), kind: "ended" }], workbooks: [], workbook_runs: [], workbook_v2_allocations: [], admin_customer_history: [],
    };
    fake.service = client();
  });
  afterEach(() => vi.restoreAllMocks());

  it("lists the child whose newest finished test is in Level 2, and never reads the contact details of anyone else", async () => {
    const { rows, unavailable } = await load();
    expect(unavailable).toBe(false);
    expect(rows).toEqual([{ resultId: id(101), childId: id(1), parentId: id(11), child: "Leah", parent: { name: "Pat", email: "pat@example.invalid", phone: null }, completedAt: "2026-12-10T00:00:00Z",
      placed: { level: "Level 2", topic: "2-7" }, has: ["Ended plan", "Saved card"], waitlist: { kind: "not-joined" }, followUp: null, reopened: null, otherContact: null }]);
    expect(calls.filter((call) => call.name === "admin_parents").every((call) => !call.url.search.includes(id(12)))).toBe(true);
  });

  it("shows the recorded join date and only looks up children in the list", async () => {
    const at = "2026-12-11T20:00:00Z";
    tables.admin_waitlist_joins = [
      { id: id(801), child_id: id(1), parent_id: id(11), created_at: at },
      { id: id(802), child_id: id(2), parent_id: id(11), created_at: at },
    ];
    expect((await load()).rows).toMatchObject([{ childId: id(1), waitlist: { kind: "joined", at } }]);
    expect(calls.filter(({ name }) => name === "admin_waitlist_joins").map(({ url }) => url.searchParams.get("child_id")))
      .toEqual([`in.(${id(1)})`]);
  });

  it("keeps the staff row when the waitlist read fails and marks the join status unread", async () => {
    down = ["admin_waitlist_joins"];
    expect(await load()).toMatchObject({ unavailable: false, rows: [{ childId: id(1), waitlist: { kind: "unread" } }] });
  });

  it("goes by the newest finished test in both directions, and skips an open one", async () => {
    tables.assessment_v2_attempts = [attempt(101, 1, 11, "2-7", "2026-12-10T00:00:00Z"), attempt(103, 1, 11, "3-1", "2026-12-12T00:00:00Z"),
      attempt(102, 2, 12, "3-4", "2026-12-10T00:00:00Z"), attempt(104, 2, 12, "2-1", "2026-12-12T00:00:00Z"), attempt(105, 2, 12, "3-9", "2026-12-13T00:00:00Z", { status: "in_progress" })];
    expect((await load()).rows.map((row) => row.childId)).toEqual([id(2)]);
  });

  it("keeps a child whose newest result cannot be read", async () => {
    tables.assessment_v2_attempts = [attempt(101, 1, 11, null, "2026-12-10T00:00:00Z", { placed: "odd" })];
    expect((await load()).rows).toMatchObject([{ childId: id(1), placed: null }]);
  });

  it("leaves out a hidden test family, and a child with nothing but a test", async () => {
    expect((await load([id(11)])).rows).toEqual([]);
    tables.admin_card_setups = []; tables.child_plan_states = [];
    expect((await load()).rows).toEqual([]);
  });

  it("lists a child whose only holding is a book the newer maker reserved but hasn't published", async () => {
    tables.admin_card_setups = []; tables.child_plan_states = [];
    tables.workbook_v2_allocations = [{ id: id(501), child_id: id(1), workbook_id: id(601), workbook_number: 1 }];
    expect((await load()).rows).toMatchObject([{ childId: id(1), has: ["Book 1 reserved, not published"] }]);
  });

  it("lists a child whose only holding is a published book waiting for staff approval", async () => {
    tables.admin_card_setups = []; tables.child_plan_states = [];
    tables.workbook_v2_allocations = [{ id: id(501), child_id: id(1), workbook_id: id(601), workbook_number: 1 }];
    tables.workbooks = [{ id: id(601), child_id: id(1), number: 1, status: "draft" }];
    expect((await load()).rows).toMatchObject([{ childId: id(1), has: ["Book 1 draft"] }]);
  });

  it("finds a follow-up past the first page of notes, and one from more than a year ago", async () => {
    tables.admin_customer_history = [note(300, "2026-12-11T00:00:00Z", followUpNote(RESULT, "Called.")), ...Array.from({ length: 60 }, (_, n) => note(400 + n, "2026-12-12T00:00:00Z", "Another note."))];
    expect((await load()).rows[0].followUp).toEqual({ id: id(300), at: "2026-12-11T00:00:00Z", by: "Staff", text: "Called." });
    tables.assessment_v2_attempts = [attempt(101, 1, 11, "2-7", "2025-10-01T00:00:00Z")];
    tables.admin_customer_history = [note(300, "2025-10-02T00:00:00Z", followUpNote(RESULT, "Called."))];
    expect((await load()).rows[0].followUp).toMatchObject({ text: "Called." });
  });

  it("marks the row, not the list, when only the notes cannot be read", async () => {
    down = ["admin_customer_history"];
    expect(await load()).toMatchObject({ unavailable: false, rows: [{ followUp: "unread" }] });
  });

  it.each(["assessment_v2_attempts", "child_plan_states", "admin_card_setups", "workbooks", "workbook_runs", "workbook_v2_allocations", "admin_children", "admin_parents"])(
    "says the list is unavailable when %s cannot be read, and logs nothing about a family", async (table) => {
      down = [table];
      expect(await load()).toEqual({ rows: [], unavailable: true });
      expect(errors.mock.calls.flat().join(" ")).toBe("[admin] placed below Level 3: the list could not be read");
    });
});
