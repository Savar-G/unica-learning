import { describe, expect, it } from "vitest";
import { memoryBankStore } from "@/lib/workbook-v2-bank/memory-store";
import { manifestHash, snapshotItems } from "@/lib/workbook-v2-bank/snapshot-items";
import { approvedBookSource } from "./approved-source";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { divFact } from "@/lib/workbook-v2/shapes/div-fact";
import { exactApprovalDigest, APPROVAL_MISMATCH, type ApprovedBookSource } from "./approved-request";
import type { ApprovedComposition } from "./approved-composition";
import { publishApprovedV2Book, resumeApprovedV2Book } from "./job";
import { hasNativeProof } from "./native-layout";
import { PARENT, SECOND_CHILD, approvedDeps as deps, fakeSupabase, memory } from "./publish.fixtures";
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
  const exact = { faces, digest: exactApprovalDigest(plan, release, faces) };
  const approval = { id: "synthetic-composition", approvedBy: "11111111-1111-4111-8111-111111111111", release, plan, exact };
  const frozen = { ...release, scope: "full" as const, snapshot, ownerApprovals: [ownerApproval] };
  const source: ApprovedBookSource = {
    approval: async () => approval,
    issue: async (_keys, approvalDigest) => ({ id: "synthetic-issue", authorizedBy: "22222222-2222-4222-8222-222222222222", approvalDigest }),
    release: async () => frozen,
  };
  const keys = { childId: SECOND_CHILD, requestKey: plan.requestKey, approvalId: approval.id };
  return { source, approval, frozen, keys, seal: () => { exact.digest = exactApprovalDigest(plan, release, faces); } };
}

describe("trusted exact workbook composition", () => {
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

  it("verifies the original inline approval and rejects a changed non-native input digest", async () => {
    const { source, keys } = request();
    const { db, memory } = fakeSupabase();
    const store = v2PublishStore(db);
    await expect(publishApprovedV2Book(deps(store, v2Files(db)), source, keys)).resolves.toMatchObject({ status: "published" });

    const [reservation] = memory.store.tables.allocations;
    const file = memory.files.files.get(reservation.inputPath)!;
    const saved = parseSavedBook(file.bytes);
    if (!saved || typeof saved === "string" || !saved.approval?.composition) throw new Error("the saved composition is missing");
    const { id, approvedBy, release, digest, issue, composition } = saved.approval;
    const originalApproval = { id, approvedBy, release, digest, issue, composition };
    const originalInput = { format: 1, snapshot: saved.snapshot, book: saved.book, checks: saved.checks, approval: originalApproval };
    expect(reservation.allocation.inputDigest).toBe(hash(originalInput));
    reservation.allocation.approval = originalApproval;
    file.bytes = new TextEncoder().encode(JSON.stringify(originalInput, null, 2));
    expect(hasNativeProof(originalInput.snapshot)).toBe(false);
    await expect(store.history(SECOND_CHILD, PARENT)).resolves.toMatchObject({ history: { latestIssuedBook: 1 } });

    const changedDigest = (digest[0] === "0" ? "1" : "0") + digest.slice(1);
    const changedInput = { ...originalInput, approval: { ...originalApproval, digest: changedDigest } };
    file.bytes = new TextEncoder().encode(canonicalJson(changedInput));
    await expect(store.history(SECOND_CHILD, PARENT)).rejects.toThrow("the saved input and approval do not match the reserved input digest");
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
    const failure = deps(first.store, first.files, { renderer: async () => { throw new Error("synthetic renderer stop"); } });
    await expect(publishApprovedV2Book(failure, source, keys)).rejects.toThrow("synthetic renderer stop");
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
