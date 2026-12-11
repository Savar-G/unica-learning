import { describe, expect, it, vi } from "vitest";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { APPROVAL_MISMATCH, APPROVED_INPUT_UNAVAILABLE, UNTRUSTED_ISSUANCE_FIELDS, ISSUE_AUTHORITY_REQUIRED, FIRST_BOOK_ONLY, type ApprovedBookSource } from "./approved-request";
import { publishApprovedV2Book, publishV2Book, resumeApprovedV2Book, resumeV2Book } from "./job";
import { CHILD, SECOND_CHILD, deps, memory, request } from "./publish.fixtures";

const ordinary = request({ childId: SECOND_CHILD });
const { snapshot, ...plan } = ordinary;
const { childId, requestKey } = plan;
const pin = {
  id: "synthetic-release",
  name: (snapshot as { id: string }).id,
  version: 1,
  contentHash: sha256(canonicalJson(snapshot)),
  manifestHash: sha256("synthetic manifest"),
};
const selections = (id = "synthetic-approval-a") => ({ approvalId: id, childId, requestKey });
const stop = "stop after saving input";

function approvals(): ApprovedBookSource {
  return {
    approval: async (id) => ({ id, approvedBy: "11111111-1111-4111-8111-111111111111", release: pin, plan }),
    issue: async (_keys, approvalDigest) => ({ id: "synthetic-issue", authorizedBy: "22222222-2222-4222-8222-222222222222", approvalDigest }),
    release: async (id) => id === pin.id ? { ...pin, scope: "full", snapshot } : null,
  };
}

