import { describe, expect, it } from "vitest";
import { memoryBankStore } from "@/lib/workbook-v2-bank/memory-store";
import { manifestHash, snapshotItems } from "@/lib/workbook-v2-bank/snapshot-items";
import { approvedBookSource } from "./approved-source";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { fractionAdd } from "@/lib/workbook-v2/shapes/fraction-add";
import { divFact } from "@/lib/workbook-v2/shapes/div-fact";
import { exactApprovalDigest, APPROVAL_MISMATCH, type ApprovedBookSource } from "./approved-request";
import { compileApprovedComposition, type ApprovedComposition } from "./approved-composition";
import { publishApprovedV2Book, resumeApprovedV2Book } from "./job";
import { PARENT, SECOND_CHILD, approvedDeps as deps, fakeSupabase, memory, stopsBeforeUpload } from "./publish.fixtures";
import { allocationOf } from "./input";
import { historyFold } from "./printed-history";
import { parseSavedBook } from "./saved-approved-input";
import { v2Files, v2PublishStore } from "./supabase-store";

const hash = (value: unknown) => sha256(canonicalJson(value));
const limits = { divisors: [2], quotient: { min: 1, max: 9 }, order: "mixed", form: "line" };
const page = (id: string) => ({
  instruction: "Divide.", template: "facts-2x10", rows: [{ id, shape: "div.fact", items: 1, limits }],
});
const owner = {
  id: "source-sheet", firstPage: 1,
  front: { ...page("regular-front"), supplementalFaces: [
    { id: "continuation-first", ...page("extra-first") },
    { id: "continuation-last", ...page("extra-last") },
  ] },
  back: page("regular-back"),
};
const snapshot = {
  format: 1, id: "synthetic-source", level: { id: "level-5", name: "5" },
  topics: [{ id: "intro", code: "5-1", title: "Dividing", sheets: [owner.id] }], sheets: [owner],
};
const items = snapshotItems(snapshot);
const release = { id: "synthetic-release", name: snapshot.id, contentHash: hash(snapshot), version: 1, manifestHash: manifestHash(items) };
const ownerApproval = { sheetId: owner.id, revision: 3, decisionId: 1, approvedBy: "33333333-3333-4333-8333-333333333333", inputsHash: sha256("approved inputs"), frozenSheetHash: hash(owner) };
const face = (faceId: string, rowId: string, dividend: number) => {
  const question = { dividend, divisor: 2, form: "line", parts: 1 } as const;
  return { sheetId: owner.id, faceId, questions: [{ rowId, question, answers: divFact.answer(question).parts }] };
};

function request() {
  const plan = {
    childId: SECOND_CHILD, requestKey: "composed-book-test", dayPlan: [1, 1], pagesPerDay: 2,
    sheets: ["pair-one", "pair-two"].map((sheetId, i) => ({ sheetId, attempt: 1, startsDay: true, day: i + 1 })),
  };
  const faces: ApprovedComposition = {
    owners: [ownerApproval],
    pairs: [
      { id: "pair-one", front: face("front", "regular-front", 4), back: face("continuation-first", "extra-first", 6) },
      { id: "pair-two", front: face("back", "regular-back", 8), back: face("continuation-last", "extra-last", 10) },
    ],
  };
  return approvedFixture(plan, snapshot, release, faces);
}

function approvedFixture(plan: Parameters<typeof exactApprovalDigest>[0], snapshot: unknown, release: Parameters<typeof exactApprovalDigest>[1], faces: ApprovedComposition) {
  const exact = { faces, digest: exactApprovalDigest(plan, release, faces) };
  const approval = { id: "synthetic-composition", approvedBy: "11111111-1111-4111-8111-111111111111", release, plan, exact };
  const frozen = { ...release, scope: "full" as const, snapshot, ownerApprovals: faces.owners };
  const source: ApprovedBookSource = {
    approval: async () => approval,
    issue: async (_keys, approvalDigest) => ({ id: "synthetic-issue", authorizedBy: "22222222-2222-4222-8222-222222222222", approvalDigest }),
    release: async () => frozen,
  };
  const keys = { childId: SECOND_CHILD, requestKey: plan.requestKey, approvalId: approval.id };
  return { source, approval, frozen, keys, seal: () => { exact.digest = exactApprovalDigest(plan, release, faces); } };
}

