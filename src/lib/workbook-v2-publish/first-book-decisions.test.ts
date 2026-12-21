import { describe, expect, it, vi } from "vitest";
import { memoryBankStore } from "@/lib/workbook-v2-bank/memory-store";
import { sheetInputsOf } from "@/lib/workbook-v2-bank/sheet-inputs";
import { frozenSnapshot, hashOf, manifestHash, snapshotItems } from "@/lib/workbook-v2-bank/snapshot-items";
import type { LevelRows, ReviewRow, SnapshotMeta } from "@/lib/workbook-v2-bank/types";
import { WORKBOOK_CONTENT_RULES } from "@/lib/workbook-v2/checks/content-rules";
import { ENGINE_VERSION } from "@/lib/workbook-v2/contract";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { divFact } from "@/lib/workbook-v2/shapes/div-fact";
import { APPROVAL_MISMATCH, exactApprovalDigest, ISSUE_AUTHORITY_REQUIRED, readApprovedBook } from "./approved-request";
import { prepareFirstBookIssueBinding, readFirstBookApproval, type FirstBookAuthorityRecords } from "./first-book-authority-server";
import { firstBookDecisionSource, type FirstBookDecisionStore } from "./first-book-decisions-server";
import { firstBookOperations, firstBookPublisher, verifiedFirstBookPublisherActor, type FirstBookConnection } from "./first-book-operations-server";
import { allocationOf } from "./input";
import { publishApprovedV2Book, resumeApprovedV2Book, resumeV2Book } from "./job";
import { memoryFiles, memoryPublishStore } from "./memory-store";
import { historyFold } from "./printed-history";
import type { Allocation } from "./types";

vi.mock("server-only", () => ({}));
const { getUser, sessionClient } = vi.hoisted(() => {
  const getUser = vi.fn();
  return { getUser, sessionClient: vi.fn(async () => ({ auth: { getUser } })) };
});
vi.mock("@/lib/supabase-auth", () => ({ sessionClient }));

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

