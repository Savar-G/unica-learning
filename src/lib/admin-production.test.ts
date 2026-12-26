import { describe, expect, it, vi } from "vitest";
import {
  DONE_SHORT, buildBooks, checkLines, groupBooks, makingView, needsYouCount, plainTryReason, shortWhen, stageCounts,
  type ProductionInput, type ProductionRun,
} from "@/lib/admin-production";
import type { WorkbookSummary } from "@/lib/workbook-content";
import type { WorkbookRun } from "@/lib/workbook-run-record";

const now = new Date("2026-11-10T20:00:00.000Z");
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();
const days = (n: number) => ago(n * 24 * 60);

let serial = 0;
const id = () => `00000000-0000-4000-8000-${String(++serial).padStart(12, "0")}`;

function run(o: Partial<WorkbookRun> & { childId: string; parentId: string }): ProductionRun {
  return {
    run: {
      id: id(), createdAt: ago(600), number: 1, status: "done", step: null, attempts: 1, maxAttempts: 2, donePages: null, totalPages: null,
      heartbeatAt: ago(500), startedAt: ago(590), finishedAt: ago(500), error: null, errors: [], draftId: null, draftKey: "k", resumes: 0,
      startedBy: { id: null, email: "admin@example.com" }, runner: "mac", stoppedBy: null, ...o,
    },
  };
}

function book(o: Partial<WorkbookSummary> & { childId: string; parentId: string }): WorkbookSummary {
  return { id: id(), number: 1, levels: [4], status: "approved", pdfPath: null, profileBuild: null, createdAt: days(3), approvedAt: days(3), printedAt: null, shippedAt: null, ...o };
}

const family = () => ({ parentId: id(), childId: id() });
const input = (o: Partial<ProductionInput>): ProductionInput => ({
  runs: [], workbooks: [], deliveries: [], cards: [], plans: [], tests: { show: false, isTest: () => false }, ...o,
});
const only = (o: Partial<ProductionInput>) => {
  const books = buildBooks(input(o), now);
  expect(books).toHaveLength(1);
  return books[0];
};

