import { describe, expect, it, vi } from "vitest";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { APPROVAL_MISMATCH, APPROVED_INPUT_UNAVAILABLE, UNTRUSTED_ISSUANCE_FIELDS, ISSUE_AUTHORITY_REQUIRED, FIRST_BOOK_ONLY, type ApprovedBookSource } from "./approved-request";
import { publishApprovedV2Book, publishV2Book, resumeApprovedV2Book, resumeV2Book } from "./job";
import { CHILD, SECOND_CHILD, approvedDeps as deps, deps as ordinaryDeps, fakeSupabase, memory, request, stopsBeforeUpload } from "./publish.fixtures";
import { v2Files, v2PublishStore } from "./supabase-store";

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
  it("keeps a staged input when the authorized binding port is unavailable", async () => {
    const { store, files } = memory();
    const source = approvals();
    const staging = ordinaryDeps(store, files);
    const publish = vi.spyOn(store, "publish");
    await expect(publishApprovedV2Book(staging, source, selections()))
      .resolves.toMatchObject({ status: "refused", detail: ISSUE_AUTHORITY_REQUIRED });
    const [a] = store.tables.allocations;
    const bytes = await files.get(a.inputPath);
    expect(bytes && sha256(bytes)).toBe(a.allocation.inputDigest);
    expect([...files.files.keys()]).toEqual([a.inputPath]);
    // Every check that can refuse the book runs before its reservation (job.ts, step 1), so it is drawn once, in memory.
    expect(staging.opened()).toBe(1);
    expect(publish).not.toHaveBeenCalled();

    const authorized = deps(store, files);
    const bind = vi.spyOn(authorized, "bindFirstBook");
    await expect(resumeApprovedV2Book(authorized, source, { childId, requestKey })).resolves.toMatchObject({ status: "published" });
    expect(bind).toHaveBeenCalledExactlyOnceWith(selections(), {
      parentId: a.parentId, workbookId: a.workbookId, inputHash: a.inputHash, inputPath: a.inputPath,
      inputDigest: a.allocation.inputDigest, approval: a.allocation.approval,
    });
    expect(bind.mock.invocationCallOrder[0]).toBeLessThan(publish.mock.invocationCallOrder[0]);
    expect(await files.get(a.inputPath)).toEqual(bytes);
    await expect(resumeApprovedV2Book(staging, source, { childId, requestKey })).resolves.toMatchObject({ status: "existing" });
    expect(publish).toHaveBeenCalledTimes(1);
    expect(bind).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])("rejects another approval with the same request key (published: %s)", async (published) => {
    const world = memory();
    const source = approvals();
    const initial = deps(world.store, published ? world.files : stopsBeforeUpload(world.files, new Error(stop)));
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
    expect(world.store.tables.books).toHaveLength(0);
    expect(world.files.files.size).toBe(0);
    // Only the reservation knows the book's number. The book is drawn in memory before it (job.ts, step 1).
    expect(job.opened()).toBe(1);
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
    const first = deps(world.store, stopsBeforeUpload(world.files, new Error(stop)));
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
    const first = deps(world.store, stopsBeforeUpload(world.files, new Error(stop)));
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
    const first = deps(world.store, stopsBeforeUpload(world.files, new Error(stop)));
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

  it.each(["warm", "cold"])("rechecks a %s completion against the saved bytes and uses the fenced receipt", async (resume) => {
    const { store, files } = memory();
    const source = approvals();
    const initial = await publishApprovedV2Book(deps(store, files), source, selections());
    if (initial.status !== "published") throw new Error("fixture did not publish");
    const [a] = store.tables.allocations;
    vi.spyOn(store, "findByInputHash").mockResolvedValue({ workbookId: a.workbookId, printedRevision: "stale-readback" });
    const confirm = vi.spyOn(store, "confirmApproved");
    const get = vi.spyOn(files, "get");
    const allocate = vi.spyOn(store, "allocate");
    const put = vi.spyOn(files, "put");
    const publish = vi.spyOn(store, "publish");
    const job = deps(store, files);
    const result = resume === "warm" ? await publishApprovedV2Book(job, source, selections())
      : await resumeApprovedV2Book(job, source, { childId, requestKey });
    expect(result).toMatchObject({ status: "existing", record: { workbookId: a.workbookId, printedRevision: initial.record.printedRevision } });
    expect(get).toHaveBeenCalledExactlyOnceWith(a.inputPath);
    expect(confirm).toHaveBeenCalledExactlyOnceWith({
      workbook: { id: a.workbookId, childId, number: 1, inputHash: a.inputHash, inputPath: a.inputPath,
        bankSnapshotId: a.allocation.snapshotId, bankSnapshotHash: a.allocation.snapshotHash },
      confirmApproved: { parentId: a.parentId, requestKey, inputDigest: sha256(files.files.get(a.inputPath)!.bytes) },
    });
    expect([allocate, put, publish].map(spy => spy.mock.calls.length)).toEqual([0, 0, 0]);
    expect(job.opened()).toBe(0);
  });

  it("refuses both retries for a pre-fence completed book with no current authority", async () => {
    const { store, files } = memory();
    const source = approvals();
    expect(await publishApprovedV2Book(deps(store, files), source, selections())).toMatchObject({ status: "published" });
    const before = structuredClone(store.tables);
    const savedPaths = [...files.files.keys()];

    // The old decision source still agrees. The new private tables have no matching authority.
    const detail = "this approved plan has no current authority to issue";
    const confirm = vi.spyOn(store, "confirmApproved").mockResolvedValue({ status: "refused", reason: detail });
    const publish = vi.spyOn(store, "publish");
    const write = vi.spyOn(files, "put");
    const retry = deps(store, files);
    for (const result of [
      await publishApprovedV2Book(retry, source, selections()),
      await resumeApprovedV2Book(retry, source, { childId, requestKey }),
    ]) {
      expect(result).toMatchObject({ status: "refused", reason: "database", detail });
    }
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(publish).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(retry.opened()).toBe(0);
    expect(store.tables).toEqual(before);
    expect([...files.files.keys()]).toEqual(savedPaths);
  });

  it("refuses a missing or tampered completed input and receipts for another book", async () => {
    const { store, files } = memory();
    const source = approvals();
    const job = deps(store, files);
    expect(await publishApprovedV2Book(job, source, selections())).toMatchObject({ status: "published" });
    const get = vi.spyOn(files, "get");
    const confirm = vi.spyOn(store, "confirmApproved");
    const put = vi.spyOn(files, "put");
    const retry = () => resumeApprovedV2Book(job, source, { childId, requestKey });
    get.mockResolvedValueOnce(null).mockResolvedValueOnce(new Uint8Array([1]));
    for (let i = 0; i < 2; i++) {
      expect(await retry()).toMatchObject({ status: "refused", detail: "the saved input does not match its allocation" });
    }
    const wrongRef = { workbookId: CHILD, printedRevision: "wrong-book" };
    vi.spyOn(store, "findByInputHash").mockResolvedValueOnce(wrongRef);
    expect(await retry()).toMatchObject({ status: "refused", detail: "the book does not match its allocation" });
    expect(confirm).not.toHaveBeenCalled();
    confirm.mockResolvedValueOnce({ status: "existing", ...wrongRef });
    expect(await retry()).toMatchObject({ status: "refused", detail: "the book does not match its allocation" });
    expect(await retry()).toMatchObject({ status: "existing" });
    expect(put).not.toHaveBeenCalled();
    expect(job.opened()).toBe(1);
  });

  it("refuses when withdrawal wins after the resume has read current authority", async () => {
    const { store, files } = memory();
    const source = approvals();
    const job = deps(store, files);
    expect(await publishApprovedV2Book(job, source, selections())).toMatchObject({ status: "published" });
    const confirm = store.confirmApproved;
    let withdrawn = false;
    const lookup = store.findByInputHash;
    vi.spyOn(store, "findByInputHash").mockImplementation(async hash => {
      withdrawn = true;
      return lookup(hash);
    });
    vi.spyOn(store, "confirmApproved").mockImplementation(payload => withdrawn
      ? Promise.resolve({ status: "refused", reason: ISSUE_AUTHORITY_REQUIRED }) : confirm(payload));
    const write = vi.spyOn(files, "put");
    expect(await resumeApprovedV2Book(job, source, { childId, requestKey }))
      .toMatchObject({ status: "refused", detail: ISSUE_AUTHORITY_REQUIRED });
    expect(store.tables.books).toHaveLength(1);
    expect(write).not.toHaveBeenCalled();
    expect(job.opened()).toBe(1);
  });

  it("confirms a completion that becomes visible after the first lookup", async () => {
    const { store, files } = memory();
    const source = approvals();
    expect(await publishApprovedV2Book(deps(store, files), source, selections())).toMatchObject({ status: "published" });
    const lookup = vi.spyOn(store, "findByInputHash").mockResolvedValueOnce(null);
    const confirm = vi.spyOn(store, "confirmApproved");
    const publish = vi.spyOn(store, "publish");
    const write = vi.spyOn(files, "put");
    const retry = deps(store, files);
    expect(await resumeApprovedV2Book(retry, source, { childId, requestKey })).toMatchObject({ status: "existing" });
    expect(lookup).toHaveBeenCalledTimes(2);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(publish).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(retry.opened()).toBe(0);
  });

  it.each(["lost", "existing", "withdrawn", "confirmation unavailable"])("fences the %s publication readback", async scenario => {
    const { store, files } = memory();
    const source = approvals();
    const realPublish = store.publish;
    const publish = vi.spyOn(store, "publish").mockImplementationOnce(async payload => {
      const committed = await realPublish(payload);
      if (committed.status !== "published") throw new Error("fixture did not publish");
      if (scenario === "existing") return { ...committed, status: "existing" };
      throw new Error("publish answer lost");
    });
    const confirm = vi.spyOn(store, "confirmApproved");
    if (scenario === "withdrawn") confirm.mockResolvedValue({ status: "refused", reason: ISSUE_AUTHORITY_REQUIRED });
    if (scenario === "confirmation unavailable") confirm.mockRejectedValueOnce(new Error("confirmation answer lost"));
    const job = deps(store, files);
    const attempt = publishApprovedV2Book(job, source, selections());
    if (scenario === "withdrawn") await expect(attempt).resolves.toMatchObject({ status: "refused", detail: ISSUE_AUTHORITY_REQUIRED });
    else if (scenario === "confirmation unavailable") await expect(attempt).rejects.toThrow("confirmation answer lost");
    else await expect(attempt).resolves.toMatchObject({ status: "existing" });
    expect(publish).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledTimes(1);
    const savedPaths = [...files.files.keys()];
    const retry = await resumeApprovedV2Book(deps(store, files), source, { childId, requestKey });
    expect(retry).toMatchObject({ status: scenario === "withdrawn" ? "refused" : "existing" });
    expect(publish).toHaveBeenCalledTimes(1);
    expect(store.tables.books).toHaveLength(1);
    expect([...files.files.keys()]).toEqual(savedPaths);
  });

  it("sends a completed-only RPC through the Supabase adapter after a lost answer", async () => {
    const fake = fakeSupabase();
    const source = approvals();
    const publish = vi.spyOn(fake.memory.store, "publish");
    const confirm = vi.spyOn(fake.memory.store, "confirmApproved");
    const store = v2PublishStore(fake.db);
    const files = v2Files(fake.db);
    fake.loseNext.add("publish_v2_workbook");
    expect(await publishApprovedV2Book(deps(store, files), source, selections())).toMatchObject({ status: "existing" });
    expect(publish).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(fake.calls.filter(call => call === "POST /rest/v1/rpc/publish_v2_workbook")).toHaveLength(2);
    expect(fake.memory.store.tables.books).toHaveLength(1);
  });
});
