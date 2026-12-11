import { describe, expect, it, vi } from "vitest";
import { memoryBankStore } from "@/lib/workbook-v2-bank/memory-store";
import { hashOf, manifestHash, snapshotItems } from "@/lib/workbook-v2-bank/snapshot-items";
import { historyItems, historyKey } from "@/lib/workbook-v2/build/book-history";
import { planBook } from "@/lib/workbook-v2/build/build-book";
import { printedRepeatDigest } from "@/lib/workbook-v2/checks/earlier-sheet-repeats";
import { ENGINE_VERSION } from "@/lib/workbook-v2/contract";
import { mulColumn } from "@/lib/workbook-v2/shapes/mul-column";
import { compileApprovedComposition, type ApprovedComposition } from "./approved-composition";
import { APPROVAL_MISMATCH, ISSUE_AUTHORITY_REQUIRED, REPEAT_APPROVAL_MISMATCH, exactApprovalDigest, repeatApprovalDigest, type ApprovedBookSource } from "./approved-request";
import { firstBookDecisionSource, type FirstBookDecisionStore } from "./first-book-decisions-server";
import { bookInput } from "./input";
import { publishApprovedV2Book, publishV2Book, resumeApprovedV2Book } from "./job";
import { CHILD, PARENT, SECOND_CHILD, deps, memory } from "./publish.fixtures";

vi.mock("server-only", () => ({}));

function fixture() {
  const keys = { approvalId: "repeat-approval", childId: SECOND_CHILD, requestKey: "repeat-fixture" };
  const limits = {
    digits: { min: 2, max: 2 }, a: { min: 10, max: 49 }, b: { min: 2, max: 4 },
    carries: { min: 0, max: 1 }, carryIntoTens: { min: 0, max: 8 }, carryIntoHundreds: { min: 0, max: 0 },
    carryIntoThousands: { min: 0, max: 0 }, product: { min: 20, max: 196 }, zeroInProduct: "allowed", wholeTens: "allowed",
  };
  const side = (id: string) => ({ instruction: "Multiply.", template: "columns-2x4", rows: [{ id, shape: "mul.column", items: 1, limits }] });
  const sheetIds = ["first", "second"];
  const snapshot = {
    format: 1, id: "repeat-source", level: { id: "test-level", name: "5" },
    topics: [{ id: "multiply", code: "5-1", title: "Multiplying", sheets: sheetIds }],
    sheets: sheetIds.map((id, i) => ({ id, firstPage: 2 * i + 1, front: side("front"), back: side("back") })),
  };
  const items = snapshotItems(snapshot);
  const release = { id: "repeat-release", name: snapshot.id, contentHash: hashOf(snapshot), version: 1, manifestHash: manifestHash(items) };
  const bank = memoryBankStore();
  bank.tables.snapshots.set(release.id, {
    id: release.id, name: release.name, level_id: snapshot.level.id, version: release.version, scope: "full",
    content_hash: release.contentHash, manifest_hash: release.manifestHash, item_count: items.length,
    min_engine_version: ENGINE_VERSION, frozen_by: "Synthetic", frozen_at: "test-time",
  });
  bank.tables.snapshotItems.set(release.id, items);
  const plan = {
    childId: keys.childId, requestKey: keys.requestKey, pagesPerDay: 4, dayPlan: [2],
    sheets: sheetIds.map((sheetId, i) => ({ sheetId, attempt: 1, startsDay: i === 0, day: 1 })),
  };
  const pin = (sheetId: string, faceId: string, a: number) => {
    const question = { a, b: 2 };
    return { sheetId, faceId, questions: [{ rowId: faceId, question, answers: mulColumn.answer(question).parts }] };
  };
  const faces: ApprovedComposition = {
    owners: [], pairs: sheetIds.map(sheetId => ({ id: sheetId, front: pin(sheetId, "front", 12), back: pin(sheetId, "back", 13) })),
  };
  const exact = { faces, digest: exactApprovalDigest(plan, release, faces) };
  const request = { ...plan, snapshot };
  const compiled = compileApprovedComposition(request, release.contentHash, faces, []);
  if (!compiled.ok) throw new Error(compiled.problem);
  const syntheticBook = bookInput(compiled.request, CHILD, Array.from({ length: 4 }, (_, i) => String(i).repeat(24)), undefined, undefined, compiled.composition);
  const printed = planBook({ snapshot: compiled.request.snapshot, book: syntheticBook });
  if (!printed.ok) throw new Error(printed.problems.join("\n"));
  const occurrences = printed.items.slice(2).map((item, i) => {
    const [identity] = historyItems([item]);
    const predecessor = printed.items[i];
    return {
      itemId: item.id, predecessorId: predecessor.id, key: historyKey(identity.shape, identity.key),
      itemDigest: printedRepeatDigest(item), predecessorDigest: printedRepeatDigest(predecessor),
    };
  });
  const grant = { digest: repeatApprovalDigest(keys.approvalId, PARENT, exact.digest, occurrences), occurrences };
  const approval: NonNullable<Awaited<ReturnType<ApprovedBookSource["approval"]>>> = {
    id: keys.approvalId, approvedBy: PARENT, release, plan, exact, repeatApproval: grant,
  };
  const authority: FirstBookDecisionStore = {
    issue: async () => ({ ...keys, id: "repeat-issue", authorizedBy: CHILD, approvalDigest: hashOf(approval), status: "authorized" }),
    canAuthorizeIssue: async () => true,
    owners: async () => [],
    canApproveSupplement: async () => false,
  };
  const source = firstBookDecisionSource(bank, async () => approval, authority);
  return { source, authority, keys, request, approval, grant };
}

