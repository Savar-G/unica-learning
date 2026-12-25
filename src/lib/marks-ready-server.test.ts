import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/lib/database";
import { admitted, NOT_ADMITTED } from "@/lib/email-admit";
import type { MailTransport } from "@/lib/email-delivery";
import { memoryTransport } from "@/lib/email-delivery-memory";
import { deliverMarksReady, marksSeen, openMarksReadyNotice, sendMarksReady, MARKS_READY_EXPIRE_MS, MARKS_READY_GRACE_MS, MARKS_READY_STUCK_MS } from "@/lib/marks-ready-server";

vi.mock("server-only", () => ({}));

type Row = Record<string, unknown>;
const PARENT = "invented-parent", CHILD = "invented-child", HOUR = 3_600_000;
const START = Date.parse("2026-01-01T00:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

function matches(row: Row, column: string, filter: string): boolean {
  const [name, key] = column.split("->>");
  const value = key ? (row[name] as Row)[key] : row[name];
  if (filter.startsWith("not.")) return !matches(row, column, filter.slice(4));
  if (filter === "is.null") return value === null || value === undefined;
  if (filter.startsWith("in.(")) return filter.slice(4, -1).split(",").map((v) => v.replaceAll('"', "")).includes(String(value));
  const [op, wanted] = [filter.slice(0, filter.indexOf(".")), filter.slice(filter.indexOf(".") + 1).replaceAll('"', "")];
  if (op === "eq") return String(value) === wanted;
  if (value === null || value === undefined) return false;
  if (op === "gte") return Date.parse(String(value)) >= Date.parse(wanted);
  if (op === "lte") return Date.parse(String(value)) <= Date.parse(wanted);
  throw new Error(`Unstubbed filter ${filter}`);
}

function fixture(o: { test?: boolean; failMarks?: boolean } = {}) {
  let now = START, clash = 0;
  const tables: Record<string, Row[]> = {
    parents: [{ id: PARENT, email: "parent@example.invalid", name: "Jordan Lee", deletion_requested_at: null }],
    children: [{ id: CHILD, parent_id: PARENT, first_name: "Avery" }],
    test_accounts: o.test ? [{ parent_id: PARENT }] : [],
    child_deletions: [], scan_photos: [], scan_marking_jobs: [], scan_marking_items: [], marks_ready_notices: [],
  };
  const db = createClient<Database>("https://fixture.invalid", "synthetic-key", { auth: { persistSession: false }, global: { fetch: async (input, init) => {
    const url = new URL(String(input)), table = url.pathname.split("/").at(-1)!, rows = tables[table];
    if (!rows) throw new Error(`Unstubbed table ${table}`);
    if (o.failMarks && table === "scan_marking_items") return Response.json({ code: "fixture_down" }, { status: 500 });
    if (init?.method === "POST") {
      const row = JSON.parse(String(init.body)) as Row;
      if (rows.some((r) => r.child_id === row.child_id && r.email_state === "pending")) { clash++; return Response.json({ code: "23505" }, { status: 409 }); }
      rows.push({ id: `notice-${rows.length + 1}`, ready_at: null, email_state: "pending", email_due_at: iso(now), email_first_attempt_at: null, ...row });
      return new Response(null, { status: 201 });
    }
    const found = rows.filter((row) => [...url.searchParams].every(([column, filter]) => {
      if (["select", "order", "limit"].includes(column)) return true;
      if (column !== "or") return matches(row, column, filter);
      const due = /email_due_at\.lte\."?([^")]+)/.exec(filter)![1];
      return row.email_state === "pending" || (row.email_state === "sending" && matches(row, "email_due_at", `lte.${due}`));
    }));
    if (init?.method === "PATCH") for (const row of found) Object.assign(row, JSON.parse(String(init.body)));
    return Response.json(structuredClone(found.slice(0, Number(url.searchParams.get("limit") ?? found.length))));
  } } });
  const mail = memoryTransport();
  const transport: MailTransport = { async send(message, options) {
    if (!(await admitted(options))) return NOT_ADMITTED;
    const before = message.idempotencyKey && mail.delivered.find((sent) => sent.idempotencyKey === message.idempotencyKey);
    return before ? { status: "sent", emailId: before.emailId } : mail.transport.send(message);
  } };
  const send = async (...ids: string[]) => {
    for (const id of ids) tables.scan_photos.push({ id, parent_id: PARENT, child_id: CHILD, page_id: `page-${id}`, state: "saved", sent_at: iso(now) });
    await openMarksReadyNotice(db, PARENT, CHILD, ids);
  };
  const finish = (id: string, results: (string | null)[] = ["right", "wrong"]) => {
    tables.scan_marking_jobs.push({ photo_id: id, parent_id: PARENT, state: "finished" });
    for (const result of results) tables.scan_marking_items.push({ parent_id: PARENT, child_id: CHILD, page_id: `page-${id}`, observation: { result } });
  };
  return { db, mail, transport, tables, send, finish, clashes: () => clash, now: () => now, advance: (ms: number) => { now += ms; },
    notices: () => tables.marks_ready_notices.map((n) => n.email_state),
    run: (parent?: string) => sendMarksReady(db, { transport, now: () => now, parent }),
    seen: () => marksSeen(db, PARENT, { child: CHILD }, now) };
}

