import { describe, expect, it } from "vitest";
import type { DraftRendering, StoredWorkbook } from "@/lib/stored-workbook";
import { frozenPrintedBook } from "@/lib/printed-book.fixture";
import { approveDraft, approveV2Draft, markWorkbook, V2_FAMILY_LEFT, type DraftForApproval } from "@/lib/workbook-ship";
import { memoryShipStore } from "@/lib/workbook-ship-memory";
import { memoryWorkbookStore } from "@/lib/workbook-store-memory";

// Approve, print and ship (#314) through the module's interface with the in-memory stores: approval is refused while
// any check fails and stores nothing; the current revision is stored as an approved workbook; printed, then shipped,
// each with its time and actor in the audit log; the first shipped workbook says so; printed and shipped lock edits.

const PARENT = "11111111-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";
const DRAFT = "55555555-5555-4555-8555-555555555555";
const SECOND = "66666666-6666-4666-8666-666666666666";
const RUN = "77777777-7777-4777-8777-777777777777";
const RUN2 = "88888888-8888-4888-8888-888888888888";
const ADMIN = { id: "99999999-9999-4999-8999-999999999999", email: "admin@example.com" };
const NOW = "2026-11-01T18:00:00.000Z";

/** A draft that passes every check, laid out and rendered, from the sample workbook. */
function sound(o: { draftId?: string; runId?: string; number?: number; prefix?: string } = {}): DraftForApproval {
  const id = o.draftId ?? DRAFT;
  const book = frozenPrintedBook({ workbookId: id, childId: CHILD, parentId: PARENT, number: o.number ?? 1,
    qrTokens: [1, 2, 3].map((n) => `${o.prefix ?? "first"}-page-token-${n}`.padEnd(20, "x")) });
  const draft: StoredWorkbook = {
    id, childId: CHILD, number: book.number, levels: book.levels, profileBuild: null, model: "fake",
    pages: book.pages.map((p) => ({
      number: p.number, type: p.type as StoredWorkbook["pages"][number]["type"], dayLabel: p.dayLabel, day: null, pageOfDay: null,
      qrToken: p.qrToken, fit: { status: "fits" }, attempts: 1,
      content: { kind: "blank", id: `UL·W·P${p.number}`, level: 10 } as unknown as StoredWorkbook["pages"][number]["content"],
      questions: p.questions.map((q) => ({ number: q.number, slot: `1.${q.number}`, part: "practice", check: { status: "checked" }, attempts: 1, package: q.package })),
    })),
    counts: { pages: book.pages.length, questions: 0, checked: 0, notChecked: 0, failed: 0, failedPages: 0 },
  };
  const rendering: DraftRendering = {
    pdfPath: `${PARENT}/${id}/workbook.pdf`,
    pages: book.pages.map((p) => ({ number: p.number, image: p.image!, questions: p.questions.map((q) => ({ number: q.number, box: q.box })) })),
  };
  return { runId: o.runId ?? RUN, runDone: true, draftId: id, revision: 1, oldFormat: false, draft, rendering, renderProblems: [] };
}

function setup(...drafts: DraftForApproval[]) {
  const workbooks = memoryWorkbookStore({ children: [{ id: CHILD, parentId: PARENT }], now: () => new Date(NOW) });
  const v2Books = new Set<string>();
  const v2Families = new Set<string>([PARENT]);
  const ship = memoryShipStore({ workbooks, drafts: new Map(drafts.map((d) => [d.runId, d])), now: () => new Date(NOW), v2Books, v2Families });
  return { workbooks, ship, v2Books, v2Families };
}

const V2 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const V2_SECOND = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

/** UNI-408: a v2 book as the v2 book job stores it: a draft with its PDF, no workbook run. */
async function v2Draft(o: { id?: string; number?: number; pdf?: boolean } = {}, s = setup()) {
  const id = o.id ?? V2;
  const book = frozenPrintedBook({ workbookId: id, childId: CHILD, parentId: PARENT, number: o.number ?? 1, qrTokens: [1, 2, 3].map((n) => `v2-${id.slice(0, 4)}-page-token-${n}`.padEnd(20, "x")) });
  const pdfPath = o.pdf === false ? null : `${PARENT}/${id}/workbook.pdf`;
  expect(await s.workbooks.write({ ...book, pdfPath, pdfSha256: null, printManifest: null, printedRevision: null })).toEqual({ status: "written", workbookId: id });
  s.v2Books.add(id);
  return s;
}