describe("the stage of each child's current book", () => {
  it("is No workbook yet for a saved card with no book, run or draft", () => {
    const f = family();
    const b = only({ cards: [{ ...f, savedAt: days(1) }], children: [{ id: f.childId, parentId: f.parentId, firstName: "Ethan" }], parents: [{ id: f.parentId, name: "Mei Lin" }] });
    expect(b).toMatchObject({ stage: "none", number: 1, child: "Ethan", family: "Mei Lin", cardSavedAt: days(1), at: days(1), tries: [] });
  });

  it("counts a started plan, and not a plan that never started or ended", () => {
    const a = family(), b = family(), c = family();
    const books = buildBooks(input({ plans: [{ ...a, kind: "free_month" }, { ...b, kind: "not_started" }, { ...c, kind: "ended" }] }), now);
    expect(books.map((x) => [x.childId, x.stage, x.planStarted])).toEqual([[a.childId, "none", true]]);
  });

  it("keeps child order and breaks ties by input order within each sibling's runs and books", () => {
    const a = family(), sibling = { ...a, childId: id() }, stored = family(), card = family(), plan = family();
    const first = run({ ...a, status: "queued", startedAt: null });
    const failed = run({ ...a, status: "failed" }), stopped = run({ ...a, status: "stale" });
    const draft = book({ ...sibling, status: "draft" });
    const from = run({ ...sibling, draftId: draft.id });
    const books = buildBooks(input({
      runs: [first, from, failed, run({ ...a, status: "running" }), run({ ...sibling, draftId: draft.id }), stopped],
      workbooks: [book(stored), draft, book(sibling)],
      cards: [{ ...card, savedAt: days(1) }, { ...a, savedAt: days(2) }, { ...card, savedAt: days(4) }],
      plans: [{ ...plan, kind: "paused" }, { ...a, kind: "ended" }, { ...plan, kind: "paying" }],
    }), now);
    expect(books.map((b) => b.childId)).toEqual([a, sibling, stored, card, plan].map((f) => f.childId));
    expect(books[0]).toMatchObject({ stage: "making", run: first, at: first.run.createdAt, cardSavedAt: days(2), planStarted: false });
    expect(books[0].tries.map((t) => t.runId)).toEqual([failed.run.id, stopped.run.id]);
    expect(books[1]).toMatchObject({ stage: "review", workbook: draft, draftRunId: from.run.id, tries: [], cardSavedAt: null });
    expect(books[3]).toMatchObject({ stage: "none", at: days(4), child: "Unknown child", family: null });
    expect(books[4]).toMatchObject({ stage: "none", planStarted: true, at: null });
  });

  it("keeps a child whose only runs failed at No workbook yet, with the failed runs as plain earlier tries", () => {
    const f = family();
    const b = only({ runs: [
      run({ ...f, status: "failed", createdAt: ago(300), error: "The run cannot go on: the planned book (its pages, layouts or rooms) changed since it started (12fb23683921140e6f6cee107bbf then, 09da41e850d0b112c1c4e7f2e0c1 now). Start a new run." }),
      run({ ...f, status: "failed", createdAt: ago(200), error: "workbook run draft save: canceling statement due to statement timeout" }),
    ] });
    expect(b.stage).toBe("none");
    expect(b.tries.map((t) => t.text)).toEqual(["The database took too long to save the draft.", "The book plan changed after this run started. Start a new run."]);
    expect(JSON.stringify(b)).not.toMatch(/12fb2368|09da41e8/);
  });

  it("is Being made while a run is queued or running, with other runs for the book as earlier tries", () => {
    const f = family();
    const making = run({ ...f, status: "running", step: "write", donePages: 10, totalPages: 40, heartbeatAt: ago(1), startedAt: ago(30), finishedAt: null });
    const failed = run({ ...f, status: "failed", createdAt: ago(100), error: "Timed out after 30000 ms while waiting for the WS endpoint URL to appear in stdout!" });
    const b = only({ runs: [failed, making], cards: [{ ...f, savedAt: days(2) }] });
    expect(b).toMatchObject({ stage: "making", number: 1, at: ago(30) });
    expect(b.run?.run.id).toBe(making.run.id);
    expect(b.tries).toEqual([{ runId: failed.run.id, number: 1, at: ago(100), text: "The program that prints the pages did not start." }]);
  });

  it("is Being made for book 2 over a delivered book 1", () => {
    const f = family();
    const one = book({ ...f, status: "shipped", shippedAt: days(10) });
    const b = only({ workbooks: [one], deliveries: [{ workbookId: one.id, deliveredAt: days(5) }], runs: [run({ ...f, number: 2, status: "queued", finishedAt: null })] });
    expect(b).toMatchObject({ stage: "making", number: 2 });
  });

  it("is Ready to review for a finished draft not yet stored, and picks the newest of two drafts for the same book", () => {
    const f = family();
    const older = run({ ...f, createdAt: ago(900), finishedAt: ago(800), draftId: id() });
    const newer = run({ ...f, createdAt: ago(400), finishedAt: ago(300), draftId: id() });
    const b = only({ runs: [older, newer] });
    expect(b).toMatchObject({ stage: "review", number: 1, at: ago(300) });
    expect(b.run?.run.id).toBe(newer.run.id);
    expect(b.tries).toEqual([{ runId: older.run.id, number: 1, at: ago(900), text: "An earlier draft. A newer draft replaced it." }]);
  });

  it("does not review an old draft of a book that is already stored: it is an earlier try of that book", () => {
    const f = family();
    const stored = book({ ...f, status: "approved", approvedAt: days(1) });
    const approvedFrom = run({ ...f, draftId: stored.id, createdAt: days(2) });
    const replaced = run({ ...f, draftId: id(), createdAt: days(3) });
    const b = only({ workbooks: [stored], runs: [approvedFrom, replaced] });
    expect(b).toMatchObject({ stage: "approved", number: 1, at: days(1) });
    expect(b.tries.map((t) => t.runId)).toEqual([replaced.run.id]);
  });

  it.each([
    ["approved", null, "approved"],
    ["printed", null, "printed"],
    ["shipped", null, "shipped"],
    ["shipped", "receipt", "delivered"],
    ["draft", null, "review"],
  ] as const)("reads a stored %s book (%s) as %s", (status, receipt, stage) => {
    const f = family();
    const w = book({ ...f, status, printedAt: days(2), shippedAt: days(1) });
    const from = run({ ...f, draftId: w.id });
    const b = only({ workbooks: [w], runs: [from], deliveries: receipt ? [{ workbookId: w.id, deliveredAt: ago(60) }] : [] });
    expect(b.stage).toBe(stage);
    expect(b.workbook?.id).toBe(w.id);
    if (stage === "review") expect(b.draftRunId).toBe(from.run.id);
    if (stage === "delivered") expect(b.at).toBe(ago(60));
  });

  it("reads the highest stored book as the current one", () => {
    const f = family();
    const b = only({ workbooks: [book({ ...f, number: 1, status: "shipped" }), book({ ...f, number: 2, status: "printed" })] });
    expect(b).toMatchObject({ stage: "printed", number: 2 });
  });

  it("reads the earliest outstanding v2 volume as the current one", () => {
    const f = family();
    const v2 = (number: number, status: WorkbookSummary["status"]) => book({ ...f, number, status, generator: "v2" });
    expect(only({ workbooks: [v2(1, "draft"), v2(2, "draft")] })).toMatchObject({ stage: "review", number: 1 });
    expect(only({ workbooks: [v2(1, "approved"), v2(2, "approved")] })).toMatchObject({ stage: "approved", number: 1 });
    expect(only({ workbooks: [v2(1, "printed"), v2(2, "approved")] })).toMatchObject({ stage: "approved", number: 2 });
    expect(only({ workbooks: [v2(1, "shipped"), v2(2, "shipped"), v2(3, "draft")] })).toMatchObject({ stage: "review", number: 3 });
    expect(only({ workbooks: [v2(1, "shipped"), v2(2, "shipped")] })).toMatchObject({ stage: "shipped", number: 2 });
    expect(only({ workbooks: [book({ ...f, number: 1, status: "approved" }), book({ ...f, number: 2, status: "shipped" })] })).toMatchObject({ stage: "shipped", number: 2 });
  });

  it("says who stopped a run and that a quiet run stopped", () => {
    const f = family();
    const b = only({ runs: [
      run({ ...f, status: "stale", createdAt: ago(50), stoppedBy: "cedric@example.com" }),
      run({ ...f, status: "stale", createdAt: ago(40) }),
      run({ ...f, status: "failed", createdAt: ago(30), error: "Stopped by hand: the demo video needed only the first pages" }),
    ] });
    expect(b.tries.map((t) => t.text)).toEqual([
      "Stopped by hand: the demo video needed only the first pages.",
      "It stopped: no signal from the job for 6 minutes.",
      "Stopped by cedric@example.com.",
    ]);
  });
});

