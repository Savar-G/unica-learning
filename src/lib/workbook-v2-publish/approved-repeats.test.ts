import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { memoryBankStore } from "@/lib/workbook-v2-bank/memory-store";
import { hashOf, manifestHash, snapshotItems } from "@/lib/workbook-v2-bank/snapshot-items";
import { historyItems, historyKey } from "@/lib/workbook-v2/build/book-history";
import { planBook } from "@/lib/workbook-v2/build/build-book";
import { printedRepeatDigest } from "@/lib/workbook-v2/checks/earlier-sheet-repeats";
import { ENGINE_VERSION } from "@/lib/workbook-v2/contract";
import { factMul } from "@/lib/workbook-v2/shapes/facts";
import { fakeRenderer } from "@/lib/workbook-v2/testing/fake-renderer";
import { mulColumn } from "@/lib/workbook-v2/shapes/mul-column";
import { compileApprovedComposition, type ApprovedComposition } from "./approved-composition";
import { APPROVAL_MISMATCH, ISSUE_AUTHORITY_REQUIRED, REPEAT_APPROVAL_MISMATCH, exactApprovalDigest, repeatApprovalDigest, type ApprovedBookSource } from "./approved-request";
import { firstBookDecisionSource, type FirstBookDecisionStore } from "./first-book-decisions-server";
import { createBugFixture, readBugFixture, runBugFixture } from "./bug-fixture";
import { bookInput } from "./input";
import { publishApprovedV2Book, publishV2Book, resumeApprovedV2Book } from "./job";
import { CHILD, PARENT, SECOND_CHILD, approvedDeps as deps, memory, stopsBeforeUpload } from "./publish.fixtures";

vi.mock("server-only", () => ({}));

