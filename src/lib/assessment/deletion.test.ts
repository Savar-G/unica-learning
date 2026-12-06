import { describe, expect, it } from "vitest";
import { BC, GOALS, reportClaimEnv } from "@/lib/assessment-v2-attempt/report-claim.fixtures";
import {
  createSession, deleteFamily, FAMILY_BUCKETS, storedTest, withFamilyCardOperation,
  type AnonymousTestCopy, type FamilyCopyStore, type FamilyDeletionStore, type ImageEntry,
} from "@/lib/assessment";

/** A family with no test: nothing to copy, and the database confirms at once. */
const noTests: FamilyCopyStore = { async copySources() { return []; }, async saveCopy() { return false; }, async confirmCopies() { return true; } };

describe("family card operation", () => {
  it("keeps a durable hold when the external write result is unknown", async () => {
    let held = false;
    let remoteWrite = false;
    const store = { async begin() { held = true; return true; }, async end() { held = false; } };
    await expect(withFamilyCardOperation(store, async () => {
      remoteWrite = true;
      throw new Error("response lost");
    })).rejects.toThrow("response lost");
    expect(remoteWrite).toBe(true);
    expect(held).toBe(true);
    // A later known result can release its own hold. It cannot release the uncertain operation.
    let settledHold = false;
    expect(await withFamilyCardOperation({ async begin() { settledHold = true; return true; }, async end() { settledHold = false; } }, async () => "Checkout URL")).toBe("Checkout URL");
    expect(settledHold).toBe(false);
    expect(held).toBe(true);
  });
});

/** External-system fake. Auth refuses deletion while even an unreferenced image remains. */
function system(count = 1007) {
  const images = new Set(Array.from({ length: count }, (_, i) => `family/test/q${String(i).padStart(4, "0")}.png`));
  images.add("foreign/test/keep.png");
  let auth = true;
  let pending = true;
  let failStorage = false;
  let failAuth = false;
  // One test, copied once (#201). The link from the test to its copy goes with the family.
  const test = { id: "test-1", copied: false, testFamily: false, grade: 3, province: "BC", status: "in_progress", route: null, help: null,
    startedAt: "2026-01-05T10:00:00Z", completedAt: null, stored: storedTest(createSession({ grade: 3, province: "BC" }, 7)), placement: null,
    answers: [], shows: [], facts: null, profile: null, learning: null, device: null };
  const copies: AnonymousTestCopy[] = [];
  const log: string[] = [];
  let failCopy = false;
  const pendingClaims = new Set(["family@example.ca", "family.new@example.ca", "someone@else.ca"]);
  let raceSend: string | null = null;
  let savedAddresses: string[] = [];
  const store: FamilyDeletionStore = {
    async copySources() { log.push("copy"); return auth ? [{ ...test, copied: copies.length > 0 }] : []; },
    async saveCopy(id, copy) {
      if (failCopy) { failCopy = false; throw new Error("copy unavailable"); }
      expect(id).toBe(test.id);
      copies.push(copy);
      return true;
    },
    async confirmCopies() { return !auth || copies.length === 1; },
    async listImages(prefix, offset, limit) {
      const entries: ImageEntry[] = prefix === "family"
        ? ([...images].some((p) => p.startsWith("family/")) ? [{ name: "test", folder: true }] : [])
        : [...images].filter((p) => p.startsWith(`${prefix}/`)).sort().map((p) => ({ name: p.slice(prefix.length + 1), folder: false }));
      return entries.slice(offset, offset + limit);
    },
    async removeImages(paths) {
      if (failStorage) { failStorage = false; throw new Error("storage unavailable"); }
      log.push("images");
      paths.forEach((p) => images.delete(p));
    },
    async renew() {},
    // UNI-345: the family's addresses (its parent row's and a newer Auth one) and the open pending report claims by address.
    async snapshotReportClaimEmails() {
      if (auth) savedAddresses = ["family@example.ca", "family.new@example.ca"];
      return savedAddresses;
    },
    async dropPendingClaims(emails) {
      log.push("pending");
      const before = pendingClaims.size;
      emails.forEach((e) => pendingClaims.delete(e));
      return before - pendingClaims.size;
    },
    async removeAuth() {
      if ([...images].some((p) => p.startsWith("family/"))) throw new Error("images remain");
      if (failAuth) { failAuth = false; throw new Error("auth unavailable"); }
      log.push("auth");
      auth = false;
      // An older sender can still record in the gap after Auth goes and before the final drop.
      if (raceSend) { pendingClaims.add(raceSend); raceSend = null; }
    },
    async complete() { pending = false; },
  };
  return {
    store, images, copies, log, pendingClaims, state: () => ({ auth, pending }), raceSend: (email: string) => { raceSend = email; },
    failStorage: () => { failStorage = true; }, failAuth: () => { failAuth = true; }, failCopy: () => { failCopy = true; },
  };
}