describe("approval", () => {
  it("stores the current revision as an approved workbook, with its pages, packages, images, boxes and PDF", async () => {
    const d = sound();
    const { workbooks, ship } = setup(d);
    expect(await approveDraft(ship, { runId: RUN, revision: 1, actor: ADMIN })).toEqual({ status: "approved", workbookId: DRAFT });
    const w = await workbooks.workbook(DRAFT);
    expect(w).toMatchObject({ status: "approved", approvedAt: NOW, number: 1, pdfPath: d.rendering!.pdfPath, childId: CHILD });
    expect(w!.pages.map((p) => p.qrToken)).toEqual(d.draft.pages.map((p) => p.qrToken));
    expect(w!.pages[1].questions[0].box).toEqual(d.rendering!.pages[1].questions[0].box);
    expect(w!.pages.flatMap((p) => p.questions).every((q) => q.content.status === "found")).toBe(true);
    expect(ship.audit).toEqual([{ at: NOW, workbookId: DRAFT, actor: ADMIN, action: "workbook-approved", detail: { revision: 1, number: 1, printedRevision: null } }]);
  });

  const failing: [string, (d: DraftForApproval) => void, RegExp][] = [
    ["a question failed its check", (d) => { d.draft.pages[1].questions[0].check = { status: "failed", reason: "the answer is wrong" }; }, /1 question failed its check/],
    ["a question has no package", (d) => { d.draft.pages[1].questions[0].package = null; }, /1 question failed/],
    ["a page failed the fit check", (d) => { d.draft.pages[1].fit = { status: "failed", problems: [{ question: 1, reason: "overflows" }] }; }, /1 page failed the fit check/],
    ["a page is not laid out with the real templates", (d) => { delete d.draft.pages[0].content; }, /not laid out with the real templates/],
    ["a page did not render", (d) => { d.rendering!.pages[1].proof = true; d.renderProblems = [{ page: 2, question: null, reason: "x" }]; }, /1 page is not in the PDF/],
    ["the draft has no PDF", (d) => { d.rendering = { pdfPath: null, pages: [] }; }, /no PDF/],
    ["a question has no measured box", (d) => { d.rendering!.pages[1].questions = []; }, /no place measured/],
    ["the run is not done", (d) => { d.runDone = false; }, /not done/],
    ["the draft is in an old format", (d) => { d.oldFormat = true; }, /old format/],
  ];
  for (const [name, change, reason] of failing) {
    it(`is refused while ${name}, and stores nothing`, async () => {
      const d = sound();
      change(d);
      const { workbooks, ship } = setup(d);
      const result = await approveDraft(ship, { runId: RUN, revision: 1, actor: ADMIN });
      expect(result.status).toBe("refused");
      expect(result.status === "refused" && result.reasons.join(" ")).toMatch(reason);
      expect(await workbooks.workbook(DRAFT)).toBeNull();
      expect(ship.audit).toEqual([]);
    });
  }

  it("takes only the current revision", async () => {
    const { workbooks, ship } = setup(sound());
    await ship.addRevision(RUN);
    const result = await approveDraft(ship, { runId: RUN, revision: 1, actor: ADMIN });
    expect(result.status === "refused" && result.reasons.join(" ")).toMatch(/not the current version \(2\)/);
    expect(await workbooks.workbook(DRAFT)).toBeNull();
    expect((await approveDraft(ship, { runId: RUN, revision: 2, actor: ADMIN })).status).toBe("approved");
  });

  it("is refused a second time, and for an unknown run", async () => {
    const { ship } = setup(sound());
    await approveDraft(ship, { runId: RUN, revision: 1, actor: ADMIN });
    const again = await approveDraft(ship, { runId: RUN, revision: 1, actor: ADMIN });
    expect(again).toEqual({ status: "refused", reasons: ["the workbook id is already used"] });
    expect(await approveDraft(ship, { runId: RUN2, revision: 1, actor: ADMIN })).toEqual({ status: "not-found" });
  });
});