describe("exact earlier-sheet repeat grants", () => {
  it("uses the same saved bytes on cold retry and refuses resealed changes and withdrawn authority", async () => {
    const { source, authority, keys, approval, grant } = fixture();
    const first = memory();
    const stop = new Error("synthetic pause after saving input");
    await expect(publishApprovedV2Book(deps(first.store, first.files, { renderer: async () => { throw stop; } }), source, keys)).rejects.toBe(stop);
    const [allocation] = first.store.tables.allocations;
    const saved = await first.files.get(allocation.inputPath);
    expect(saved).not.toBeNull();

    const cold = memory();
    cold.store.tables.allocations.push(structuredClone(allocation));
    const publish = vi.fn(async () => ({ status: "refused" as const, reason: "synthetic stop at publish boundary" }));
    const retry = deps({ ...cold.store, publish }, cold.files);
    const reordered = [...grant.occurrences].reverse();
    approval.repeatApproval = { occurrences: reordered, digest: repeatApprovalDigest(keys.approvalId, approval.approvedBy, approval.exact!.digest, reordered) };
    await expect(resumeApprovedV2Book(retry, source, keys)).resolves.toMatchObject({ status: "invalid", problems: [APPROVAL_MISMATCH] });
    approval.repeatApproval = grant;
    const issue = authority.issue;
    authority.issue = async () => null;
    await expect(resumeApprovedV2Book(retry, source, keys)).resolves.toMatchObject({ status: "invalid", problems: [ISSUE_AUTHORITY_REQUIRED] });
    authority.issue = issue;
    expect(cold.files.files.size).toBe(0);
    await expect(resumeApprovedV2Book(retry, source, keys)).resolves.toMatchObject({ status: "refused", detail: "synthetic stop at publish boundary" });
    expect(await cold.files.get(allocation.inputPath)).toEqual(saved);
    expect(cold.store.tables.allocations).toHaveLength(1);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(cold.store.tables.books).toHaveLength(0);

    const changedInput = new TextEncoder().encode(new TextDecoder().decode(saved!) + "\n");
    const changedFiles = { ...cold.files, get: async () => changedInput };
    await expect(resumeApprovedV2Book(deps(cold.store, changedFiles), source, keys))
      .resolves.toMatchObject({ status: "failed", problems: ["the saved input does not match its allocation"] });
  });

  it("keeps ordinary requests strict and rejects reused or stale grants before reservation", async () => {
    const { source, authority, keys, request, approval, grant } = fixture();
    const world = memory();
    const job = deps(world.store, world.files);
    const ordinary = { ...request, repeatApproval: grant };
    await expect(publishV2Book(job, ordinary)).resolves.toMatchObject({ status: "invalid" });
    const exact = approval.exact!;
    approval.plan.pagesPerDay = 6;
    approval.exact = { ...exact, digest: exactApprovalDigest(approval.plan, approval.release, exact.faces) };
    await expect(publishApprovedV2Book(job, source, keys)).resolves.toMatchObject({ status: "invalid", problems: [REPEAT_APPROVAL_MISMATCH] });
    approval.plan.pagesPerDay = 4;
    approval.exact = exact;
    const [first, second] = grant.occurrences;
    const reseal = (occurrences: typeof grant.occurrences) => {
      approval.repeatApproval = { digest: repeatApprovalDigest(keys.approvalId, approval.approvedBy, approval.exact!.digest, occurrences), occurrences };
    };
    const issue = authority.issue;
    const originalDecision = await issue(keys);
    authority.issue = async () => originalDecision;
    reseal([first]);
    await expect(publishApprovedV2Book(job, source, keys)).resolves.toMatchObject({ status: "invalid", problems: [ISSUE_AUTHORITY_REQUIRED] });
    authority.issue = issue;
    reseal([first, first]);
    await expect(publishApprovedV2Book(job, source, keys)).resolves.toMatchObject({ status: "invalid", problems: [REPEAT_APPROVAL_MISMATCH] });
    for (const occurrences of [[first], [second, first], [{ ...first, predecessorId: second.predecessorId }, second]]) {
      reseal(occurrences);
      await expect(publishApprovedV2Book(job, source, keys)).resolves.toMatchObject({ status: "invalid", problems: expect.arrayContaining([
        expect.stringContaining("has questions that the child has not seen"),
      ]) });
    }
    expect(world.store.tables.allocations).toHaveLength(0);
    expect(job.opened()).toBe(0);
  });
});
