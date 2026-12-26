import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { busyWait, nextUploads, roomWait, ScanRetryPhotos, UPLOAD_SLOTS, waitsForRoom } from "@/lib/scan-upload-queue";

describe("ScanRetryPhotos", () => {
  const file = () => new File(["photo"], "page.jpg", { lastModified: 1 });
  const upload = { key: "a", file: file() };
  const jpeg = new Blob(["jpeg"]);

  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("hands the JPEG to one retry of the same file, queue, key and encoding only", () => {
    const photos = new ScanRetryPhotos();
    photos.keep(upload, jpeg);
    expect(new ScanRetryPhotos().take(upload)).toBeUndefined();
    expect(photos.take({ ...upload, key: "b" })).toBeUndefined();
    expect(photos.take(upload)?.blob).toBe(jpeg);
    expect(photos.take(upload)).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
    photos.keep(upload, jpeg);
    expect(photos.take({ ...upload, file: file() })).toBeUndefined();
    photos.keep(upload, jpeg);
    expect(photos.take({ ...upload, smaller: true })).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("releases removed and replaced photos immediately, including an entire cleared queue", () => {
    const photos = new ScanRetryPhotos();
    const other = { key: "b", file: file() };
    photos.keep(upload, jpeg);
    photos.keep(other, jpeg);
    photos.prune([other]);
    expect(photos.take(upload)).toBeUndefined();
    expect(vi.getTimerCount()).toBe(1);
    photos.prune([{ ...other, file: file() }]);
    expect(vi.getTimerCount()).toBe(0);
    photos.keep(other, jpeg);
    photos.prune([]);
    expect(vi.getTimerCount()).toBe(0);
    expect(photos.take(other)).toBeUndefined();
  });

  it("caps queued JPEGs at seven million bytes and four entries and frees space on retry", () => {
    const photos = new ScanRetryPhotos();
    const large = new Blob([new Uint8Array(3_500_000)]);
    const other = { ...upload, key: "b" }, extra = { ...upload, key: "c" };
    photos.keep(upload, large);
    photos.keep(other, large);
    photos.keep(extra, jpeg);
    expect(photos.take(extra)).toBeUndefined();
    expect(photos.take(upload)?.blob).toBe(large);
    for (const key of ["c", "d", "e", "f"]) photos.keep({ ...upload, key }, jpeg);
    expect(vi.getTimerCount()).toBe(4);
    expect(photos.take({ ...upload, key: "f" })).toBeUndefined();
    expect(photos.take(extra)?.blob).toBe(jpeg);
    expect(photos.take(other)?.blob).toBe(large);
  });

  it("expires even across multiple attempts and ignores stale photos before delayed timers run", () => {
    const photos = new ScanRetryPhotos();
    photos.keep(upload, jpeg);
    vi.advanceTimersByTime(119_000);
    const retry = photos.take(upload)!;
    photos.keep(upload, retry.blob, retry.until);
    vi.advanceTimersByTime(1_000);
    expect(vi.getTimerCount()).toBe(0);
    expect(photos.take(upload)).toBeUndefined();
    photos.keep(upload, jpeg, retry.until);
    expect(vi.getTimerCount()).toBe(0);
    photos.keep(upload, jpeg);
    vi.setSystemTime(Date.now() + 120_001);
    expect(photos.take(upload)).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("busyWait", () => {
  it("asks again quickly at first, without showing the photo as waiting", () => {
    expect(busyWait(0)).toEqual({ delayMs: 1500, held: false });
    expect(busyWait(19)).toEqual({ delayMs: 1500, held: false });
  });

  it("then shows the photo as waiting for room and asks less often, with no last try", () => {
    expect(busyWait(20)).toEqual({ delayMs: 5000, held: true });
    expect(busyWait(21)).toEqual({ delayMs: 10000, held: true });
    expect(busyWait(22)).toEqual({ delayMs: 15000, held: true });
    expect(busyWait(10_000)).toEqual({ delayMs: 15000, held: true });
  });

  it("shows waiting after about 30 seconds of busy answers", () => {
    let waited = 0, tries = 0;
    while (!busyWait(tries).held) waited += busyWait(tries++).delayMs;
    expect(waited).toBe(30_000);
  });
});

describe("nextUploads", () => {
  const u = (key: string, status: "waiting" | "uploading" | "refused") => ({ key, status });

  it("starts up to two waiting photos in the order they were chosen", () => {
    expect(UPLOAD_SLOTS).toBe(2);
    expect(nextUploads([u("a", "waiting"), u("b", "waiting"), u("c", "waiting")], new Set())).toEqual(["a", "b"]);
  });

  it("fills only the free slot, and skips refused and running photos", () => {
    const list = [u("a", "uploading"), u("x", "refused"), u("b", "waiting"), u("c", "waiting")];
    expect(nextUploads(list, new Set(["a"]))).toEqual(["b"]);
    expect(nextUploads(list, new Set(["a", "b"]))).toEqual([]);
  });

  it("does not let a removed photo that is still finishing hold a slot", () => {
    expect(nextUploads([u("b", "waiting"), u("c", "waiting")], new Set(["gone"]))).toEqual(["b", "c"]);
  });
});

describe("roomWait (scan edge sweep, 2026-11-14)", () => {
  it("keeps a photo over the 10-minute limit in its place, shown as waiting, and asks again every 30 s with no last try", () => {
    expect(waitsForRoom("frequency")).toBe(true);
    expect(roomWait("frequency", 0)).toEqual({ delayMs: 30_000, held: true });
    expect(roomWait("frequency", 10_000)).toEqual({ delayMs: 30_000, held: true });
  });

  it("waits for room on busy exactly as before", () => {
    expect(waitsForRoom("busy")).toBe(true);
    for (const tries of [0, 19, 20, 22, 500]) expect(roomWait("busy", tries)).toEqual(busyWait(tries));
  });

  it("does not wait on the day's limit or any other refusal", () => {
    for (const code of ["daily", "quota", "size", "duplicate", "unavailable"]) expect(waitsForRoom(code)).toBe(false);
  });
});