describe("printed and shipped", () => {
  it("moves approved -> printed -> shipped with dates and the actor in the audit log", async () => {
    const { workbooks, ship } = setup(sound());
    await approveDraft(ship, { runId: RUN, revision: 1, actor: ADMIN });
    expect(await markWorkbook(ship, { workbookId: DRAFT, to: "printed", actor: ADMIN })).toEqual({ status: "marked", to: "printed", at: NOW, firstShipped: false });
    expect(await workbooks.workbook(DRAFT)).toMatchObject({ status: "printed", printedAt: NOW });
    expect(await markWorkbook(ship, { workbookId: DRAFT, to: "shipped", actor: ADMIN })).toEqual({ status: "marked", to: "shipped", at: NOW, firstShipped: true });
    expect(await workbooks.workbook(DRAFT)).toMatchObject({ status: "shipped", shippedAt: NOW });
    expect(ship.audit.map((a) => [a.action, a.actor.email, a.at])).toEqual([
      ["workbook-approved", ADMIN.email, NOW], ["workbook-printed", ADMIN.email, NOW], ["workbook-shipped", ADMIN.email, NOW],
    ]);
    expect(ship.audit[2].detail).toEqual({ number: 1, firstShipped: true });
  });

  it("refuses to skip or repeat a step", async () => {
    const { ship } = setup(sound());
    await approveDraft(ship, { runId: RUN, revision: 1, actor: ADMIN });
    expect(await markWorkbook(ship, { workbookId: DRAFT, to: "shipped", actor: ADMIN })).toEqual({ status: "refused", reason: "the workbook is approved, not printed" });
    await markWorkbook(ship, { workbookId: DRAFT, to: "printed", actor: ADMIN });
    expect(await markWorkbook(ship, { workbookId: DRAFT, to: "printed", actor: ADMIN })).toEqual({ status: "refused", reason: "the workbook is printed, not approved" });
    expect(await markWorkbook(ship, { workbookId: SECOND, to: "printed", actor: ADMIN })).toEqual({ status: "not-found" });
  });

  it("says firstShipped only for the child's first shipped workbook", async () => {
    const { ship } = setup(sound(), sound({ draftId: SECOND, runId: RUN2, number: 2, prefix: "second" }));
    for (const [run, id] of [[RUN, DRAFT], [RUN2, SECOND]]) {
      await approveDraft(ship, { runId: run, revision: 1, actor: ADMIN });
      await markWorkbook(ship, { workbookId: id, to: "printed", actor: ADMIN });
    }
    expect(await markWorkbook(ship, { workbookId: DRAFT, to: "shipped", actor: ADMIN })).toMatchObject({ firstShipped: true });
    expect(await markWorkbook(ship, { workbookId: SECOND, to: "shipped", actor: ADMIN })).toMatchObject({ firstShipped: false });
  });

  it("locks edits once printed, not before", async () => {
    const { ship } = setup(sound());
    await approveDraft(ship, { runId: RUN, revision: 1, actor: ADMIN });
    expect(await ship.addRevision(RUN)).toEqual({ status: "added", revision: 2 });
    const { ship: printed } = setup(sound());
    await approveDraft(printed, { runId: RUN, revision: 1, actor: ADMIN });
    await markWorkbook(printed, { workbookId: DRAFT, to: "printed", actor: ADMIN });
    expect(await printed.addRevision(RUN)).toEqual({ status: "refused", reason: `workbook ${DRAFT} is printed: it cannot change` });
    await markWorkbook(printed, { workbookId: DRAFT, to: "shipped", actor: ADMIN });
    expect((await printed.addRevision(RUN)).status).toBe("refused");
  });
});