describe("marks ready email", () => {
  beforeEach(() => vi.stubEnv("MARKS_READY_EMAIL", "on"));
  afterEach(() => vi.unstubAllEnvs());

  it("sends one email a minute after every page is marked, even when marking and the sweep overlap", async () => {
    const f = fixture();
    await f.send("a", "b");
    f.finish("a");
    await f.run();
    expect(f.tables.marks_ready_notices[0].ready_at).toBeNull();
    f.finish("b");
    expect(await f.run()).toEqual({ sent: 0, counting: 1 });
    expect(await f.run()).toEqual({ sent: 0, counting: 1 });
    f.advance(MARKS_READY_GRACE_MS);
    await Promise.all([f.run(), f.run()]);
    await f.run();
    expect(f.mail.delivered).toHaveLength(1);
    expect(f.mail.delivered[0]).toMatchObject({ to: "parent@example.invalid", subject: "Avery's pages are marked", sender: { to: "parent", from: "results-founders" }, idempotencyKey: "marks-ready/notice-1" });
    expect(f.mail.delivered[0].text).toContain("Hi Jordan,\n\nThe 2 pages you sent for Avery are marked.");
    expect(f.mail.delivered[0].text).toContain(`/account/scan?c=${CHILD}`);
    expect(f.notices()).toEqual(["sent"]);
  });

  it("sends nothing when the parent looks at the marks before the minute is up", async () => {
    const f = fixture();
    await f.send("a");
    f.finish("a");
    await f.run();
    f.advance(MARKS_READY_GRACE_MS / 2);
    await f.seen();
    f.advance(MARKS_READY_GRACE_MS);
    await f.run();
    expect(f.mail.delivered).toEqual([]);
    expect(f.notices()).toEqual(["skipped"]);
  });

  it("still sends when the parent looked before the marks were ready, then left", async () => {
    const f = fixture();
    await f.send("a", "b");
    f.finish("a");
    await f.seen();
    expect(f.notices()).toEqual(["pending"]);
    f.finish("b");
    await f.run();
    f.advance(MARKS_READY_GRACE_MS);
    await f.run();
    expect(f.mail.delivered).toHaveLength(1);
  });

  it("joins pages sent while an email waits, and starts a new email after it went", async () => {
    const f = fixture();
    await f.send("a");
    f.finish("a");
    await f.run();
    f.advance(1000);
    await f.send("b");
    expect(f.clashes()).toBe(1);
    f.advance(MARKS_READY_GRACE_MS);
    await f.run();
    expect(f.mail.delivered).toEqual([]);
    f.finish("b");
    await f.run();
    f.advance(MARKS_READY_GRACE_MS);
    await f.run();
    expect(f.mail.delivered.map((m) => m.subject)).toEqual(["Avery's pages are marked"]);
    await f.send("c");
    f.finish("c");
    await f.run();
    f.advance(MARKS_READY_GRACE_MS);
    await f.run();
    expect(f.mail.delivered.map((m) => m.subject)).toEqual(["Avery's pages are marked", "Avery's page is marked"]);
  });

  it("does not let one stuck page hold the email, and says how many are marked", async () => {
    const f = fixture();
    await f.send("a", "b", "c");
    f.finish("a");
    f.finish("b");
    await f.run();
    f.advance(MARKS_READY_STUCK_MS);
    await f.run();
    f.advance(MARKS_READY_GRACE_MS);
    await f.run();
    expect(f.mail.delivered[0].subject).toBe("2 of Avery's 3 pages are marked");
    expect(f.mail.delivered[0].text).toContain("what is happening with the other page.");
  });

  it("counts a page that ended with no marks as not marked", async () => {
    const f = fixture();
    await f.send("a", "b");
    f.finish("a");
    f.finish("b", [null, null]);
    await f.run();
    f.advance(MARKS_READY_GRACE_MS);
    await f.run();
    expect(f.mail.delivered[0].subject).toBe("1 of Avery's 2 pages is marked");
  });

  it("closes with no email when no page got a mark, when the photos are gone, or after a day", async () => {
    const none = fixture();
    await none.send("a");
    none.finish("a", [null]);
    await none.run();
    const gone = fixture();
    await gone.send("a");
    gone.tables.scan_photos[0].state = "deleted";
    await gone.run();
    const old = fixture();
    await old.send("a");
    old.advance(MARKS_READY_EXPIRE_MS - 1);
    await old.run();
    expect(old.notices()).toEqual(["pending"]);
    old.advance(1);
    await old.run();
    for (const f of [none, gone, old]) {
      expect(f.mail.delivered).toEqual([]);
      expect(f.notices()).toEqual(["skipped"]);
    }
  });

  it("never emails a marked test account", async () => {
    const f = fixture({ test: true });
    await f.send("a");
    f.finish("a");
    await f.run();
    f.advance(MARKS_READY_GRACE_MS);
    await f.run();
    expect(f.mail.delivered).toEqual([]);
    expect(f.notices()).toEqual(["skipped"]);
  });

  it("recovers a lost provider answer without a second email", async () => {
    const f = fixture();
    await f.send("a");
    f.finish("a");
    await f.run();
    f.advance(MARKS_READY_GRACE_MS);
    f.mail.answerNext("lose_answer");
    await f.run();
    expect(f.notices()).toEqual(["sending"]);
    f.advance(HOUR);
    await f.run();
    expect(f.mail.delivered).toHaveLength(1);
    expect(f.notices()).toEqual(["sent"]);
  });

  it("waits out the minute in the same run, only when there is time for it", async () => {
    const f = fixture(), sleeps: number[] = [];
    await f.send("a");
    f.finish("a");
    const sleep = async (ms: number) => { sleeps.push(ms); f.advance(ms); };
    await deliverMarksReady(() => MARKS_READY_GRACE_MS, { db: f.db, transport: f.transport, now: f.now, sleep, parent: PARENT });
    expect([sleeps, f.mail.delivered.length]).toEqual([[], 0]);
    await deliverMarksReady(() => 3 * MARKS_READY_GRACE_MS, { db: f.db, transport: f.transport, now: f.now, sleep, parent: PARENT });
    expect([sleeps, f.mail.delivered.length]).toEqual([[MARKS_READY_GRACE_MS], 1]);
  });

  it("keeps the email waiting when the marks cannot be read", async () => {
    const f = fixture({ failMarks: true });
    await f.send("a");
    f.finish("a");
    expect(await f.run()).toEqual({ sent: 0, counting: 0 });
    expect(f.notices()).toEqual(["pending"]);
  });

  it("reads and writes nothing while the switch is off", async () => {
    vi.stubEnv("MARKS_READY_EMAIL", "");
    const f = fixture();
    await f.send("a");
    f.finish("a");
    await f.seen();
    expect(await f.run()).toEqual({ sent: 0, counting: 0 });
    expect(f.notices()).toEqual([]);
  });
});