function fractionComposition(problem?: "regular" | "supplemental" | "level-cap" | "legacy") {
  const page = (id: string, top: number, bottom: number) => {
    const question = { operands: [{ whole: 0, top: 1, bottom: 2 }, { whole: 0, top, bottom }] } satisfies Parameters<typeof fractionAdd.answer>[0];
    const limits = { left: "fraction", right: "fraction", bottom: { min: 2, max: bottom },
      common: { min: 18, max: 38 }, whole: { min: 1, max: 1 }, relation: "coprime", regroup: "any", reduction: "any", pairs: "any" };
    const pin = { rowId: id, question, answers: fractionAdd.answer(question).parts };
    const body = { instruction: "Add.", template: "book-guided-fractions", rowOrder: "authored",
      rows: [{ id, shape: "frac.add", items: 1, limits }] };
    return { body, pin };
  };
  const opening = problem === "regular" || problem === "supplemental";
  const ownerWithFaces = (id: string, firstPage: number, bottoms: number[], offset: number) => {
    const [front, back, extraOne, extraTwo] = bottoms.map((bottom, i) => page(`${id}-${i}`, offset + i, bottom));
    const owner = { id, firstPage, front: {
      ...front.body, setQuestions: [{ rowId: front.pin.rowId, question: front.pin.question }], supplementalFaces: [
        { id: "extra-one", ...extraOne.body }, { id: "extra-two", ...extraTwo.body },
      ],
    }, back: { ...back.body, setQuestions: [{ rowId: back.pin.rowId, question: back.pin.question }] } };
    const face = (faceId: string, pin: typeof front.pin) => ({ sheetId: id, faceId, questions: [pin] });
    return { owner, front: face("front", front.pin), back: face("back", back.pin),
      extraOne: face("extra-one", extraOne.pin), extraTwo: face("extra-two", extraTwo.pin) };
  };
  const lowFirstPair = opening || problem === "legacy";
  const a = ownerWithFaces("a-sheet", opening ? 181 : 183,
    [lowFirstPair ? 11 : 19, problem === "regular" || !opening ? 19 : 11, problem === "supplemental" || !opening ? 19 : 11, opening ? 11 : 19], 1);
  const b = ownerWithFaces("b-sheet", 185, [19, 19, lowFirstPair ? 11 : 19, 19], 5);
  const sheets = [a.owner, b.owner];
  const level = { id: "level-5", name: "5", contentRules: "source-content-v1", ...(problem === "level-cap" && { maxCommonDenominator: 30 }) };
  const snapshot = { format: 1, id: "synthetic-fraction-source", level,
    topics: [{ id: "fraction-addition", code: "5-10", title: "Adding fractions", sheets: sheets.map(({ id }) => id) }], sheets };
  const release = { id: "synthetic-fraction-release", name: snapshot.id, contentHash: hash(snapshot), version: 1, manifestHash: manifestHash(snapshotItems(snapshot)) };
  const faces: ApprovedComposition = {
    owners: sheets.map(sheet => ({ ...ownerApproval, sheetId: sheet.id, frozenSheetHash: hash(sheet) })),
    pairs: [
      { id: "pair-one", front: a.front, back: b.extraOne },
      { id: "pair-two", front: a.back, back: b.front },
      { id: "pair-three", front: b.back, back: a.extraOne },
      { id: "pair-four", front: b.extraTwo, back: a.extraTwo },
    ],
  };
  const plan = {
    childId: SECOND_CHILD, requestKey: "fraction-composition", dayPlan: [4], pagesPerDay: 8,
    sheets: faces.pairs.map(({ id }, i) => ({ sheetId: id, attempt: 1, startsDay: i === 0, day: 1 })),
  };
  return approvedFixture(plan, snapshot, release, faces);
}