describe("a v2 draft (UNI-408)", () => {
  it("is approved, then printed, shipped and ready for its delivery receipt, with the same audit entries as a v1 book", async () => {
    const { workbooks, ship } = await v2Draft();
    expect(await approveV2Draft(ship, { workbookId: V2, actor: ADMIN })).toEqual({ status: "approved", workbookId: V2, at: NOW });
    expect(await workbooks.workbook(V2)).toMatchObject({ status: "approved", approvedAt: NOW });
    expect(await markWorkbook(ship, { workbookId: V2, to: "printed", actor: ADMIN })).toEqual({ status: "marked", to: "printed", at: NOW, firstShipped: false });
    expect(await markWorkbook(ship, { workbookId: V2, to: "shipped", actor: ADMIN })).toEqual({ status: "marked", to: "shipped", at: NOW, firstShipped: true });
    // Shipped is the one status the delivery receipt needs (confirm_workbook_delivery has no generator rule).
    expect(await workbooks.workbook(V2)).toMatchObject({ status: "shipped", shippedAt: NOW });
    expect(ship.audit.map((a) => [a.action, a.actor.email])).toEqual([["workbook-approved", ADMIN.email], ["workbook-printed", ADMIN.email], ["workbook-shipped", ADMIN.email]]);
    expect(ship.audit[0].detail).toMatchObject({ number: 1, generator: "v2" });
  });

  it("refuses anything that is not a v2 draft with its PDF, and changes nothing", async () => {
    // A v1 book stored from a run's draft.
    const { ship: v1 } = setup(sound());
    await approveDraft(v1, { runId: RUN, revision: 1, actor: ADMIN });
    expect(await approveV2Draft(v1, { workbookId: DRAFT, actor: ADMIN })).toEqual({ status: "refused", reason: "the workbook is not a v2 book: approve its draft on the run page" });
    // A v2 book already approved, then printed.
    const { ship, workbooks } = await v2Draft();
    await approveV2Draft(ship, { workbookId: V2, actor: ADMIN });
    expect(await approveV2Draft(ship, { workbookId: V2, actor: ADMIN })).toEqual({ status: "refused", reason: "the workbook is approved, not a draft" });
    await markWorkbook(ship, { workbookId: V2, to: "printed", actor: ADMIN });
    expect(await approveV2Draft(ship, { workbookId: V2, actor: ADMIN })).toEqual({ status: "refused", reason: "the workbook is printed, not a draft" });
    expect((await workbooks.workbook(V2))?.status).toBe("printed");
    // A v2 draft with no PDF.
    const { ship: noPdf, workbooks: noPdfBooks } = await v2Draft({ pdf: false });
    expect(await approveV2Draft(noPdf, { workbookId: V2, actor: ADMIN })).toEqual({ status: "refused", reason: "the workbook has no PDF" });
    expect((await noPdfBooks.workbook(V2))?.status).toBe("draft");
    expect(noPdf.audit).toEqual([]);
    // An unknown book, and an id that is not a UUID.
    expect(await approveV2Draft(ship, { workbookId: SECOND, actor: ADMIN })).toEqual({ status: "not-found" });
    expect(await approveV2Draft(ship, { workbookId: "not-a-book", actor: ADMIN })).toEqual({ status: "not-found" });
  });

  // UNI-408 review: a split book goes out in order, so volume 2 is never approved, printed or shipped ahead of volume 1.
  it("waits for a lower-numbered book of the child: volume 2 is approved, printed and shipped only after volume 1", async () => {
    const s = await v2Draft({ id: V2, number: 1 });
    await v2Draft({ id: V2_SECOND, number: 2 }, s);
    const { ship, workbooks } = s;
    expect(await approveV2Draft(ship, { workbookId: V2_SECOND, actor: ADMIN })).toEqual({ status: "refused", reason: "workbook 1 is still a draft: approve it first" });
    await approveV2Draft(ship, { workbookId: V2, actor: ADMIN });
    expect(await approveV2Draft(ship, { workbookId: V2_SECOND, actor: ADMIN })).toMatchObject({ status: "approved" });
    expect(await markWorkbook(ship, { workbookId: V2_SECOND, to: "printed", actor: ADMIN })).toEqual({ status: "refused", reason: "workbook 1 is still approved: move it to printed first" });
    await markWorkbook(ship, { workbookId: V2, to: "printed", actor: ADMIN });
    await markWorkbook(ship, { workbookId: V2_SECOND, to: "printed", actor: ADMIN });
    expect(await markWorkbook(ship, { workbookId: V2_SECOND, to: "shipped", actor: ADMIN })).toEqual({ status: "refused", reason: "workbook 1 is still printed: move it to shipped first" });
    expect((await workbooks.workbook(V2_SECOND))?.status).toBe("printed");
    expect(await markWorkbook(ship, { workbookId: V2, to: "shipped", actor: ADMIN })).toMatchObject({ status: "marked", firstShipped: true });
    expect(await markWorkbook(ship, { workbookId: V2_SECOND, to: "shipped", actor: ADMIN })).toMatchObject({ status: "marked", firstShipped: false });
  });

  // UNI-408 review round 2: a v2 draft left behind (a family turned off, or a publish that finished after) holds the
  // child's later v1 books, so no v1 book is printed or shipped ahead of it and the next-book planning never skips it.
  it("holds a later v1 book behind a lower-numbered v2 book of the child until that book goes out", async () => {
    const s = await v2Draft({ id: V2, number: 1 }, setup(sound({ number: 2 })));
    await approveDraft(s.ship, { runId: RUN, revision: 1, actor: ADMIN });
    expect(await markWorkbook(s.ship, { workbookId: DRAFT, to: "printed", actor: ADMIN })).toEqual({ status: "refused", reason: "workbook 1 is still draft: move it to printed first" });
    expect((await s.workbooks.workbook(DRAFT))?.status).toBe("approved");
    await approveV2Draft(s.ship, { workbookId: V2, actor: ADMIN });
    await markWorkbook(s.ship, { workbookId: V2, to: "printed", actor: ADMIN });
    expect(await markWorkbook(s.ship, { workbookId: DRAFT, to: "printed", actor: ADMIN })).toMatchObject({ status: "marked" });
    expect(await markWorkbook(s.ship, { workbookId: DRAFT, to: "shipped", actor: ADMIN })).toEqual({ status: "refused", reason: "workbook 1 is still printed: move it to shipped first" });
    await markWorkbook(s.ship, { workbookId: V2, to: "shipped", actor: ADMIN });
    expect(await markWorkbook(s.ship, { workbookId: DRAFT, to: "shipped", actor: ADMIN })).toMatchObject({ status: "marked", firstShipped: false });
  });

  it("keeps v1 books marking as before, whatever the order", async () => {
    const s = setup(sound(), sound({ draftId: SECOND, runId: RUN2, number: 2, prefix: "second" }));
    await approveDraft(s.ship, { runId: RUN, revision: 1, actor: ADMIN });
    await approveDraft(s.ship, { runId: RUN2, revision: 1, actor: ADMIN });
    expect(await markWorkbook(s.ship, { workbookId: SECOND, to: "printed", actor: ADMIN })).toMatchObject({ status: "marked" });
  });

  it("is not approved once the family is no longer in the v2 group, and says why", async () => {
    const { ship, workbooks, v2Families } = await v2Draft();
    v2Families.delete(PARENT);
    expect(await approveV2Draft(ship, { workbookId: V2, actor: ADMIN })).toEqual({ status: "refused", reason: V2_FAMILY_LEFT });
    expect((await workbooks.workbook(V2))?.status).toBe("draft");
    expect(ship.audit).toEqual([]);
  });

  it("cannot be printed or shipped before it is approved", async () => {
    const { ship } = await v2Draft();
    expect(await markWorkbook(ship, { workbookId: V2, to: "printed", actor: ADMIN })).toEqual({ status: "refused", reason: "the workbook is draft, not approved" });
    expect(await markWorkbook(ship, { workbookId: V2, to: "shipped", actor: ADMIN })).toEqual({ status: "refused", reason: "the workbook is draft, not printed" });
  });
});
