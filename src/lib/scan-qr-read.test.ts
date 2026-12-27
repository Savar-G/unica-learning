import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import QRCode from "qrcode";
import sharp from "sharp";
import { blankPage, drawPrintedContent, photographed, rasterSharp, uprightCorners } from "./scan-synthetic";

const here = vi.hoisted(() => ({ large: 0, pauses: 0 }));
vi.mock("node:timers/promises", () => ({ setImmediate: async () => { here.pauses++; } }));
vi.mock("jsqr", async (original) => {
  const { default: real } = await original<typeof import("jsqr")>();
  return { default: (...args: Parameters<typeof real>) => { if (args[1] * args[2] > 1_000_000) here.large++; return real(...args); } };
});

const LINK = "https://unicalearning.com/tutor/p/syntheticWorkerToken";
const pixels = async (image: Buffer) => sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject: true });

beforeEach(() => { here.large = here.pauses = 0; vi.resetModules(); });
afterEach(() => { vi.doUnmock("node:worker_threads"); vi.restoreAllMocks(); });

describe("reading codes off the server's main thread", () => {
  it("reads large pictures in the worker, several at a time, and gives each caller its own answer", async () => {
    const { readQrInWorker } = await import("./scan-qr-read");
    const code = await pixels(await QRCode.toBuffer(LINK, { width: 1100, margin: 4 }));
    const blank = await pixels(await sharp({ create: { width: 1100, height: 1100, channels: 3, background: "white" } }).png().toBuffer());
    const [a, b, c] = await Promise.all([code, blank, code].map(({ data, info }) => readQrInWorker(data, info.width, info.height)));
    expect([a?.data, b, c?.data]).toEqual([LINK, null, LINK]);
    expect(here.large).toBe(0);
  });

  it("searches a whole page without a code off the main thread, pausing after every look at its outline", async () => {
    const { normalizeScanPhoto } = await import("./scan-photo-image");
    const size = { width: 1500, height: 1900 }, sheet = blankPage(1275, 1650);
    drawPrintedContent(sheet);
    const photo = photographed(sheet, size, uprightCorners(size, { width: 1275, height: 1650 }, 60), { shade: 0.2 });
    await expect(normalizeScanPhoto(await rasterSharp(photo).jpeg().toBuffer())).rejects.toThrow("qr");
    expect(here.large).toBe(0);
    expect(here.pauses).toBeGreaterThanOrEqual(8);
  });

  it("reads a large damaged code off the main thread", async () => {
    const { normalizeScanPhoto } = await import("./scan-photo-image");
    const blot = await sharp({ create: { width: 600, height: 600, channels: 3, background: "#777" } }).png().toBuffer();
    const code = await sharp(await QRCode.toBuffer(LINK, { width: 1400, margin: 4 })).composite([{ input: blot }]).png().toBuffer();
    const photo = await sharp({ create: { width: 2100, height: 2800, channels: 3, background: "white" } }).composite([{ input: code }]).jpeg().toBuffer();
    await expect(normalizeScanPhoto(photo)).rejects.toThrow("qr");
    expect(here.large).toBe(0);
  });

  it("still reads the photo when the worker cannot run", async () => {
    vi.doMock("node:worker_threads", () => ({ Worker: class { constructor() { throw new Error("no worker"); } } }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { readQrInWorker } = await import("./scan-qr-read");
    const { data, info } = await pixels(await QRCode.toBuffer(LINK, { width: 1100, margin: 4 }));
    expect((await readQrInWorker(data, info.width, info.height))?.data).toBe(LINK);
    expect(here.large).toBe(1);
    expect(warn).toHaveBeenCalledOnce();
  });

  it("answers every waiting caller when the worker stops partway, then opens a new one", async () => {
    const { EventEmitter } = await import("node:events");
    let opened = 0;
    vi.doMock("node:worker_threads", () => ({ Worker: class extends EventEmitter {
      constructor() { super(); opened++; }
      ref() {} unref() {}
      postMessage() { setTimeout(() => this.emit("exit", 1), 5); }
    } }));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { readQrInWorker } = await import("./scan-qr-read");
    const { data, info } = await pixels(await QRCode.toBuffer(LINK, { width: 400, margin: 4 }));
    const both = await Promise.all([1, 2].map(() => readQrInWorker(data, info.width, info.height)));
    expect(both.map((found) => found?.data)).toEqual([LINK, LINK]);
    await readQrInWorker(data, info.width, info.height);
    expect(opened).toBe(2);
  });
});