describe("trusted exact workbook composition", () => {
  it("reuses a legacy composed reservation with its original snapshot, input and saved-byte hashes", async () => {
    const { source, keys, approval, frozen } = fractionComposition("legacy");
    const snapshotHash = "76a4dcb70337db5a5160bdf8940ed005888f18eb985ab207035037b32fd8d7c1";
    const legacy = compileApprovedComposition({ ...approval.plan, snapshot: frozen.snapshot },
      approval.release.contentHash, approval.exact.faces, frozen.ownerApprovals, snapshotHash);
    if (!legacy.ok) throw new Error(legacy.problem);

    const world = memory();
    const job = deps(world.store, world.files);
    const digest = hash(approval);
    const issue = await source.issue(keys, digest);
    if (!issue) throw new Error("missing synthetic issue authority");
    const { history, version } = historyFold(keys.childId).finish([]);
    const planned = allocationOf(legacy.request, {
      parentId: PARENT, workbookId: job.uuid(), allocatedAt: job.now().toISOString(),
      qrTokens: Array.from({ length: 8 }, () => job.token()), history, historyVersion: version,
      approval: { id: approval.id, approvedBy: approval.approvedBy, release: approval.release,
        issue: { id: issue.id, authorizedBy: issue.authorizedBy }, digest, composition: legacy.composition },
    });
    if (!planned.ok) throw new Error(planned.problems.join("\n"));
    const { candidate, input } = planned;
    expect(candidate.allocation.snapshotHash).toBe(snapshotHash);
    expect(candidate.inputHash).toBe("284c45db20070e8920a9808c12bb3803aa38b39492a02afe4ab125b123143041");
    expect(sha256(input)).toBe("0d3ada9ae60adbdce30865bfc301bb1fd892ed539a4a448d4ced0dbbb484243d");

    expect(await world.store.allocate(candidate)).toMatchObject({ status: "allocated" });
    expect(await world.files.put({ path: candidate.inputPath, contentType: "application/json", bytes: input })).toBe("stored");
    await expect(publishApprovedV2Book(job, source, keys)).resolves.toMatchObject({
      status: "published", record: { inputHash: candidate.inputHash },
    });
    await expect(resumeApprovedV2Book(job, source, keys)).resolves.toMatchObject({
      status: "existing", record: { inputHash: candidate.inputHash },
    });
    expect(await world.files.get(candidate.inputPath)).toEqual(input);
    expect(world.store.tables.allocations).toHaveLength(1);
  });

  it("issues moved, mixed and supplemental faces using frozen pages 183 and 185", async () => {
    const { source, keys } = fractionComposition();
    const world = memory();
    await expect(publishApprovedV2Book(deps(world.store, world.files), source, keys)).resolves.toMatchObject({
      status: "published", record: { counts: { pages: 8, questions: 8, sheets: 4 } },
    });
    expect(world.store.tables.books[0].payload.itemAnswers.map(item => item.pageNumber)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it.each([["regular", 24], ["supplemental", 24], ["level-cap", 30]] as const)(
    "refuses a moved face above the %s cap", async (problem, cap) => {
      const { source, keys } = fractionComposition(problem);
      const world = memory();
      const job = deps(world.store, world.files);
      await expect(publishApprovedV2Book(job, source, keys)).resolves.toMatchObject({
        status: "invalid", problems: expect.arrayContaining([expect.stringContaining(`least common denominator 38; this workbook caps it at ${cap}`)]),
      });
      expect(world.store.tables.allocations).toHaveLength(0);
      expect(world.files.files.size).toBe(0);
      expect(job.opened()).toBe(0);
    },
  );

  it.each(["memory", "fake Supabase"])("saves the physical order and exact named keys with distinct QR tokens via %s", async (transport) => {
    const { source, keys, approval } = request();
    const fake = transport === "fake Supabase" ? fakeSupabase() : null;
    const world = fake?.memory ?? memory();
    const job = fake ? deps(v2PublishStore(fake.db), v2Files(fake.db)) : deps(world.store, world.files);
    expect(await publishApprovedV2Book(job, source, keys)).toMatchObject({
      status: "published", record: { counts: { pages: 4, questions: 4, sheets: 2, timeLogs: 2 } },
    });
    const [reserved] = world.store.tables.allocations;
    const [{ payload }] = world.store.tables.books;
    const input = await world.files.get(reserved.inputPath);
    if (!input) throw new Error("the workbook has no saved input");
    const saved = parseSavedBook(input);
    if (!saved || typeof saved === "string" || !saved.approval?.composition) throw new Error("the saved composition is missing");
    const { pairs, snapshotHash } = saved.approval.composition;
    expect(pairs).toMatchObject([{ id: expect.stringMatching(/^composed-/) }, { id: expect.stringMatching(/^composed-/) }]);
    expect(reserved.allocation.approval).toMatchObject({
      release, composition: { owners: [ownerApproval], snapshotHash, pairsSha256: hash(pairs) },
    });
    expect(reserved.allocation.approval?.composition).not.toHaveProperty("pairs");
    const expected = approval.exact.faces.pairs.flatMap(pair => [pair.front, pair.back]).map(f => f.questions[0]);
    expect(payload.itemAnswers.map(item => [item.pageNumber, item.rowId, item.params])).toEqual(expected.map((item, i) => [i + 1, item.rowId, item.question]));
    expect(payload.pages.map(p => p.qrToken)).toEqual(reserved.allocation.qrTokens);
    expect(new Set(payload.pages.map(p => p.qrToken)).size).toBe(4);
    expect(payload.timeLogs.map(time => time.pageNumber)).toEqual([1, 3]);
    expect(await publishApprovedV2Book(job, source, keys)).toMatchObject({ status: "existing" });
    expect(job.opened()).toBe(1);
  });

  it("reads the frozen source from stored item hashes and refuses a changed manifest", async () => {
    const { source, keys } = request();
    const bank = memoryBankStore();
    const meta = {
      id: release.id, name: release.name, version: release.version, level_id: snapshot.level.id,
      content_hash: release.contentHash, manifest_hash: release.manifestHash, item_count: items.length,
      min_engine_version: "0", frozen_by: ownerApproval.approvedBy, frozen_at: "2026-01-01T00:00:00.000Z",
    };
    bank.tables.snapshots.set(meta.id, meta);
    bank.tables.snapshotItems.set(meta.id, items);
    const reader = approvedBookSource(bank, { ...source, owners: async () => [ownerApproval] });
    expect(await reader.release(meta.id)).toMatchObject({ ...release, snapshot, ownerApprovals: [ownerApproval] });
    bank.tables.snapshots.set(meta.id, { ...meta, manifest_hash: sha256("changed manifest") });
    const world = memory();
    const job = deps(world.store, world.files);
    expect(await publishApprovedV2Book(job, reader, keys)).toMatchObject({ status: "invalid" });
    expect(world.store.tables.allocations).toHaveLength(0);
    expect(job.opened()).toBe(0);
  });

  it("recovers the exact bytes and QR tokens on a cold retry with the same approval", async () => {
    const { source, keys, frozen } = request();
    const first = memory();
    const failure = deps(first.store, stopsBeforeUpload(first.files, new Error("synthetic upload stop")));
    await expect(publishApprovedV2Book(failure, source, keys)).rejects.toThrow("synthetic upload stop");
    const [allocation] = first.store.tables.allocations;
    const bytes = await first.files.get(allocation.inputPath);
    if (!bytes) throw new Error("the interrupted job did not save its input");
    const cold = memory();
    cold.store.tables.allocations.push(structuredClone(allocation));
    const retry = deps(cold.store, cold.files);
    expect(await resumeApprovedV2Book(retry, { ...source, release: async () => ({ ...frozen, ownerApprovals: [] }) }, keys))
      .toMatchObject({ status: "invalid", problems: [expect.stringContaining("missing frozen-owner approval")] });
    expect(retry.opened()).toBe(0);
    expect(cold.files.files.size).toBe(0);
    await expect(resumeApprovedV2Book(retry, source, keys))
      .resolves.toEqual({ status: "failed", problems: ["the saved input does not match its allocation"] });
    expect(retry.opened()).toBe(0);
    expect(cold.files.files.size).toBe(0);
    expect(cold.store.tables.books).toHaveLength(0);
    expect(await cold.files.put({ path: allocation.inputPath, contentType: "application/json", bytes })).toBe("stored");
    expect(await resumeApprovedV2Book(retry, source, keys)).toMatchObject({ status: "published" });
    expect(await cold.files.get(allocation.inputPath)).toEqual(bytes);
    expect(cold.store.tables.allocations).toEqual([allocation]);
    expect(cold.store.tables.books[0].payload.pages.map(page => page.qrToken)).toEqual(allocation.allocation.qrTokens);
  });

  it("rejects another independently sealed proof on the same key", async () => {
    const { source, keys, approval, seal } = request();
    const world = memory();
    const job = deps(world.store, world.files);
    expect(await publishApprovedV2Book(job, source, keys)).toMatchObject({ status: "published" });
    approval.exact.faces.pairs[0].back = face("continuation-first", "extra-first", 12);
    seal();
    expect(await publishApprovedV2Book(job, source, keys)).toEqual({ status: "invalid", problems: [APPROVAL_MISMATCH] });
    expect(world.store.tables.books).toHaveLength(1);
    expect(job.opened()).toBe(1);
  });

  type Fixture = ReturnType<typeof request>;
  const refusals: [string, (f: Fixture) => void, string][] = [
    ["an unsealed operand change", f => { f.approval.exact.faces.pairs[0].front = face("front", "regular-front", 12); }, "order or question pins changed"],
    ["a proof transferred to another request", f => { f.keys.requestKey = f.approval.plan.requestKey = "different-request"; }, "order or question pins changed"],
    ["a wrong owner hash", f => { f.approval.exact.faces.owners = [{ ...ownerApproval, frozenSheetHash: sha256("other source") }]; f.seal(); }, "frozen-owner approval"],
    ["an unauthenticated owner", f => { f.approval.exact.faces.owners = [{ ...ownerApproval, approvedBy: "display name" }]; f.seal(); }, "exact approval"],
    ["a different recorded owner decision", f => { f.frozen.ownerApprovals = [{ ...ownerApproval, decisionId: 2 }]; }, "frozen-owner approval"],
    ["a stale owner revision", f => { f.frozen.ownerApprovals = [{ ...ownerApproval, revision: 2 }]; }, "frozen-owner approval"],
    ["an omitted owner", f => { f.approval.exact.faces.owners = []; f.seal(); }, "no frozen-owner approval"],
    ["a duplicate face", f => { f.approval.exact.faces.pairs[1].back = f.approval.exact.faces.pairs[0].back; f.seal(); }, "used twice"],
    ["a wrong physical pair order", f => { f.approval.exact.faces.pairs.reverse(); f.seal(); }, "ordered first-book schedule"],
    ["a wrong regular face order", f => {
      const [a, b] = f.approval.exact.faces.pairs;
      [a.front, b.front] = [b.front, a.front];
      f.seal();
    }, "frozen reading order"],
    ["an incorrect answer key", f => { f.approval.exact.faces.pairs[0].back.questions[0].answers = face("continuation-first", "extra-first", 8).questions[0].answers; f.seal(); }, "answer parts do not match"],
    ["an out-of-pool operand", f => {
      f.approval.exact.faces.pairs[0].back.questions[0].question = { dividend: 22, divisor: 2, form: "line", parts: 1 };
      f.seal();
    }, "pin is outside source row"],
  ];

  it.each(refusals)("refuses %s before reserving or opening the renderer", async (_name, alter, problem) => {
    const fixture = request();
    alter(fixture);
    const world = memory();
    const job = deps(world.store, world.files);
    expect(await publishApprovedV2Book(job, fixture.source, fixture.keys)).toMatchObject({ status: "invalid", problems: expect.arrayContaining([expect.stringContaining(problem)]) });
    expect(world.store.tables.allocations).toHaveLength(0);
    expect(world.files.files.size).toBe(0);
    expect(job.opened()).toBe(0);
  });
});