describe("delete a frozen family", () => {
  it("writes the copy without names before it removes any image or Auth (#201)", async () => {
    const s = system(3);
    expect(await deleteFamily(s.store, "family")).toEqual({ images: 3, copies: 1 });
    expect(s.log.filter((step, i) => step !== s.log[i - 1])).toEqual(["copy", "images", "pending", "auth", "pending"]);
    expect(s.copies).toHaveLength(1);
    expect(JSON.stringify(s.copies)).not.toContain("test-1");
    expect(s.state()).toEqual({ auth: false, pending: false });
  });
  it("deletes nothing when the copy fails, and a retry does not copy the test twice", async () => {
    const s = system(3);
    s.failCopy();
    await expect(deleteFamily(s.store, "family")).rejects.toThrow("copy unavailable");
    expect(s.images.size).toBe(4);
    expect(s.state()).toEqual({ auth: true, pending: true });
    expect(await deleteFamily(s.store, "family")).toEqual({ images: 3, copies: 1 });
    // A retry after the family's rows are gone (Auth removed, final cleanup lost) has nothing left to copy.
    expect(await deleteFamily(s.store, "family")).toEqual({ images: 0, copies: 0 });
    expect(s.copies).toHaveLength(1);
  });
  it("deletes nothing when the database does not confirm a copy of every test, or cannot be read", async () => {
    for (const fault of ["unconfirmed", "unreadable", "missing"] as const) {
      const s = system(3);
      if (fault === "unconfirmed") s.store.confirmCopies = async () => false;
      if (fault === "unreadable") s.store.copySources = async () => [{ id: "test-1", grade: 3 }];
      // The migration is not applied: the database function does not exist.
      if (fault === "missing") s.store.copySources = async () => { throw new Error("Deletion dependency: family_copy_sources (PGRST202)"); };
      await expect(deleteFamily(s.store, "family")).rejects.toThrow();
      expect(s.images.size).toBe(4);
      expect(s.state()).toEqual({ auth: true, pending: true });
    }
  });
  it("makes removal progress across slow deadline-limited retries for nested families with short pages", async () => {
    const original = Array.from({ length: 1007 }, (_, i) => `family/${i < 501 ? "child-a/test/nested" : "child-b/test"}/q${String(i).padStart(4, "0")}.png`);
    const images = new Set([...original, "foreign/test/keep.png"]);
    const removed: string[] = [];
    let elapsed = 0;
    let authRemoved = false;
    let complete = false;
    let pageCap = 100;
    const store: FamilyDeletionStore = {
      ...noTests,
      async renew() { if (elapsed >= 10_000) throw new Error("deadline"); },
      async listImages(prefix, offset, limit) {
        elapsed += 1000;
        if (elapsed >= 10_000) throw new Error("deadline");
        const entries = new Map<string, ImageEntry>();
        for (const path of images) {
          if (!path.startsWith(`${prefix}/`)) continue;
          const rest = path.slice(prefix.length + 1);
          const name = rest.split("/")[0];
          entries.set(name, { name, folder: rest.includes("/") });
        }
        return [...entries.values()].sort((a, b) => a.name.localeCompare(b.name)).slice(offset, offset + Math.min(limit, pageCap));
      },
      async removeImages(paths) { paths.forEach((p) => { expect(images.delete(p)).toBe(true); removed.push(p); }); },
      async snapshotReportClaimEmails() { return []; },
      async dropPendingClaims() { return 0; },
      async removeAuth() { expect([...images]).toEqual(["foreign/test/keep.png"]); authRemoved = true; },
      async complete() { complete = true; },
    };
    let attempts = 0;
    while (!complete && attempts++ < 20) {
      elapsed = 0;
      const before = removed.length;
      try { await deleteFamily(store, "family"); }
      catch (e) { expect((e as Error).message).toBe("deadline"); }
      // The first bounded attempt must remove data, unlike whole-tree collection.
      if (attempts === 1) expect(removed.length).toBeGreaterThan(before);
      if (!complete) expect(authRemoved).toBe(false);
      pageCap = 37; // A short service response must not be treated as the end of the folder.
    }
    expect(complete).toBe(true);
    expect(authRemoved).toBe(true);
    expect(removed.slice().sort()).toEqual(original.slice().sort());
    expect(new Set(removed).size).toBe(1007);
  });
  it("removes the family's files from every family bucket (drawings and workbook pages, #299) before Auth", async () => {
    const files = new Set([
      "shown-work/family/test/q1.png", "workbook-pages/family/book/page-1.png", "workbook-pages/family/book/page-2.png",
      "workbook-pages/family/book/workbook.pdf", "workbook-pages/foreign/book/page-1.png",
      "scan-photos/family/revision/photo.jpg",
    ]);
    const buckets: string[] = [];
    let authRemoved = false;
    const store: FamilyDeletionStore = {
      ...noTests,
      async renew() {},
      async listImages(prefix, offset, limit, bucket) {
        buckets.push(bucket);
        const names = new Map<string, boolean>();
        for (const path of files) {
          if (!path.startsWith(`${bucket}/${prefix}/`)) continue;
          const rest = path.slice(bucket.length + prefix.length + 2).split("/");
          names.set(rest[0], rest.length > 1);
        }
        return [...names].sort().slice(offset, offset + limit).map(([name, folder]) => ({ name, folder }));
      },
      async removeImages(paths, bucket) { paths.forEach((p) => expect(files.delete(`${bucket}/${p}`)).toBe(true)); },
      async snapshotReportClaimEmails() { return []; },
      async dropPendingClaims() { return 0; },
      async removeAuth() { expect([...files]).toEqual(["workbook-pages/foreign/book/page-1.png"]); authRemoved = true; },
      async complete() {},
    };
    expect(await deleteFamily(store, "family")).toEqual({ images: 5, copies: 0 });
    expect(new Set(buckets)).toEqual(new Set(FAMILY_BUCKETS));
    expect(FAMILY_BUCKETS).toEqual(["shown-work", "workbook-pages", "scan-photos"]);
    expect(authRemoved).toBe(true);
  });

  it("removes the lowercase Storage folder for an uppercase UUID before deleting Auth", async () => {
    const id = "abcdefab-0000-4000-8000-abcdefabcdef";
    const images = new Set([`${id}/work.png`]);
    let authRemoved = false;
    const store: FamilyDeletionStore = {
      ...noTests,
      async renew() {},
      async listImages(prefix) { return images.has(`${prefix}/work.png`) ? [{ name: "work.png", folder: false }] : []; },
      async removeImages(paths) { paths.forEach((p) => images.delete(p)); },
      async snapshotReportClaimEmails() { return []; },
      async dropPendingClaims() { return 0; },
      async removeAuth() { if (images.size) throw new Error("Storage remains"); authRemoved = true; },
      async complete() {},
    };
    expect(await deleteFamily(store, id.toUpperCase())).toEqual({ images: 1, copies: 0 });
    expect(images.size).toBe(0);
    expect(authRemoved).toBe(true);
  });
  it("removes all 1007 private images across pages before Auth and leaves another family intact", async () => {
    const s = system();
    expect(await deleteFamily(s.store, "family")).toEqual({ images: 1007, copies: 1 });
    expect([...s.images]).toEqual(["foreign/test/keep.png"]);
    expect(s.state()).toEqual({ auth: false, pending: false });
  });
  it("keeps Auth and the request when Storage fails, then completes on retry", async () => {
    const s = system(203);
    s.failStorage();
    await expect(deleteFamily(s.store, "family")).rejects.toThrow("storage unavailable");
    expect(s.state()).toEqual({ auth: true, pending: true });
    expect(await deleteFamily(s.store, "family")).toEqual({ images: 203, copies: 0 });
    expect(s.state()).toEqual({ auth: false, pending: false });
  });
  it("RC-15: drops the open pending report claims of every family address before Auth, and keeps Auth when that fails", async () => {
    const s = system(1);
    const drop = s.store.dropPendingClaims;
    let failDrop = true;
    s.store.dropPendingClaims = async (emails) => {
      if (failDrop) { failDrop = false; throw new Error("pending claims unavailable"); }
      return drop(emails);
    };
    await expect(deleteFamily(s.store, "family")).rejects.toThrow("pending claims unavailable");
    expect(s.state()).toEqual({ auth: true, pending: true });
    expect(s.pendingClaims.size).toBe(3);
    await deleteFamily(s.store, "family");
    expect(s.log.slice(-3)).toEqual(["pending", "auth", "pending"]);
    // Both the parent row's address and the Auth one; another family's claim stays.
    expect([...s.pendingClaims]).toEqual(["someone@else.ca"]);
    expect(s.state()).toEqual({ auth: false, pending: false });
  });
  it.each(["family@example.ca", "family.new@example.ca"])("RC-15: a send of %s racing the deletion (after Auth, before the final drop) is dropped after Auth", async (email) => {
    const s = system(1);
    s.raceSend(email);
    s.pendingClaims.clear();
    await deleteFamily(s.store, "family");
    expect(s.pendingClaims.size).toBe(0);
  });
  it("RC-15: retries the final report drop using addresses saved before Auth deletion", async () => {
    const s = system(1);
    const email = "family.new@example.ca";
    s.raceSend(email);
    const drop = s.store.dropPendingClaims;
    let drops = 0;
    s.store.dropPendingClaims = async (emails) => {
      if (++drops === 2) throw new Error("final drop failed");
      return drop(emails);
    };

    await expect(deleteFamily(s.store, "family")).rejects.toThrow("final drop failed");
    expect(s.state()).toEqual({ auth: false, pending: true });
    expect(s.pendingClaims.has(email)).toBe(true);
    await deleteFamily(s.store, "family");
    expect(s.state()).toEqual({ auth: false, pending: false });
    expect([...s.pendingClaims]).toEqual(["someone@else.ca"]);
  });

  it.each(["parent", "auth"])("RC-15: deletion waits for a send already past the %s address fence", async (address) => {
    const passedFence = Promise.withResolvers<void>();
    const insert = Promise.withResolvers<void>();
    const dropStarted = Promise.withResolvers<void>();
    const env = reportClaimEnv({ beforeRecord: () => { passedFence.resolve(); return insert.promise; } });
    const email = "family.new@example.ca";
    const parentId = env.addParent(address === "parent" ? email : "family@example.ca");
    if (address === "auth") env.reports.authEmails.set(parentId, email);
    const { id: attemptId } = env.seed();
    const request = {
      attemptId, email, firstName: "Asha", province: "BC" as const, ...BC, goals: GOALS,
      now: new Date(env.clock.now).toISOString(), linkExpiresAt: new Date(env.clock.now + 60_000).toISOString(),
      linkTokenHash: "e".repeat(64), limits: { maxSends: 3, globalMax: 20, windowMinutes: 10 },
    };
    const sending = env.reports.record(request);
    await passedFence.promise;

    // The committed deletion queue precedes the worker. Give both drops a chance to run before the send inserts.
    env.reports.deletions.add(parentId);
    const s = system(1);
    let drops = 0;
    s.store.dropPendingClaims = async () => {
      dropStarted.resolve();
      const count = await env.reports.dropForEmail(email);
      drops += 1;
      return count;
    };
    const deleting = deleteFamily(s.store, "family");
    await dropStarted.promise;
    await new Promise<void>((resolve) => setImmediate(resolve));
    const earlyDrops = drops;
    insert.resolve();
    expect(await sending).toBe("recorded");
    await deleting;
    expect(earlyDrops).toBe(0);
    expect(drops).toBe(2);
    expect(await env.reports.openClaim(attemptId)).toBeNull();
    expect(await env.reports.record(request)).toBe("unavailable");
  });
  it("retries Auth after Storage is empty without losing the request", async () => {
    const s = system(203);
    s.failAuth();
    await expect(deleteFamily(s.store, "family")).rejects.toThrow("auth unavailable");
    expect(s.state()).toEqual({ auth: true, pending: true });
    expect(await deleteFamily(s.store, "family")).toEqual({ images: 0, copies: 0 });
    expect(s.state()).toEqual({ auth: false, pending: false });
  });
  it("stops before Auth if the family is no longer fenced or the lease is lost", async () => {
    const s = system(1);
    s.store.renew = async () => { throw new Error("lease lost"); };
    await expect(deleteFamily(s.store, "family")).rejects.toThrow("lease lost");
    expect(s.state()).toEqual({ auth: true, pending: true });
  });
  it("never follows a path outside the family", async () => {
    const s = system(1);
    s.store.listImages = async () => [{ name: "../foreign", folder: true }];
    await expect(deleteFamily(s.store, "family")).rejects.toThrow("Invalid storage name");
    expect(s.state()).toEqual({ auth: true, pending: true });
  });
  it("refuses Auth deletion if a removal did not remove its objects", async () => {
    const s = system(1);
    s.store.removeImages = async () => {};
    await expect(deleteFamily(s.store, "family")).rejects.toThrow("Storage not empty");
    expect(s.state()).toEqual({ auth: true, pending: true });
  });
  it("keeps an interrupted final cleanup available for another run", async () => {
    const s = system(1);
    const complete = s.store.complete;
    s.store.complete = async () => { throw new Error("database unavailable"); };
    await expect(deleteFamily(s.store, "family")).rejects.toThrow("database unavailable");
    expect(s.state()).toEqual({ auth: false, pending: true });
    s.store.complete = complete;
    await deleteFamily(s.store, "family");
    expect(s.state()).toEqual({ auth: false, pending: false });
  });
});