describe("test families", () => {
  const real = family(), test = family();
  const data = { cards: [{ ...real, savedAt: days(1) }, { ...test, savedAt: days(1) }] };

  it("excludes hidden rows before choosing a child's parent, current book, card and plan", () => {
    const hidden = { ...real, parentId: test.parentId };
    const visible = book(real);
    const b = only({
      tests: { show: false, isTest: (p) => p === test.parentId },
      runs: [run({ ...hidden, status: "running" })],
      workbooks: [visible, book({ ...hidden, number: 2 })],
      cards: [{ ...hidden, savedAt: days(5) }, { ...real, savedAt: days(2) }],
      plans: [{ ...hidden, kind: "paying" }],
    });
    expect(b).toMatchObject({ ...real, workbook: visible, cardSavedAt: days(2), planStarted: false, test: false });
  });

  it("are left out while the switch is off", () => {
    const books = buildBooks(input({ ...data, tests: { show: false, isTest: (p) => p === test.parentId } }), now);
    expect(books.map((b) => b.childId)).toEqual([real.childId]);
  });

  it("show tagged while it is on, and stay out of every number", () => {
    const books = buildBooks(input({ ...data, tests: { show: true, isTest: (p) => p === test.parentId } }), now);
    expect(books.map((b) => [b.childId, b.test])).toEqual([[real.childId, false], [test.childId, true]]);
    expect(stageCounts(books).find((s) => s.stage === "none")).toMatchObject({ count: 1, needsYou: true });
    expect(needsYouCount(books)).toBe(1);
    const you = groupBooks(books, now)[0];
    expect(you.count).toBe(1);
    expect(you.books.map((b) => b.test)).toEqual([false, true]);
  });
});