function fixture(marked = false) {
  const rows: LevelRows = {
    level: { id: levelId, display_name: "5", position: 1, status: "draft", config: { draft: { format: 1, id: "test-draft", ...(marked && { contentRules: WORKBOOK_CONTENT_RULES }) } }, basis: null, default_region: null },
    version: "2026-01-02T00:00:00.000002Z",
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
    id: "55555555-5555-4555-8555-555555555555", level_id: levelId, name, version: 1, scope: "full", content_hash: hashOf(snapshot),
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
  const decision: NonNullable<Awaited<ReturnType<FirstBookDecisionStore["owners"]>>>[number] = {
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

const FREEZER = "66666666-6666-4666-8666-666666666666";
const PARENT = "77777777-7777-4777-8777-777777777777";
const BOOK = "88888888-8888-4888-8888-888888888888";

function authorityFixture(marked = false) {
  const f = fixture(marked);
  type PlanHead = NonNullable<Awaited<ReturnType<FirstBookAuthorityRecords["plan"]>>>;
  const plan: PlanHead = { record: f.approval, grantId: "plan-grant", withdrawnAt: null };
  const issue = { ...f.issue, grantId: "issue-grant" };
  const freeze: NonNullable<Awaited<ReturnType<FirstBookAuthorityRecords["freeze"]>>> = {
    release_id: f.meta.id, gate_id: "freeze-go", frozen_by: FREEZER, level_version: "2026-01-02T00:00:00.000001Z",
    owners: { [sheetId]: { ...f.owner, grantId: "owner-grant" } }, withdrawn_at: null,
  };
  const issueScope = { ...keys, action: "authorize-issue", approvalDigest: f.approvalDigest };
  const grants = [
    ["plan-grant", OWNER, { ...keys, action: "approve-plan", approvalDigest: f.approvalDigest }],
    ["issue-grant", ISSUER, issueScope],
    ["freeze-go", FREEZER, { action: "freeze", release: f.approval.release, levelId, levelVersion: freeze.level_version }],
    ["owner-grant", OWNER, { action: "approve-supplement", levelId, sheetId }],
  ].map(hashOf);
  const records = {
    plan: vi.fn<FirstBookAuthorityRecords["plan"]>(async id => id === keys.approvalId ? plan : null),
    issue: vi.fn<FirstBookAuthorityRecords["issue"]>(async () => issue),
    freeze: vi.fn<FirstBookAuthorityRecords["freeze"]>(async (id, version) =>
      id === f.meta.id && version === f.rows.version && freeze.level_version <= version ? freeze : null),
    hasGrant: vi.fn<FirstBookAuthorityRecords["hasGrant"]>(async (...checked) => grants.includes(hashOf(checked))),
  };
  const read = () => readFirstBookApproval(f.bank, keys, records);
  return { ...f, plan, issue, freeze, grants, records, read };
}

async function reservationFixture(legacy = false) {
  const f = authorityFixture(legacy);
  const checked = await f.read();
  if (!checked) throw new Error("missing synthetic authority");
  const issued = historyFold(keys.childId).finish([]);
  const planned = allocationOf(checked.request, {
    parentId: PARENT, workbookId: BOOK, allocatedAt: "2026-01-02T00:01:00Z",
    qrTokens: Array.from({ length: 4 }, (_, i) => String(i).repeat(24)),
    history: issued.history, historyVersion: issued.version, approval: checked.binding,
    ...(legacy && { priorContentRules: null }),
  });
  if (!planned.ok) throw new Error(planned.problems.join("\n"));
  const active: Allocation = { ...planned.candidate, parentId: PARENT, workbookNumber: 1 };
  const store = {
    family: vi.fn(async () => ({ status: "test" as const, parentId: PARENT })),
    findAllocation: vi.fn(async (): Promise<Allocation | null> => active),
    history: vi.fn(async () => issued),
  };
  const files = { get: vi.fn(async (): Promise<Uint8Array | null> => planned.input) };
  const prepare = () => prepareFirstBookIssueBinding({ bank: f.bank, records: f.records, store, files }, keys);
  return { ...f, active, issued, store, files, prepare, checked, input: planned.input };
}

describe("private first-book authority records", () => {
  it.each(["withdrawn plan", "other child", "other request"] as const)(
    "does not reserve, bind or publish using a checked source for a %s", async (scenario) => {
      const f = await reservationFixture();
      const { source } = f.checked;
      const target = scenario === "other child" ? { ...keys, childId: ADMIN }
        : scenario === "other request" ? { ...keys, requestKey: "another-test-request" } : keys;
      if (scenario === "withdrawn plan") f.plan.withdrawnAt = "2026-01-02T00:02:00Z";
      const store = memoryPublishStore({ children: [{ id: keys.childId, parentId: PARENT }], testParents: [PARENT] });
      const family = vi.spyOn(store, "family");
      const allocate = vi.spyOn(store, "allocate");
      const publish = vi.spyOn(store, "publish");
      const bindFirstBook = vi.fn();
      const deps = { store, files: memoryFiles(), historyWriter: "compact" as const,
        renderer: vi.fn(), clock: () => 0, now: () => new Date(0), uuid: () => BOOK, token: () => "",
        bindFirstBook };
      await expect(publishApprovedV2Book(deps, source, target)).resolves.toMatchObject({ status: "invalid" });
      await expect(prepareFirstBookIssueBinding({ bank: f.bank, records: f.records, store: f.store, files: f.files }, target))
        .resolves.toBeNull();
      expect(family).not.toHaveBeenCalled();
      expect(allocate).not.toHaveBeenCalled();
      expect(bindFirstBook).not.toHaveBeenCalled();
      expect(publish).not.toHaveBeenCalled();
      expect(f.store.findAllocation).not.toHaveBeenCalled();
    });

  it("reads an issue decision before a reservation exists and prepares no binding without one", async () => {
    const f = await reservationFixture();
    f.store.findAllocation.mockResolvedValue(null);
    await expect(f.read()).resolves.toMatchObject({ binding: { issue: { id: f.issue.id, authorizedBy: ISSUER } } });
    await expect(f.prepare()).resolves.toBeNull();
    expect(f.files.get).not.toHaveBeenCalled();
  });

  it("reads back exactly the reserved identity, saved bytes and current authority", async () => {
    const f = await reservationFixture();
    const expected = {
      child_id: keys.childId, parent_id: PARENT, request_key: keys.requestKey, workbook_id: BOOK,
      input_hash: f.active.inputHash, input_digest: sha256(f.input),
      checked_level_version: f.rows.version, plan_actor: OWNER, plan_grant_id: "plan-grant",
      issue_actor: ISSUER, issue_grant_id: "issue-grant", approval: f.active.allocation.approval,
    };
    await expect(f.prepare()).resolves.toEqual(expected);
    await expect(f.prepare()).resolves.toEqual(expected);
    f.issue.status = "withdrawn";
    await expect(f.prepare()).resolves.toBeNull();
    expect(f.store.findAllocation).toHaveBeenCalledWith(keys.requestKey, keys.childId, PARENT);
    expect(f.files.get).toHaveBeenCalledWith(f.active.inputPath);
  });

  it("uses the saved legacy rules when binding a book on a marked bank", async () => {
    const f = await reservationFixture(true);
    expect(f.active.allocation.book.contentRules).toBeUndefined();
    expect(f.checked.request.snapshot).toMatchObject({ level: { contentRules: WORKBOOK_CONTENT_RULES } });
    await expect(f.prepare()).resolves.toMatchObject({
      workbook_id: f.active.workbookId, input_hash: f.active.inputHash, input_digest: sha256(f.input),
    });
  });

  it("reserves the ordered pairs by hash and keeps every pair in the signed and saved inputs", async () => {
    const f = await reservationFixture();
    const composition = f.checked.binding.composition!;
    const stored = f.active.allocation.approval!.composition!;
    const saved = JSON.parse(new TextDecoder().decode(f.input));
    expect(composition.pairs).toHaveLength(2);
    expect(stored).toEqual({ snapshotHash: composition.snapshotHash, owners: composition.owners,
      pairsSha256: hashOf(composition.pairs) });
    expect(saved.approval).toEqual(f.checked.binding);
    expect(await f.prepare()).toMatchObject({ approval: f.active.allocation.approval });
  });

  it("still checks an older reservation with full approved pairs", async () => {
    const f = await reservationFixture();
    f.active.allocation.approval = f.checked.binding;
    await expect(f.prepare()).resolves.toMatchObject({ approval: f.checked.binding });
  });

  it.each(["inline", "referenced"] as const)("refuses an allocator retry that changes the %s approval representation", async (form) => {
    const f = await reservationFixture();
    const inline = f.checked.binding;
    const referenced = f.active.allocation.approval!;
    const [first, other] = form === "inline" ? [inline, referenced] : [referenced, inline];
    const store = memoryPublishStore({ children: [{ id: keys.childId, parentId: PARENT }], testParents: [PARENT] });
    const reserve = (approval: typeof first) => store.allocate({
      ...f.active, allocation: { ...f.active.allocation, approval },
    });

    await expect(reserve(first)).resolves.toMatchObject({ status: "allocated", workbookNumber: 1 });
    await expect(reserve(other)).resolves.toEqual({ status: "refused", reason: APPROVAL_MISMATCH });
    await expect(reserve(first)).resolves.toMatchObject({ status: "existing", workbookNumber: 1 });
    expect(store.tables.allocations).toHaveLength(1);
  });

  it.each(["wrong pairs reference", "missing immutable input", "tampered immutable input"])(
    "does not bind, render, file or publish a reservation with %s", async (problem) => {
      const f = await reservationFixture();
      if (problem === "wrong pairs reference") {
        const composition = f.active.allocation.approval!.composition!;
        if (!("pairsSha256" in composition)) throw Error("expected a compact production allocation");
        composition.pairsSha256 = "0".repeat(64);
      }
      if (problem === "missing immutable input") f.files.get.mockResolvedValue(null);
      if (problem === "tampered immutable input") {
        const saved = JSON.parse(new TextDecoder().decode(f.input));
        saved.approval.composition.pairs[0].front.questions[0].answers = [];
        const changed = new TextEncoder().encode(canonicalJson(saved));
        f.active.allocation.inputDigest = sha256(changed);
        f.files.get.mockResolvedValue(changed);
      }
      const publish = vi.fn();
      const bindFirstBook = vi.fn();
      const renderer = vi.fn();
      const put = vi.fn();
      const store = { ...memoryPublishStore({ children: [{ id: keys.childId, parentId: PARENT }], testParents: [PARENT] }),
        ...f.store, publish,
        historyVersion: async () => f.issued.version };
      const deps = { store, files: { ...memoryFiles(), ...f.files, put }, renderer, historyWriter: "compact" as const,
        clock: () => 0, now: () => new Date(0), uuid: () => BOOK, token: () => "", bindFirstBook };
      const started = await resumeApprovedV2Book(deps, f.checked.source, keys);
      expect(started?.status).toMatch(/invalid|failed/);
      await expect(resumeV2Book(deps, { ...keys, secondRequestKey: "unused-second-volume" }, f.checked.request.snapshot)).resolves.toMatchObject({ status: "invalid" });
      await expect(f.prepare()).resolves.toBeNull();
      expect(put).not.toHaveBeenCalled();
      expect(bindFirstBook).not.toHaveBeenCalled();
      expect(renderer).not.toHaveBeenCalled();
      expect(publish).not.toHaveBeenCalled();
    });

  it.each(["missing", "wrong reference", "invalid digest"] as const)(
    "refuses an approved completion before calling its SQL fence when input is %s", async problem => {
      const f = await reservationFixture();
      const confirmApproved = vi.fn();
      const bindFirstBook = vi.fn();
      const world = memoryPublishStore({ children: [{ id: keys.childId, parentId: PARENT }], testParents: [PARENT] });
      const store = { ...world, ...f.store, confirmApproved,
        findByInputHash: async () => ({ workbookId: BOOK, printedRevision: "synthetic-version" }) };
      const deps = { store, files: { ...memoryFiles(), ...f.files }, historyWriter: "compact" as const,
        renderer: vi.fn(), clock: () => 0, now: () => new Date(0), uuid: () => BOOK, token: () => "", bindFirstBook };
      if (problem === "missing") f.files.get.mockResolvedValue(null);
      if (problem === "invalid digest") f.files.get.mockResolvedValue(new TextEncoder().encode("{}"));
      if (problem === "wrong reference") {
        const composition = f.active.allocation.approval!.composition!;
        if (!("pairsSha256" in composition)) throw Error("expected a compact production allocation");
        composition.pairsSha256 = "0".repeat(64);
      }
      const result = await resumeApprovedV2Book(deps, f.checked.source, keys);
      expect(result?.status).toMatch(/invalid|refused/);
      expect(confirmApproved).not.toHaveBeenCalled();
      expect(bindFirstBook).not.toHaveBeenCalled();
      expect(deps.renderer).not.toHaveBeenCalled();
    },
  );

  it.each(["approve-plan", "authorize-issue", "freeze", "approve-supplement"])("denies when the %s grant is gone", async action => {
    const f = await reservationFixture();
    const activeGrant = f.records.hasGrant.getMockImplementation()!;
    f.records.hasGrant.mockImplementation(async (id, actor, scope) => scope.action !== action && activeGrant(id, actor, scope));
    await expect(f.prepare()).resolves.toBeNull();
    expect(f.store.findAllocation).not.toHaveBeenCalled();
  });

  it("requires a current independent freeze even for a plan with no selected supplements", async () => {
    const f = authorityFixture();
    f.plan.record = { ...f.approval };
    delete f.plan.record.exact;
    f.issue.approvalDigest = hashOf(f.plan.record);
    f.grants[0] = hashOf(["plan-grant", OWNER, { ...keys, action: "approve-plan", approvalDigest: f.issue.approvalDigest }]);
    f.grants[1] = hashOf(["issue-grant", ISSUER, { ...keys, action: "authorize-issue", approvalDigest: f.issue.approvalDigest }]);
    f.freeze.owners = {};
    await expect(f.read()).resolves.toMatchObject({ binding: { issue: { id: f.issue.id } } });
    f.freeze.withdrawn_at = "2026-01-02T00:02:00Z";
    await expect(f.read()).resolves.toBeNull();
  });

  type ReservedFixture = Awaited<ReturnType<typeof reservationFixture>>;
  const refusals: [string, (f: ReservedFixture) => void][] = [
    ["no current plan", f => { f.records.plan.mockResolvedValue(null); }],
    ["a withdrawn plan", f => { f.plan.withdrawnAt = "2026-01-02T00:02:00Z"; }],
    ["no current issue", f => { f.records.issue.mockResolvedValue(null); }],
    ["a withdrawn issue", f => { f.issue.status = "withdrawn"; }],
    ["a replacement issue for the same digest", f => { f.issue.id = "replacement-issue"; }],
    ["a substituted issue grant", f => { f.issue.grantId = "plan-grant"; }],
    ["a changed approval digest", f => { f.issue.approvalDigest = hashOf("another plan"); }],
    ["no current freeze", f => { f.records.freeze.mockResolvedValue(null); }],
    ["a stale level read", f => { f.rows.version = "2026-01-02T00:00:00.000000Z"; }],
    ["a label as freeze executor", f => { f.freeze.frozen_by = f.meta.frozen_by; }],
    ["a later hold on the same revision", f => { f.bank.tables.reviews.push({ ...f.review, id: f.review.id + 1, decision: "changes_requested" }); }],
    ["a changed frozen manifest", f => { f.meta.manifest_hash = hashOf("another manifest"); }],
    ["another child", f => { f.active.childId = ADMIN; }],
    ["another family", f => { f.active.parentId = ADMIN; }],
    ["another request", f => { f.active.requestKey = "another-key"; }],
    ["a later book", f => { f.active.workbookNumber = 2; }],
    ["a different storage path", f => { f.active.inputPath += ".other"; }],
    ["missing bytes", f => { f.files.get.mockResolvedValue(null); }],
    ["extra bytes", f => { f.files.get.mockResolvedValue(new Uint8Array([...f.input, 10])); }],
    ["a recomputed digest on altered bytes", f => {
      const altered = { ...JSON.parse(new TextDecoder().decode(f.input)), format: 2 };
      const bytes = new TextEncoder().encode(canonicalJson(altered));
      f.active.allocation.inputDigest = sha256(bytes);
      f.files.get.mockResolvedValue(bytes);
    }],
    ["an unrelated engine input hash at the corresponding path", f => {
      f.active.inputHash = hashOf("another engine input");
      f.active.inputPath = `${PARENT}/${BOOK}/${f.active.inputHash}.json`;
    }],
    ["a changed allocation envelope", f => { f.active.allocation.days.reverse(); }],
    ["a changed issued-history version", f => { f.issued.version = hashOf("other history"); }],
  ];
  it.each(refusals)("refuses a binding for %s", async (_name, change) => {
    const f = await reservationFixture();
    change(f);
    await expect(f.prepare()).resolves.toBeNull();
  });

  it("denies an absent provider and propagates authority errors before looking for a reservation", async () => {
    const f = await reservationFixture();
    const deps = { bank: f.bank, store: f.store, files: f.files };
    await expect(prepareFirstBookIssueBinding(deps, keys)).resolves.toBeNull();
    f.records.issue.mockRejectedValue(new Error("synthetic authority outage"));
    await expect(f.prepare()).rejects.toThrow("synthetic authority outage");
    expect(f.store.findAllocation).not.toHaveBeenCalled();
  });
});

describe("private bind and revoke operations", () => {
  async function operationsFixture() {
    const f = await reservationFixture();
    const calls: string[] = [];
    const query = vi.fn(async (sql: string, args: unknown[] = []) => {
      const answer = (name: string, ...rows: object[]) => {
        calls.push(name);
        return { rows };
      };
      if (sql.startsWith("select workbook_ops.lock_first_book_scope")) return answer("lock", { ok: true });
      if (sql.startsWith("select workbook_ops.first_book_grant_matches")) {
        const [ref, actor, release, child, request, scope] = args;
        if ((scope as { action: string }).action === "bind-issue") {
          return answer("bind grant", { ok: ref === "bind-grant" && actor === ISSUER && release === f.meta.id
            && child === keys.childId && request === keys.requestKey && hashOf(scope) === hashOf({
              ...keys, action: "bind-issue", approvalDigest: f.approvalDigest, issueId: f.issue.id,
            }) });
        }
        return answer("decision grant", { ok: await f.records.hasGrant(ref as string, actor as string,
          scope as Parameters<FirstBookAuthorityRecords["hasGrant"]>[2]) });
      }
      if (sql.includes('release_id as release')) {
        return answer("immutable scope", { release: f.meta.id, digest: f.approvalDigest, issue: f.issue.id });
      }
      if (sql.includes('plan as record')) return answer("plan", { ...f.plan, digest: f.approvalDigest });
      if (sql.includes('issue_id as id')) return answer("issue", f.issue);
      if (sql.includes('level_version <= ')) return answer("freeze", f.freeze);
      if (sql.startsWith("select workbook_ops.bind_first_book_issue")) {
        return answer("bind", { ok: hashOf(args[0]) === hashOf(await f.prepare()) && args[1] === ISSUER && args[2] === "bind-grant" });
      }
      if (sql.startsWith("select workbook_ops.revoke_first_book_grant")) {
        return answer("revoke", { ok: hashOf(args) === hashOf(["issue-grant", ISSUER, "revoke-grant"]) });
      }
      return answer(sql.split(" ")[0]);
    });
    const use = vi.fn(async (work: (db: FirstBookConnection) => Promise<boolean>) =>
      work({ query: query as FirstBookConnection["query"] }));
    const operations = firstBookOperations({ ...f, withConnection: use });
    getUser.mockResolvedValue({ data: { user: { id: ISSUER } }, error: null });
    f.files.get.mockImplementation(async () => {
      calls.push("bytes");
      return f.input;
    });
    return { ...f, calls, use, query, operations };
  }

  it("verifies the current session before opening a transaction", async () => {
    const f = await operationsFixture();
    sessionClient.mockClear();
    getUser.mockResolvedValue({ data: { user: { id: ISSUER } }, error: new Error("session invalid") });
    await expect(f.operations.bind(keys, "bind-grant")).resolves.toBe(false);
    await expect(f.operations.revoke("issue-grant", "revoke-grant")).resolves.toBe(false);
    expect(f.use).not.toHaveBeenCalled();
    expect(sessionClient).toHaveBeenCalledTimes(2);
  });

  it("denies ordinary admins even with the exact reservation and a known grant reference", async () => {
    const f = await operationsFixture();
    getUser.mockResolvedValue({ data: { user: { id: ADMIN } }, error: null });
    await expect(f.operations.bind(keys, "bind-grant")).resolves.toBe(false);
    expect(f.calls).toEqual(["begin", "set", "immutable scope", "lock", "bind grant", "rollback"]);
  });

  it("locks before reading current decisions and saved bytes, then binds with the verified actor", async () => {
    const f = await operationsFixture();
    await expect(f.operations.bind(keys, "bind-grant")).resolves.toBe(true);
    expect(f.calls.indexOf("lock")).toBeLessThan(f.calls.indexOf("plan"));
    expect(f.calls.indexOf("freeze")).toBeLessThan(f.calls.indexOf("bytes"));
    expect(f.calls.indexOf("bytes")).toBeLessThan(f.calls.indexOf("bind"));
    expect(f.calls.at(-1)).toBe("commit");
    expect(f.query.mock.calls[1]?.[0]).toContain("set local idle_in_transaction_session_timeout = '15s'");
  });

  it("rolls back changed saved bytes and commits only a separately scoped revocation", async () => {
    const f = await operationsFixture();
    f.files.get.mockResolvedValue(Buffer.from("changed input"));
    await expect(f.operations.bind(keys, "bind-grant")).resolves.toBe(false);
    expect(f.calls).not.toContain("bind");
    expect(f.calls.at(-1)).toBe("rollback");
    await expect(f.operations.revoke("issue-grant", "bind-grant")).resolves.toBe(false);
    await expect(f.operations.revoke("issue-grant", "revoke-grant")).resolves.toBe(true);
    expect(f.calls.slice(-4)).toEqual(["begin", "set", "revoke", "commit"]);
  });

  it("checks the verified session, scoped evidence and staged bytes before calling the publisher binder", async () => {
    const f = await reservationFixture();
    const { parentId, workbookId, inputHash, inputPath } = f.active;
    const saved = { parentId, workbookId, inputHash, inputPath, inputDigest: sha256(f.input), approval: f.active.allocation.approval! };
    const { approvalDigest, issue, plan, freeze } = f;
    const grants = [
      { id: plan.grantId, actor: OWNER, scope: { ...keys, action: "approve-plan", approvalDigest } },
      { id: issue.grantId, actor: ISSUER, scope: { ...keys, action: "authorize-issue", approvalDigest } },
      { id: freeze.gate_id, actor: freeze.frozen_by, scope: {
        action: "freeze", release: f.approval.release, levelId, levelVersion: freeze.level_version,
      } },
      { id: freeze.owners[sheetId].grantId, actor: OWNER, scope: { action: "approve-supplement", levelId, sheetId } },
    ];
    const write = vi.fn(async () => ({ rows: [{ ok: true }] }));
    const publish = vi.fn();
    const release = vi.fn();
    const primaryPublisher = vi.fn(() => true);
    const scopeEvidence = vi.fn((): { plan: typeof plan; issue: typeof issue; freeze: typeof freeze; grants: typeof grants } | null =>
      ({ plan, issue, freeze, grants }));
    const settings = "set local lock_timeout = '5s'; set local statement_timeout = '15s'; set local idle_in_transaction_session_timeout = '60s'";
    const query = vi.fn(async (sql: string, args?: unknown[]) => {
      if (["begin isolation level read committed", settings, "commit", "rollback"].includes(sql)) return { rows: [] };
      if (sql.startsWith("select session_user = 'workbook_first_book_publisher'")) {
        expect(sql).toContain("current_user = session_user");
        expect(sql).toContain("not pg_catalog.pg_is_in_recovery()");
        expect(sql).toContain("pg_catalog.current_setting('transaction_read_only') = 'off'");
        return { rows: [{ ok: primaryPublisher() }] };
      }
      if (sql.includes("open_first_book_for_publisher")) {
        expect(args?.slice(0, 5)).toEqual([keys.childId, keys.requestKey, keys.approvalId, ISSUER, "bind-grant"]);
        return { rows: [{ evidence: scopeEvidence() }] };
      }
      if (sql === "select $1::timestamptz <= $2::timestamptz as ok") return { rows: [{ ok: true }] };
      if (sql.includes("bind_first_book_for_publisher")) return write();
      throw new Error("unexpected publisher SQL: " + sql);
    });
    const pool = { connect: vi.fn(async () => ({ query: query as FirstBookConnection["query"], release })) };
    const store = { ...f.store, publish };
    const bind = firstBookPublisher({ bank: f.bank, store, files: f.files, pool }, "bind-grant");
    sessionClient.mockClear();
    getUser.mockResolvedValue({ data: { user: null }, error: null });
    await expect(bind(keys, saved)).resolves.toBe(false);
    expect(sessionClient).toHaveBeenCalledOnce();
    expect(pool.connect).not.toHaveBeenCalled();

    getUser.mockResolvedValue({ data: { user: { id: ISSUER } }, error: null });
    const sessionCheck = (user: string, current: string, recovery: boolean, readOnly: boolean) =>
      user === "workbook_first_book_publisher" && current === user && !recovery && !readOnly;
    const role = "workbook_first_book_publisher";
    for (const qualified of [
      sessionCheck("owner", "owner", false, false),
      sessionCheck(role, "owner", false, false),
      sessionCheck(role, role, true, false),
      sessionCheck(role, role, false, true),
    ]) {
      primaryPublisher.mockReturnValueOnce(qualified);
      await expect(bind(keys, saved)).resolves.toBe(false);
    }
    expect(scopeEvidence).not.toHaveBeenCalled();
    scopeEvidence.mockReturnValueOnce(null);
    await expect(bind(keys, saved)).resolves.toBe(false);
    expect(write).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    query.mockClear();

    for (const wrong of [
      { ...saved, inputDigest: hashOf("other bytes") },
      { ...saved, workbookId: ADMIN },
      { ...saved, approval: f.checked.binding },
      { ...saved, approval: { ...saved.approval, digest: hashOf("other plan") } },
    ]) await expect(bind(keys, wrong)).resolves.toBe(false);
    expect(write).not.toHaveBeenCalled();
    expect(query.mock.lastCall?.[0]).toBe("rollback");

    await expect(bind(keys, saved)).resolves.toBe(true);
    expect(write).toHaveBeenCalledTimes(1);
    expect(query.mock.lastCall?.[0]).toBe("commit");
    expect(release).toHaveBeenLastCalledWith(false);
    write.mockResolvedValueOnce({ rows: [{ ok: false }] });
    await expect(bind(keys, saved)).resolves.toBe(false);
    expect(query.mock.lastCall?.[0]).toBe("rollback");

    const transactions = query.mock.calls.map(([sql]) => sql).filter(sql =>
      sql.startsWith("begin") || sql.startsWith("set local") || sql === "commit" || sql === "rollback");
    expect(transactions).toEqual(["rollback", "rollback", "rollback", "rollback", "commit", "rollback"].flatMap(end =>
      ["begin isolation level read committed", settings, end]));
  });

  it("takes the publisher actor from the explicit authenticated session", async () => {
    const f = await reservationFixture();
    const { parentId, workbookId, inputHash, inputPath } = f.active;
    const saved = { parentId, workbookId, inputHash, inputPath, inputDigest: sha256(f.input), approval: f.checked.binding };
    const operator = {
      session: {
        auth: { getUser: vi.fn(async () => ({ data: { user: { id: ISSUER } }, error: null })) },
        rpc: vi.fn(async () => ({ data: true, error: null })),
      },
      matchesDesignatedActor: (actor: string) => actor === ISSUER,
    };
    const query = vi.fn(async (sql: string, _args?: unknown[]) =>
      sql.includes("open_first_book_for_publisher") ? { rows: [{ evidence: null }] } : { rows: [{ ok: true }] });
    const pool = { connect: vi.fn(async () => ({ query: query as FirstBookConnection["query"], release: vi.fn() })) };
    sessionClient.mockClear();
    const bind = firstBookPublisher({ ...f, pool }, "bind-grant", operator);
    await expect(verifiedFirstBookPublisherActor(operator)).resolves.toBe(ISSUER);
    await expect(bind(keys, saved)).resolves.toBe(false);
    expect(operator.session.rpc).toHaveBeenCalledWith("is_admin");
    expect(sessionClient).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledWith(expect.stringContaining("open_first_book_for_publisher"),
      [keys.childId, keys.requestKey, keys.approvalId, ISSUER, "bind-grant", saved]);
    expect(query).toHaveBeenLastCalledWith("rollback");
  });

  it.each([
    { name: "getUser error", actor: ISSUER, authError: { status: 500 }, admin: true },
    { name: "no user", actor: null, authError: null, admin: true },
    { name: "expired token", actor: null, authError: { status: 401, code: "session_expired" }, admin: true },
    { name: "invalid token", actor: null, authError: { status: 401, code: "bad_jwt" }, admin: true },
    { name: "verified non-admin", actor: ISSUER, authError: null, admin: false },
    { name: "verified admin outside the designated account", actor: ADMIN, authError: null, admin: true },
  ])("refuses $name before accessing the job or publisher", async ({ actor, authError, admin }) => {
    const f = await reservationFixture();
    const { parentId, workbookId, inputHash, inputPath } = f.active;
    const saved = { parentId, workbookId, inputHash, inputPath, inputDigest: sha256(f.input), approval: f.checked.binding };
    const operator = {
      session: {
        auth: { getUser: async () => ({ data: { user: actor ? { id: actor } : null }, error: authError }) },
        rpc: async () => ({ data: admin, error: null }),
      },
      matchesDesignatedActor: (id: string) => id === ISSUER,
    };
    const read = vi.spyOn(f.bank, "readLevel");
    const reserve = vi.fn();
    const publish = vi.fn();
    const pool = { connect: vi.fn() };
    const store = { ...f.store, allocate: reserve, publish };
    const bind = firstBookPublisher({ ...f, store, pool }, "bind-grant", operator);
    sessionClient.mockClear();
    await expect(verifiedFirstBookPublisherActor(operator)).resolves.toBeNull();
    await expect(bind(keys, saved)).resolves.toBe(false);
    expect(sessionClient).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(pool.connect).not.toHaveBeenCalled();
    expect(reserve).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });
});