function fixture(kind: "space" | "listed" | "ordered" | "required-listed" | "stored" = "space", reversed = false) {
  const listed = kind !== "space";
  const perSide = kind === "ordered" ? 2 : 1;
  const keys = { approvalId: "repeat-approval", childId: SECOND_CHILD, requestKey: "repeat-fixture" };
  const limits = {
    digits: { min: 2, max: 2 }, a: { min: 10, max: 49 }, b: { min: 2, max: 4 },
    carries: { min: 0, max: 1 }, carryIntoTens: { min: 0, max: 8 }, carryIntoHundreds: { min: 0, max: 0 },
    carryIntoThousands: { min: 0, max: 0 }, product: { min: 20, max: 196 }, zeroInProduct: "allowed", wholeTens: "allowed",
  };
  const facts = { tables: [2, 3], second: { min: 1, max: 9 }, result: { min: 0, max: 100 }, order: kind === "ordered" ? "up" : "mixed" };
  const side = (id: string, sheetId: string) => ({ instruction: "Multiply.", template: listed ? "facts-2x10" : "columns-2x4",
    ...(kind === "stored" && { setQuestions: [{ rowId: id, question: { a: id === "front" ? 2 : 3, b: 2 } }] }),
    rows: [{ id, shape: listed ? "fact.mul" : "mul.column", items: perSide, limits: kind === "required-listed" && sheetId === "second"
      ? { ...facts, tables: id === "front" ? [2] : [3], second: { min: 2, max: id === "front" ? 2 : 3 } }
      : kind === "ordered" && id === "back" ? { ...facts, tables: [3], second: { min: 4, max: 9 } }
      : listed ? facts : limits }] });
  const sheetIds = ["first", "second"];
  const snapshot = {
    format: 1, id: "repeat-source", level: { id: "test-level", name: "5", contentRules: "source-content-v1" },
    topics: [{ id: "multiply", code: "5-1", title: "Multiplying", sheets: sheetIds }],
    sheets: sheetIds.map((id, i) => ({ id, firstPage: 2 * i + 1, front: side("front", id), back: side("back", id) })),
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
  const pin = (sheetId: string, faceId: string, a: number) => ({
    sheetId, faceId, questions: Array.from({ length: perSide }, (_, i) => {
      const b = kind === "ordered" && faceId === "back" ? 4 : 2;
      const question = listed ? { a: a - 10, b: b + (reversed ? perSide - 1 - i : i) } : { a, b: 2 };
      return { rowId: faceId, question, answers: (listed ? factMul : mulColumn).answer(question).parts };
    }),
  });
  const faces: ApprovedComposition = {
    owners: [], pairs: sheetIds.map(sheetId => ({ id: sheetId, front: pin(sheetId, "front", 12), back: pin(sheetId, "back", 13) })),
  };
  const exact = { faces, digest: exactApprovalDigest(plan, release, faces) };
  const request = { ...plan, snapshot };
  const compiled = compileApprovedComposition(request, release.contentHash, faces, []);
  if (!compiled.ok) throw new Error(compiled.problem);
  const syntheticBook = bookInput(compiled.request, CHILD, Array.from({ length: 4 }, (_, i) => String(i).repeat(24)), undefined, undefined, compiled.composition);
  const printed = planBook({ snapshot: compiled.request.snapshot, book: syntheticBook }, undefined, undefined, { legacyContent: true });
  if (!printed.ok) throw new Error(printed.problems.join("\n"));
  const occurrences = printed.items.slice(perSide * 2).map((item, i) => {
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
  it.each(["listed", "ordered"] as const)("uses exact grants for %s questions and refuses every ungranted seen choice", async kind => {
    const { source, keys, approval, grant } = fixture(kind);
    const reseal = (occurrences: typeof grant.occurrences) => {
      approval.repeatApproval = { digest: repeatApprovalDigest(keys.approvalId, approval.approvedBy, approval.exact!.digest, occurrences), occurrences };
    };
    const rejected = memory();
    reseal(grant.occurrences.slice(0, -1));
    await expect(publishApprovedV2Book(deps(rejected.store, rejected.files), source, keys))
      .resolves.toMatchObject({ status: "invalid", problems: expect.arrayContaining([expect.stringContaining("repeats an exercise")]) });
    expect(rejected.store.tables.allocations).toHaveLength(0);

    const accepted = memory();
    approval.repeatApproval = grant;
    await expect(publishApprovedV2Book(deps(accepted.store, accepted.files), source, keys)).resolves.toMatchObject({ status: "published" });
  });

  it("issues and resumes a stored-question book only with its ordered, exact earlier-sheet grants", async () => {
    const { source, keys, approval, grant } = fixture("stored");
    const [first, second] = grant.occurrences;
    for (const occurrences of [
      [first],
      [second, first],
      [{ ...first, predecessorId: second.predecessorId, predecessorDigest: second.predecessorDigest }, second],
      [{ ...first, itemDigest: second.itemDigest }, second],
      [...grant.occurrences, { ...first, itemId: first.predecessorId, predecessorId: first.itemId }],
    ]) {
      approval.repeatApproval = {
        digest: repeatApprovalDigest(keys.approvalId, approval.approvedBy, approval.exact!.digest, occurrences), occurrences,
      };
      const rejected = memory();
      const job = deps(rejected.store, rejected.files);
      await expect(publishApprovedV2Book(job, source, keys)).resolves.toMatchObject({ status: "invalid" });
      expect(rejected.store.tables.allocations).toHaveLength(0);
      expect(rejected.files.files.size).toBe(0);
      expect(job.opened()).toBe(0);
    }

    approval.repeatApproval = grant;
    const accepted = memory();
    const interrupted = new Error("synthetic pause after saving input");
    await expect(publishApprovedV2Book(deps(accepted.store, stopsBeforeUpload(accepted.files, interrupted)), source, keys))
      .rejects.toBe(interrupted);
    const [allocation] = accepted.store.tables.allocations;
    const saved = await accepted.files.get(allocation.inputPath);
    await expect(resumeApprovedV2Book(deps(accepted.store, accepted.files), source, keys)).resolves.toMatchObject({ status: "published" });
    expect(await accepted.files.get(allocation.inputPath)).toEqual(saved);
    expect(accepted.store.tables.allocations).toEqual([allocation]);
  });

  it("refuses ungranted B when only a required A has a grant", async () => {
    const { source, keys, approval, grant } = fixture("required-listed");
    const [requiredA, avoidableB] = grant.occurrences;
    const publish = (occurrences: typeof grant.occurrences) => {
      approval.repeatApproval = {
        digest: repeatApprovalDigest(keys.approvalId, approval.approvedBy, approval.exact!.digest, occurrences), occurrences,
      };
      const world = memory();
      return { result: publishApprovedV2Book(deps(world.store, world.files), source, keys), store: world.store };
    };
    const ungranted = publish([requiredA]);
    await expect(ungranted.result).resolves.toMatchObject({
      status: "invalid", problems: expect.arrayContaining([expect.stringContaining("repeats an exercise")]),
    });
    expect(ungranted.store.tables.allocations).toHaveLength(0);

    await expect(publish([avoidableB]).result).resolves.toMatchObject({ status: "invalid" });
    await expect(publish([requiredA, avoidableB]).result).resolves.toMatchObject({ status: "published" });
  });

  it.each(["request", "release", "ordered pins", "predecessor", "another book"] as const)(
    "refuses reuse with a different %s before allocation", async mismatch => {
      const { source, authority, keys, approval, grant } = fixture("listed");
      const world = memory();
      const amended = { ...keys };
      const expected = {
        request: APPROVAL_MISMATCH,
        release: "the pinned approved workbook input is unavailable",
        "ordered pins": "the approved exact face order or question pins changed",
        predecessor: "repeats an exercise",
        "another book": REPEAT_APPROVAL_MISMATCH,
      }[mismatch];
      if (mismatch === "request") amended.requestKey = "different-request";
      if (mismatch === "release") approval.release = { ...approval.release, version: approval.release.version + 1 };
      if (mismatch === "ordered pins") approval.exact!.faces.pairs.reverse();
      if (mismatch === "predecessor") {
        const [first, other] = grant.occurrences;
        const occurrences = [{ ...first, predecessorId: other.predecessorId, predecessorDigest: other.predecessorDigest }, other];
        approval.repeatApproval = { digest: repeatApprovalDigest(keys.approvalId, approval.approvedBy, approval.exact!.digest, occurrences), occurrences };
      }
      if (mismatch === "another book") {
        amended.childId = CHILD;
        approval.plan = { ...approval.plan, childId: CHILD };
        const faces = approval.exact!.faces;
        approval.exact = { faces, digest: exactApprovalDigest(approval.plan, approval.release, faces) };
        authority.issue = async () => ({ ...amended, id: "other-book-issue", authorizedBy: CHILD, approvalDigest: hashOf(approval), status: "authorized" });
      }
      await expect(publishApprovedV2Book(deps(world.store, world.files), source, amended)).resolves.toMatchObject({
        status: "invalid", problems: expect.arrayContaining([expect.stringContaining(expected)]),
      });
      expect(world.store.tables.allocations).toHaveLength(0);
      expect(world.files.files.size).toBe(0);
    });

  it("still refuses pins that are not a legal ordered run", async () => {
    const { source, keys } = fixture("ordered", true);
    const world = memory();
    await expect(publishApprovedV2Book(deps(world.store, world.files), source, keys)).resolves.toMatchObject({
      status: "invalid", problems: expect.arrayContaining([expect.stringContaining("prints no run of the table")]),
    });
    expect(world.store.tables.allocations).toHaveLength(0);
  });

  it("retains exact repeat grants in a saved bug fixture round trip", async () => {
    const { source, keys, grant } = fixture();
    const world = memory();
    await expect(publishApprovedV2Book(deps(world.store, world.files), source, keys)).resolves.toMatchObject({ status: "published" });
    const [allocation] = world.store.tables.allocations;
    const saved = await world.files.get(allocation.inputPath);
    const outDir = mkdtempSync(join(tmpdir(), "repeat-bug-fixture-"));
    try {
      const renderer = fakeRenderer();
      const made = await createBugFixture({
        name: "repeat-grant-fixture", failure: "Synthetic page label does not print.", renderer: "fake",
        input: JSON.parse(new TextDecoder().decode(saved!)), outDir,
        expect: { kind: "page-text", page: 1, text: "Synthetic missing label", present: true },
      }, renderer);
      const fixture = readBugFixture(JSON.parse(readFileSync(made.file, "utf8")));
      if (typeof fixture === "string") throw new Error(fixture);
      expect(fixture.input.approval?.repeatApproval).toEqual(grant);
      await expect(runBugFixture({ ...fixture, expect: { kind: "builds" } }, renderer)).resolves.toMatchObject({ ok: true });
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  });

  it("uses the same saved bytes on cold retry and refuses resealed changes and withdrawn authority", async () => {
    const { source, authority, keys, approval, grant } = fixture();
    const first = memory();
    const stop = new Error("synthetic pause after saving input");
    await expect(publishApprovedV2Book(deps(first.store, stopsBeforeUpload(first.files, stop)), source, keys)).rejects.toBe(stop);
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
    await expect(resumeApprovedV2Book(retry, source, keys))
      .resolves.toMatchObject({ status: "failed", problems: ["the saved input does not match its allocation"] });
    expect(cold.files.files.size).toBe(0);
    expect(publish).not.toHaveBeenCalled();

    await cold.files.put({ path: allocation.inputPath, contentType: "application/json", bytes: saved! });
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
        expect.stringContaining("repeats an exercise"),
      ]) });
    }
    expect(world.store.tables.allocations).toHaveLength(0);
    expect(job.opened()).toBe(0);
  });
});