describe("the groups", () => {
  it("put drafts to review before children with no workbook, the longest waiting first", () => {
    const a = family(), b = family(), c = family();
    const books = buildBooks(input({
      cards: [{ ...a, savedAt: days(1) }, { ...b, savedAt: days(3) }],
      runs: [run({ ...c, draftId: id(), finishedAt: ago(10) })],
    }), now);
    expect(groupBooks(books, now)[0].books.map((x) => x.childId)).toEqual([c.childId, b.childId, a.childId]);
  });

  it("show only one stage with ?stage=", () => {
    const a = family(), b = family();
    const books = buildBooks(input({ cards: [{ ...a, savedAt: days(1) }], runs: [run({ ...b, draftId: id() })] }), now);
    const groups = groupBooks(books, now, { stage: "none" });
    expect(groups.flatMap((g) => g.books.map((x) => x.stage))).toEqual(["none"]);
    expect(groups[0].count).toBe(2);
  });

  it("cut Done to the last 30 days when it is long, newest first, and say how many are older", () => {
    const workbooks: WorkbookSummary[] = [];
    const deliveries: { workbookId: string; deliveredAt: string }[] = [];
    for (let i = 0; i < DONE_SHORT + 2; i++) {
      const w = book({ ...family(), status: "shipped" });
      workbooks.push(w);
      deliveries.push({ workbookId: w.id, deliveredAt: days(i < 3 ? 40 + i : i) });
    }
    const books = buildBooks(input({ workbooks, deliveries }), now);
    const done = groupBooks(books, now).at(-1)!;
    expect(done.older).toBe(3);
    expect(done.books).toHaveLength(DONE_SHORT - 1);
    expect(done.books.map((b) => b.at)).toEqual([...done.books.map((b) => b.at)].sort().reverse());
    expect(groupBooks(books, now, { showOlder: true }).at(-1)!.books).toHaveLength(DONE_SHORT + 2);
  });

  it("keep a short Done list whole", () => {
    const w = book({ ...family(), status: "shipped" });
    const books = buildBooks(input({ workbooks: [w], deliveries: [{ workbookId: w.id, deliveredAt: days(90) }] }), now);
    expect(groupBooks(books, now).at(-1)).toMatchObject({ older: 0, count: 1 });
  });
});

describe("plain words", () => {
  it.each([
    ["The run cannot go on: the curriculum changed since it started (abc then, def now). Start a new run.", "The curriculum changed after this run started. Start a new run."],
    ["The run cannot go on: the site's code changed since it started (aaaaaaaaaaaaaaaa then, none now). Start a new run.", "The site changed after this run started. Start a new run."],
    ["The run's stored plan is of another shape. Start a new run.", "The workbook rules changed after this run started. Start a new run."],
    ["Protocol error: Target closed", "The program that prints the pages stopped."],
    ["", "It stopped before it finished."],
    ["Something odd 0123456789abcdef0123 happened:", "Something odd happened."],
  ])("says %j as %j", (error, text) => expect(plainTryReason(error)).toBe(text));

  it("lists a draft's checks, with the math check last", () => {
    expect(checkLines({ pages: 40, questions: 582, failed: 0, notChecked: 0, failedPages: 2 }, 0)).toEqual([
      { tone: "warn", text: "2 pages do not fit" },
      { tone: "ok", text: "Math check passed for all 582 questions" },
    ]);
    expect(checkLines({ pages: 40, questions: 100, failed: 1, notChecked: 62, failedPages: 0 }, 1).map((l) => l.text)).toEqual([
      "1 question needs fixing", "1 page is missing from the PDF", "62 to check by hand", "Math check passed for 37 of 100 questions",
    ]);
    expect(checkLines(null, null)).toEqual([]);
    expect(checkLines(null, null, true)[0].tone).toBe("warn");
  });

  it("shows dates in Pacific time, as today, yesterday or a date", () => {
    const winter = new Date("2026-02-10T20:00:00Z");
    expect(shortWhen("2026-02-10T19:02:00Z", winter)).toBe("Today, 11:02 am");
    expect(shortWhen("2026-02-10T00:10:00Z", winter)).toBe("Yesterday, 4:10 pm");
    expect(shortWhen("2026-02-05T23:00:00Z", winter)).toBe("Feb 5, 3:00 pm");
    expect(shortWhen("2025-12-30T20:00:00Z", winter)).toBe("Dec 30, 2025");
  });

  it("reclassifies the same timestamp at Vancouver midnight and across years", () => {
    const lastMinute = "2025-01-01T07:59:59.999Z";
    const midnight = new Date("2025-01-01T08:00:00Z");
    expect(shortWhen(lastMinute, new Date(lastMinute))).toBe("Today, 11:59 pm");
    expect(shortWhen(lastMinute, midnight)).toBe("Yesterday, 11:59 pm");
    expect(shortWhen(midnight.toISOString(), midnight)).toBe("Today, 12:00 am");
    expect(shortWhen(lastMinute, new Date("2025-01-02T08:00:00Z"))).toBe("Dec 31, 2024");
  });

  it("uses the day 24 hours ago for yesterday across the spring clock change", () => {
    const afterSpringForward = new Date("2025-03-10T07:30:00Z");
    expect(shortWhen("2025-03-09T07:45:00Z", afterSpringForward)).toBe("Yesterday, 11:45 pm");
    expect(shortWhen("2025-03-09T19:00:00Z", afterSpringForward)).toBe("Mar 9, 12:00 pm");
  });

  it("creates formatters only for valid timestamps and reuses them across books", async () => {
    vi.resetModules();
    const Native = Intl.DateTimeFormat;
    const construct = vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function (locale, options) {
      return new Native(locale, options);
    });
    try {
      const { shortWhen } = await import("@/lib/admin-production");
      for (const at of [null, undefined, "", "invalid"]) expect(shortWhen(at, now)).toBe("");
      expect(construct).not.toHaveBeenCalled();
      for (const at of [days(0), days(1), days(7), days(365)]) shortWhen(at, now);
      expect(construct).toHaveBeenCalledTimes(4);
      construct.mockClear();
      for (const at of [ago(5), ago(1500), days(8), days(366)]) shortWhen(at, now);
      expect(construct).not.toHaveBeenCalled();
    } finally {
      construct.mockRestore();
    }
  });
});