describe("approved workbook publication", () => {
  it.each([false, true])("rejects another approval with the same request key (published: %s)", async (published) => {
    const world = memory();
    const source = approvals();
    const initial = deps(world.store, world.files, { ...(published ? {} : { renderer: async () => { throw new Error(stop); } }) });
    const attempt = publishApprovedV2Book(initial, source, selections());
    if (published) expect(await attempt).toMatchObject({ status: "published" });
    else await expect(attempt).rejects.toThrow(stop);
    const [reservation] = world.store.tables.allocations;
    const allocated = vi.spyOn(world.store, "allocate");
    const write = vi.spyOn(world.files, "put");
    const publish = vi.spyOn(world.store, "publish");
    const retry = deps(world.store, world.files);
    expect(await publishApprovedV2Book(retry, source, selections("synthetic-approval-b")))
      .toEqual({ status: "invalid", problems: [APPROVAL_MISMATCH] });
    expect(await publishV2Book(retry, ordinary)).toEqual({ status: "invalid", problems: [APPROVAL_MISMATCH] });
    expect(await resumeV2Book(retry, { childId, requestKey, secondRequestKey: "synthetic-unused" }, snapshot))
      .toEqual({ status: "invalid", problems: [APPROVAL_MISMATCH] });
    expect(world.store.tables.allocations).toEqual([reservation]);
    expect(world.store.tables.books).toHaveLength(Number(published));
    expect([allocated, write, publish].map(spy => spy.mock.calls.length)).toEqual([0, 0, 0]);
    expect(retry.opened()).toBe(0);
  });

  it("refuses absent or stale issue authority before reserving", async () => {
    const world = memory();
    const job = deps(world.store, world.files);
    const source = approvals();
    for (const issue of [async () => null, async () => ({
      id: "wrong-issue", authorizedBy: CHILD, approvalDigest: sha256("different plan"),
    })]) {
      expect(await publishApprovedV2Book(job, { ...source, issue }, selections()))
        .toEqual({ status: "invalid", problems: [ISSUE_AUTHORITY_REQUIRED] });
    }
    expect(world.store.tables.allocations).toHaveLength(0);
    expect(job.opened()).toBe(0);
  });

  it("refuses if issue authority is withdrawn before publication", async () => {
    const world = memory();
    const job = deps(world.store, world.files);
    const source = approvals();
    let reads = 0;
    const issue: ApprovedBookSource["issue"] = (keys, digest) => ++reads === 1 ? source.issue(keys, digest) : Promise.resolve(null);
    expect(await publishApprovedV2Book(job, { ...source, issue }, selections()))
      .toEqual({ status: "refused", reason: "database", detail: ISSUE_AUTHORITY_REQUIRED });
    expect(world.store.tables.books).toHaveLength(0);
  });

  it("refuses to create a first-book reservation for a child with earlier books", async () => {
    const world = memory();
    const job = deps(world.store, world.files);
    const source = approvals();
    const keys = { ...selections(), childId: CHILD };
    const approval = await source.approval(keys.approvalId);
    expect(await publishApprovedV2Book(job, {
      ...source, approval: async () => approval && { ...approval, plan: { ...plan, childId: CHILD } },
    }, keys)).toEqual({ status: "refused", reason: "database", detail: FIRST_BOOK_ONLY });
    expect(world.store.tables.allocations).toHaveLength(0);
    expect(job.opened()).toBe(0);
  });

  it("refuses pins supplied on an ordinary request", async () => {
    const world = memory();
    const job = deps(world.store, world.files);
    const forged = { ...ordinary, sheets: ordinary.sheets.map(sheet => ({ ...sheet, pins: {} })) };
    expect(await publishV2Book(job, forged)).toEqual({ status: "invalid", problems: [UNTRUSTED_ISSUANCE_FIELDS] });
    expect(world.store.tables.allocations).toHaveLength(0);
    expect(job.opened()).toBe(0);
  });

  it("refuses to allocate again if the reservation disappears during cold resume", async () => {
    const world = memory();
    const source = approvals();
    const first = deps(world.store, world.files, { renderer: async () => { throw new Error(stop); } });
    await expect(publishApprovedV2Book(first, source, selections())).rejects.toThrow(stop);
    const [reservation] = world.store.tables.allocations;
    const retry = deps(world.store, world.files);
    vi.spyOn(world.store, "findAllocation").mockResolvedValueOnce(reservation).mockResolvedValueOnce(null);
    const allocate = vi.spyOn(world.store, "allocate");
    expect(await resumeApprovedV2Book(retry, source, { childId, requestKey })).toMatchObject({ status: "failed" });
    expect(allocate).not.toHaveBeenCalled();
    expect(retry.opened()).toBe(0);
  });

  it("refuses tampered saved bytes and an issue decision replaced on retry", async () => {
    const world = memory();
    const source = approvals();
    const first = deps(world.store, world.files, { renderer: async () => { throw new Error(stop); } });
    await expect(publishApprovedV2Book(first, source, selections())).rejects.toThrow(stop);
    const [reservation] = world.store.tables.allocations;
    const file = world.files.files.get(reservation.inputPath)!;
    const job = deps(world.store, world.files);
    expect(await resumeApprovedV2Book(job, {
      ...source, issue: async (_keys, approvalDigest) => ({ id: "new-decision", authorizedBy: CHILD, approvalDigest }),
    }, { childId, requestKey })).toEqual({ status: "invalid", problems: [APPROVAL_MISMATCH] });
    world.files.files.set(file.path, { ...file, bytes: new TextEncoder().encode("{}") });
    expect(await resumeApprovedV2Book(job, source, { childId, requestKey }))
      .toEqual({ status: "failed", problems: ["the saved input does not match its allocation"] });
    expect(job.opened()).toBe(0);
    expect(world.store.tables.books).toHaveLength(0);
  });

  it("rebuilds a missing input only from the reserved approval and release", async () => {
    const world = memory();
    const source = approvals();
    const first = deps(world.store, world.files, { renderer: async () => { throw new Error(stop); } });
    await expect(publishApprovedV2Book(first, source, selections())).rejects.toThrow(stop);
    const [reservation] = world.store.tables.allocations;
    const saved = await world.files.get(reservation.inputPath);
    expect(saved).not.toBeNull();
    expect(reservation.allocation.approval?.release).toEqual(pin);
    const cold = memory();
    cold.store.tables.allocations.push(structuredClone(reservation));
    const job = deps(cold.store, cold.files);
    const missing = vi.fn(async () => null);
    expect(await resumeApprovedV2Book(job, { ...source, release: missing }, { childId, requestKey }))
      .toEqual({ status: "invalid", problems: [APPROVED_INPUT_UNAVAILABLE] });
    expect(missing).toHaveBeenCalledExactlyOnceWith(pin.id);
    expect(job.opened()).toBe(0);
    expect(cold.files.files.size).toBe(0);
    expect(cold.store.tables.books).toHaveLength(0);
    expect(await resumeApprovedV2Book(job, source, { childId, requestKey })).toMatchObject({ status: "published" });
    expect(await cold.files.get(reservation.inputPath)).toEqual(saved);
    expect(cold.store.tables.allocations).toEqual([reservation]);
    expect(cold.store.tables.books).toHaveLength(1);
  });
});
