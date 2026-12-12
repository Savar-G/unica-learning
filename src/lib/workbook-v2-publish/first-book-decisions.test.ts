import { describe, expect, it, vi } from "vitest";
import { memoryBankStore } from "@/lib/workbook-v2-bank/memory-store";
import { sheetInputsOf } from "@/lib/workbook-v2-bank/sheet-inputs";
import { frozenSnapshot, hashOf, manifestHash, snapshotItems } from "@/lib/workbook-v2-bank/snapshot-items";
import type { LevelRows, ReviewRow, SnapshotMeta } from "@/lib/workbook-v2-bank/types";
import { ENGINE_VERSION } from "@/lib/workbook-v2/contract";
import { divFact } from "@/lib/workbook-v2/shapes/div-fact";
import { exactApprovalDigest, ISSUE_AUTHORITY_REQUIRED, readApprovedBook } from "./approved-request";
import { firstBookDecisionSource, type FirstBookDecisionStore } from "./first-book-decisions-server";

vi.mock("server-only", () => ({}));

const OWNER = "11111111-1111-4111-8111-111111111111";
const ISSUER = "22222222-2222-4222-8222-222222222222";
const ADMIN = "33333333-3333-4333-8333-333333333333";
const keys = { approvalId: "test-plan", childId: "44444444-4444-4444-8444-444444444444", requestKey: "first-book-test" };
const levelId = "test-level";
const sheetId = "test-sheet";
const face = (rowId: string) => ({
  instruction: "Divide.", template: "facts-2x10",
  rows: [{ id: rowId, shape: "div.fact", items: 1, limits: { divisors: [2], quotient: { min: 1, max: 9 }, order: "mixed", form: "line" } }],
});

function fixture() {
  const rows: LevelRows = {
    level: { id: levelId, display_name: "5", position: 1, status: "draft", config: { draft: { format: 1, id: "test-draft" } }, basis: null, default_region: null },
    version: "test-version",
    topics: [{
      level_id: levelId, id: "dividing", code: "5-1", position: 1, title: "Dividing", child_title: null, standards_tags: [], basis: null, status: "draft",
    }],
    sheets: [{
      sheet_id: sheetId, level_id: levelId, topic_id: "dividing", position: 1, first_page: 1, kind: "practice", revision: 3, status: "draft", basis: {},
      content: { front: { ...face("regular-front"), supplementalFaces: [
        { id: "extra-one", ...face("extra-front") }, { id: "extra-two", ...face("extra-back") },
      ] }, back: face("regular-back") },
    }],
    questions: [], scenarios: [], regionPacks: [],
  };
  const name = "test-level-v1";
  const snapshot = frozenSnapshot(rows, name);
  const inputsHash = sheetInputsOf(rows)(sheetId);
  if (!snapshot || !inputsHash) throw new Error("missing synthetic preview");
  const items = snapshotItems(snapshot);
  const frozenSheet = items.find(item => item.kind === "sheet" && item.key === sheetId);
  if (!frozenSheet) throw new Error("missing synthetic frozen sheet");
  const meta: SnapshotMeta = {
    id: "test-release", level_id: levelId, name, version: 1, scope: "full", content_hash: hashOf(snapshot),
    manifest_hash: manifestHash(items), item_count: items.length, frozen_by: "Synthetic admin", frozen_at: "test-time", min_engine_version: ENGINE_VERSION,
  };
  const bank = memoryBankStore();
  bank.tables.snapshots.set(meta.id, meta);
  bank.tables.snapshotItems.set(meta.id, items);
  bank.readLevel = async () => rows;
  const review: ReviewRow = {
    id: 12, level_id: levelId, item_kind: "sheet", item_key: sheetId, revision: 3, reviewer: "Synthetic display name",
    decision: "approved", comment: null, inputs_hash: inputsHash, created_at: "test-time",
  };
  bank.tables.reviews.push(review);
  const owner = { sheetId, revision: 3, decisionId: review.id, approvedBy: OWNER, inputsHash, frozenSheetHash: frozenSheet.hash };
  const decision: Awaited<ReturnType<FirstBookDecisionStore["owners"]>>[number] = {
    ...owner, levelId, releaseId: meta.id, status: "approved",
  };
  const release = { id: meta.id, name, version: 1, contentHash: meta.content_hash, manifestHash: meta.manifest_hash };
  const plan = {
    childId: keys.childId, requestKey: keys.requestKey, dayPlan: [1, 1], pagesPerDay: 2,
    sheets: ["pair-one", "pair-two"].map((sheetId, index) => ({ sheetId, attempt: 1, day: index + 1, startsDay: true })),
  };
  const pin = (faceId: string, rowId: string, dividend: number) => {
    const question = { dividend, divisor: 2, form: "line", parts: 1 } as const;
    return { sheetId, faceId, questions: [{ rowId, question, answers: divFact.answer(question).parts }] };
  };
  const faces = { owners: [owner], pairs: [
    { id: "pair-one", front: pin("front", "regular-front", 4), back: pin("extra-one", "extra-front", 6) },
    { id: "pair-two", front: pin("back", "regular-back", 8), back: pin("extra-two", "extra-back", 10) },
  ] };
  const approval = { id: keys.approvalId, approvedBy: OWNER, release, plan, exact: { faces, digest: exactApprovalDigest(plan, release, faces) } };
  const approvalDigest = hashOf(approval);
  const issue: NonNullable<Awaited<ReturnType<FirstBookDecisionStore["issue"]>>> = {
    ...keys, id: "test-issue", authorizedBy: ISSUER, approvalDigest, status: "authorized",
  };
  const store = {
    owners: vi.fn<FirstBookDecisionStore["owners"]>(async () => [decision]),
    issue: vi.fn<FirstBookDecisionStore["issue"]>(async () => issue),
    canApproveSupplement: vi.fn<FirstBookDecisionStore["canApproveSupplement"]>(async (actor, level, sheet) => actor === OWNER && level === levelId && sheet === sheetId),
    canAuthorizeIssue: vi.fn<FirstBookDecisionStore["canAuthorizeIssue"]>(async (actor, target, digest) =>
      actor === ISSUER && target.approvalId === keys.approvalId && target.childId === keys.childId
        && target.requestKey === keys.requestKey && digest === approvalDigest),
  };
  const source = firstBookDecisionSource(bank, async () => approval, store);
  return { bank, rows, review, owner, decision, meta, items, approval, approvalDigest, issue, store, source };
}