describe("a book being made", () => {
  const base = run({ parentId: id(), childId: id(), status: "running", step: "write", donePages: 26, totalPages: 40, heartbeatAt: ago(0.2), startedAt: ago(20), finishedAt: null }).run;

  it("shows how far it is, and a time left only from the run's own pace", () => {
    const v = makingView(base, { pageTimes: [], lastWorkAt: ago(0.5) }, now);
    expect(v).toMatchObject({ waiting: false, percent: 65, timeLeft: null, warn: null });
    expect(v.line).toBe("Writing and checking pages · page 26 of 40");
    const pages = Array.from({ length: 10 }, (_, i) => ago(10 - i));
    expect(makingView(base, { pageTimes: pages, lastWorkAt: pages.at(-1)! }, now).timeLeft).toMatch(/^About \d+ minutes? left\.$/);
  });

  it("warns when it has gone quiet, and waits when it is queued", () => {
    expect(makingView({ ...base, heartbeatAt: ago(10) }, undefined, now).warn).toBe("No progress for 6 minutes. Open the run to take it up again.");
    expect(makingView({ ...base, status: "queued", step: null, donePages: null, totalPages: null }, undefined, now)).toMatchObject({ waiting: true, percent: null });
  });
});

describe("a voided book (UNI-407)", () => {
  it("is left off Production: the child's v2 book 1 is its current book, and a child with only a voided book has none", () => {
    const f = family();
    const b = only({ workbooks: [book({ ...f, number: 1, status: "voided" }), book({ ...f, number: 1, status: "draft", generator: "v2", createdAt: days(1) })] });
    expect(b).toMatchObject({ stage: "review", number: 1 });
    expect(b.workbook?.generator).toBe("v2");
    const g = family();
    expect(buildBooks(input({ workbooks: [book({ ...g, status: "voided" })] }), now)).toEqual([]);
  });

  it("does not bring back the done run of a voided book as a draft to review", () => {
    const f = family();
    const voided = book({ ...f, number: 1, status: "voided" });
    const made = run({ ...f, number: 1, status: "done", draftId: voided.id });
    const b = only({ workbooks: [voided], runs: [made], cards: [{ ...f, savedAt: days(5) }] });
    expect(b).toMatchObject({ stage: "none", number: 1 });
    expect(b.run).toBeUndefined();
    expect(b.tries).toEqual([{ runId: made.run.id, number: 1, at: made.run.createdAt, text: "This draft was voided." }]);

    const v2 = book({ ...f, number: 1, status: "draft", generator: "v2", createdAt: days(1) });
    const next = only({ workbooks: [voided, v2], runs: [made] });
    expect(next).toMatchObject({ stage: "review", number: 1 });
    expect(next.run).toBeUndefined();
    expect(next.workbook?.id).toBe(v2.id);
  });
});