describe("private first-book decision reads", () => {
  it("returns the exact current supplement and separate authenticated issue through the approved port", async () => {
    const f = fixture();
    await expect(readApprovedBook(f.source, keys)).resolves.toMatchObject({
      ok: true, binding: { digest: f.approvalDigest, issue: { id: f.issue.id, authorizedBy: ISSUER }, composition: { owners: [f.owner] } },
    });
    expect(f.store.canApproveSupplement).toHaveBeenCalledWith(OWNER, levelId, sheetId);
    expect(f.store.canAuthorizeIssue).toHaveBeenCalledWith(ISSUER, keys, f.approvalDigest);
  });

  it("denies a verified release and page approval as authority when the private store is absent", async () => {
    const f = fixture();
    f.review.reviewer = OWNER;
    f.meta.frozen_by = ISSUER;
    const source = firstBookDecisionSource(f.bank, async () => f.approval);
    await expect(source.release(f.meta.id)).resolves.toMatchObject({ ownerApprovals: [] });
    await expect(readApprovedBook(source, keys)).resolves.toEqual({ ok: false, problem: ISSUE_AUTHORITY_REQUIRED });
  });

  type Fixture = ReturnType<typeof fixture>;
  const ownerRefusals: [string, (f: Fixture) => void][] = [
    ["a missing owner record", f => { f.store.owners.mockResolvedValue([]); }],
    ["a withdrawal", f => { f.decision.status = "withdrawn"; }],
    ["an ordinary admin using the same display name", f => { f.decision.approvedBy = ADMIN; }],
    ["a display name as an account ID", f => { f.decision.approvedBy = f.review.reviewer; }],
    ["a revoked explicit owner grant", f => { f.store.canApproveSupplement.mockResolvedValue(false); }],
    ["a different release", f => { f.decision.releaseId = "other-release"; }],
    ["a different level", f => { f.decision.levelId = "other-level"; }],
    ["a different revision", f => { f.rows.sheets[0].revision++; }],
    ["a retired sheet", f => { f.rows.sheets[0].status = "retired"; }],
    ["a different decision ID", f => { f.decision.decisionId++; }],
    ["a later hold", f => { f.bank.tables.reviews.push({ ...f.review, id: f.review.id + 1, decision: "changes_requested" }); }],
    ["a later approval", f => { f.bank.tables.reviews.push({ ...f.review, id: f.review.id + 1 }); }],
    ["a review without a preview hash", f => { f.review.inputs_hash = null; }],
    ["a different preview hash", f => { f.decision.inputsHash = hashOf("another preview"); }],
    ["a changed preview at the same sheet revision", f => { f.rows.topics[0].title = "Changed lesson"; }],
    ["a frozen preview with different surrounding inputs", f => {
      f.rows.topics[0].title = "New lesson";
      f.decision.inputsHash = f.review.inputs_hash = sheetInputsOf(f.rows)(sheetId)!;
    }],
    ["a different frozen sheet hash", f => { f.decision.frozenSheetHash = hashOf("another sheet"); }],
    ["multiple heads for one sheet", f => { f.store.owners.mockResolvedValue([f.decision, { ...f.decision, status: "withdrawn" }]); }],
  ];
  it.each(ownerRefusals)("refuses supplement authority for %s", async (_name, change) => {
    const f = fixture();
    change(f);
    await expect(f.source.release(f.meta.id)).resolves.toMatchObject({ ownerApprovals: [] });
    await expect(readApprovedBook(f.source, keys)).resolves.toMatchObject({ ok: false, problem: expect.stringContaining("frozen-owner approval") });
  });

  it.each(["test scope", "manifest hash", "content hash", "item hash"])("refuses the release for a wrong %s before consulting the owner store", async (field) => {
    const f = fixture();
    if (field === "test scope") f.meta.scope = "test";
    if (field === "manifest hash") f.meta.manifest_hash = hashOf("another manifest");
    if (field === "content hash") f.meta.content_hash = hashOf("another release");
    if (field === "item hash") f.items[0].hash = hashOf("another item");
    await expect(f.source.release(f.meta.id)).resolves.toBeNull();
    expect(f.store.owners).not.toHaveBeenCalled();
  });

  const issueRefusals: [string, (f: Fixture) => void][] = [
    ["a missing issue decision", f => { f.store.issue.mockResolvedValue(null); }],
    ["a withdrawn issue decision", f => { f.issue.status = "withdrawn"; }],
    ["the supplement owner alone", f => { f.issue.authorizedBy = OWNER; }],
    ["an ordinary admin", f => { f.issue.authorizedBy = ADMIN; }],
    ["a revoked explicit issue grant", f => { f.store.canAuthorizeIssue.mockResolvedValue(false); }],
    ["a missing issue decision ID", f => { f.issue.id = ""; }],
    ["a different approval ID", f => { f.issue.approvalId = "other-plan"; }],
    ["a different child", f => { f.issue.childId = ADMIN; }],
    ["a different request key", f => { f.issue.requestKey = "other-request"; }],
    ["a different approval digest", f => { f.issue.approvalDigest = hashOf("another plan"); }],
  ];
  it.each(issueRefusals)("refuses %s on the next authority read", async (_name, change) => {
    const f = fixture();
    const initial = await readApprovedBook(f.source, keys);
    if (!initial.ok) throw new Error(initial.problem);
    change(f);
    await expect(readApprovedBook(f.source, keys, initial.binding)).resolves.toEqual({ ok: false, problem: ISSUE_AUTHORITY_REQUIRED });
  });

  it("refuses to switch a pinned run to a replacement issue decision", async () => {
    const f = fixture();
    const initial = await readApprovedBook(f.source, keys);
    if (!initial.ok) throw new Error(initial.problem);
    f.issue.id = "replacement-issue";
    await expect(readApprovedBook(f.source, keys, initial.binding)).resolves.toMatchObject({ ok: false });
  });

  it("propagates an unavailable decision store without falling back to the plan or release", async () => {
    const f = fixture();
    f.store.issue.mockRejectedValue(new Error("store unavailable"));
    await expect(readApprovedBook(f.source, keys)).rejects.toThrow("store unavailable");
    expect(f.store.owners).not.toHaveBeenCalled();
  });
});