describe("a voided book's earlier runs (UNI-407 follow-up)", () => {
  const voidedBook = (f: { parentId: string; childId: string }, number: number, voidedAt = days(1)) =>
    book({ ...f, number, status: "voided", voidedAt, createdAt: days(10 - number) });

  it("applies a void without a timestamp only to that child's runs and keeps runs tied with a dated void", () => {
    const a = family(), sibling = { ...a, childId: id() };
    const old = run({ ...a, createdAt: days(3) });
    const tied = run({ ...sibling, createdAt: days(2) });
    const [voided, review] = buildBooks(input({
      workbooks: [book({ ...a, status: "voided", voidedAt: null }), voidedBook(sibling, 1, days(2))],
      runs: [old, tied, run({ ...sibling, createdAt: days(3) })],
    }), now);
    expect(voided).toMatchObject({ stage: "none", tries: [{ runId: old.run.id, text: "This draft was voided." }] });
    expect(review).toMatchObject({ stage: "review", run: tied, tries: [{ text: "This draft was voided." }] });
  });

  it("offers the v2 Book 1 for review after v1 Books 1 and 2 are voided, with their runs as earlier tries", () => {
    const f = family();
    const one = voidedBook(f, 1), two = voidedBook(f, 2);
    const v2 = book({ ...f, number: 1, status: "draft", generator: "v2", createdAt: ago(60), approvedAt: null });
    const runs = [
      run({ ...f, number: 1, draftId: one.id, createdAt: days(9) }),
      run({ ...f, number: 2, draftId: id(), createdAt: days(8) }),
      run({ ...f, number: 2, draftId: two.id, createdAt: days(7) }),
    ];
    const b = only({ workbooks: [one, two, v2], runs });
    expect(b).toMatchObject({ stage: "review", number: 1 });
    expect(b.run).toBeUndefined();
    expect(b.workbook?.id).toBe(v2.id);
    expect(b.tries.map((t) => t.runId).sort()).toEqual(runs.map((r) => r.run.id).sort());
  });

  it("keeps a child whose books are all voided at No workbook yet: no earlier run comes back for review", () => {
    const f = family();
    const one = voidedBook(f, 1), two = voidedBook(f, 2);
    const replaced = run({ ...f, number: 2, draftId: id(), createdAt: days(8) });
    const b = only({ workbooks: [one, two], runs: [run({ ...f, number: 1, draftId: one.id, createdAt: days(9) }), replaced, run({ ...f, number: 2, draftId: two.id, createdAt: days(7) })] });
    expect(b).toMatchObject({ stage: "none", number: 1 });
    expect(b.run).toBeUndefined();
    expect(b.tries.find((t) => t.runId === replaced.run.id)?.text).toBe("This draft was voided.");
  });

  it("keeps the open Book 1 current when only Book 2 is voided", () => {
    const f = family();
    const open = book({ ...f, number: 1, status: "approved" });
    const two = voidedBook(f, 2);
    const b = only({ workbooks: [open, two], runs: [run({ ...f, number: 2, draftId: id(), createdAt: days(8) }), run({ ...f, number: 2, draftId: two.id, createdAt: days(7) })] });
    expect(b).toMatchObject({ stage: "approved", number: 1 });
    expect(b.workbook?.id).toBe(open.id);
  });

  it("still offers a v1 draft made after the void", () => {
    const f = family();
    const one = voidedBook(f, 1, days(2));
    const fresh = run({ ...f, number: 1, draftId: id(), createdAt: days(1) });
    const b = only({ workbooks: [one], runs: [run({ ...f, number: 1, draftId: one.id, createdAt: days(9) }), fresh] });
    expect(b).toMatchObject({ stage: "review", number: 1 });
    expect(b.run?.run.id).toBe(fresh.run.id);
  });
});
