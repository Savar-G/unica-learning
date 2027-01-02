import { FIXTURES } from "@/lib/maya-gate/fixtures";
import sharp from "sharp";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { QuestionPackage } from "@/lib/question-package";
import { applyTransform, perspectiveTransform, photoPoint } from "@/lib/scan-calibration";
import { isFenceRefusal, readScanPreview, runScanCrops, scanPartPath, type ScanCropStore, type ScanFrame } from "@/lib/scan-crops";
import { findLookAlikes, lookAlikeKey, selectLookAlikePaths } from "@/lib/scan-look-alikes";
import { sheetWriting } from "@/lib/scan-sheet-writing";
import { memoryScanCropStore } from "@/lib/scan-crops-memory";
import { blankPage, cropCut, curled, cutOut, drawBoxOutline, drawDigit, drawMark, drawPrintedContent, drawQr, drawTextContent, fillBox, greyRaster, pagePng, photoJpeg, photographed, readDigit, shadowed, uprightCorners } from "@/lib/scan-synthetic";
import { SCAN_MARKS, sha256Hex, type Box, type PagePrintContract, type Point } from "@/lib/workbook-print-contract";
import { pageUrl } from "@/lib/workbook-render";
import { scanLayoutPixels } from "@/lib/workbook-print-layout";

const W = 1275, H = 1650, REVISION = "a".repeat(28);
const PARENT = "00000000-0000-4000-8000-0000000000f1", PHOTO = "00000000-0000-4000-8000-0000000000a1";
const ref = { parent: PARENT, photo: PHOTO };
const token = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const POINTS: Record<(typeof SCAN_MARKS)[number], Point> = { tl: { x: 34.375, y: 34.375 }, tr: { x: 1240.625, y: 34.375 }, br: { x: 1240.625, y: 1615.625 }, bl: { x: 34.375, y: 1615.625 } };
const ANSWERS: { box: Box; digit: number }[] = Array.from({ length: 6 }, (_, i) => ({ box: { x: 120 + (i % 3) * 340, y: 800 + Math.floor(i / 3) * 300, width: 320, height: 280 }, digit: (i * 3 + 2) % 10 }));
const TOKEN = "test-page-token-0001";
const pkg = (id: string, value = 12): QuestionPackage => ({
  id, item: { format: "write-number", scorable: true, parentChecked: false, regions: [{ id: "a", kind: "box", label: null, answer: { type: "number", value } }], checks: [], error: null },
} as unknown as QuestionPackage);
const circle = (id: string): QuestionPackage => ({ id, item: { format: "circle", scorable: true, parentChecked: false, regions: [{ id: "a", kind: "choice", answer: "x" }], checks: [], error: null } } as unknown as QuestionPackage);

let printedPng: Uint8Array, photoBytes: Uint8Array, contract: PagePrintContract;

function drawn(written: boolean) {
  const r = blankPage(W, H);
  for (const m of SCAN_MARKS) drawMark(r, m, POINTS[m]);
  drawPrintedContent(r);
  drawQr(r, { x: 1020, y: 1440, width: 170, height: 170 }, pageUrl(TOKEN));
  for (const a of ANSWERS) { drawBoxOutline(r, a.box); if (written) drawDigit(r, a.box, a.digit); }
  return r;
}

beforeAll(async () => {
  printedPng = await pagePng(drawn(false));
  const size = { width: 1500, height: 1900 };
  photoBytes = await photoJpeg(photographed(drawn(true), size, uprightCorners(size, { width: W, height: H }, 70), { shade: 0.2 }));
  contract = {
    version: 1, workbookId: "w", page: 3, label: "D1-P1", day: 1, pageOfDay: 1,
    coordinates: { units: "image-px", origin: "top-left", x: "right", y: "down", orientation: "portrait", image: { width: W, height: H }, cssPage: { width: 816, height: 1056 }, scale: { x: W / 816, y: H / 1056 } },
    marks: { anchor: "outer-corner", order: [...SCAN_MARKS], points: POINTS },
    fingerprints: { content: "c", image: await sha256Hex(printedPng) },
  };
});

function setup(o: { book?: string | null; photoRevision?: string | null; contract?: PagePrintContract | null; bytes?: Uint8Array; questions?: ScanFrame["page"]["questions"] } = {}) {
  let clock = Date.parse("2026-11-05T12:00:00Z");
  const m = memoryScanCropStore({ now: () => clock });
  m.printed.set("page.png", printedPng);
  const book = o.book === undefined ? REVISION : o.book;
  m.photos.set(PHOTO, {
    parent: PARENT, state: "saved", createdAt: clock, expiresAt: clock + 90 * 86_400_000, bytes: o.bytes ?? photoBytes, storedBytes: 1000,
    frame: {
      printedRevision: o.photoRevision === undefined ? REVISION : o.photoRevision,
      book: { printedRevision: book },
      page: {
        printContract: o.contract === undefined ? contract : o.contract, imagePath: "page.png", qrToken: TOKEN, others: [],
        questions: o.questions ?? ANSWERS.map((a, i) => ({ number: i + 1, package: pkg(`q${i + 1}`), regions: [{ id: "a", kind: "box", box: a.box }] })),
      },
    },
  });
  return { ...m, advance: (ms: number) => { clock += ms; } };
}

const shownBox = (m: ReturnType<typeof setup>, number: number) => {
  const crop = m.calibrations.get(PHOTO)?.result?.crops?.find(c => c.number === number);
  if (!crop) throw new Error(`Missing crop ${number}`);
  return crop.displayBox ?? cropCut(crop.box);
};
const cropRaster = async (m: ReturnType<typeof setup>, part: string, t: string) => greyRaster(m.objects.get(scanPartPath(PARENT, PHOTO, t, part))!);

describe("making the crops", () => {
  it("uses the photo it was handed instead of downloading it, with the same result", async () => {
    const [downloaded, handed] = [setup(), setup()];
    const download = vi.spyOn(handed.store, "photoBytes");
    const first = await runScanCrops(downloaded.store, ref, token(1));
    expect(await runScanCrops(handed.store, ref, token(1), { photoBytes })).toEqual(first);
    expect(first.status).toBe("ready");
    expect(download).not.toHaveBeenCalled();
    expect(handed.objects).toEqual(downloaded.objects);
  });

  it("keeps 10, 25 and 40 px overruns through a printed line in shadow and stops before neighbouring ink", async () => {
    const printed = blankPage(W, H), size = { width: 1500, height: 1900 };
    for (const mark of SCAN_MARKS) drawMark(printed, mark, POINTS[mark]);
    drawPrintedContent(printed);
    drawQr(printed, { x: 1020, y: 1440, width: 170, height: 170 }, pageUrl(TOKEN));
    const rows = [10, 25, 40].map((overrun, i) => ({
      overrun, box: { x: 720, y: 650 + 125 * i, width: 150, height: 100 },
      neighbour: { x: 950 + (i === 2 ? 0 : 2), y: 650 + 125 * i, width: 150, height: 100 },
    }));
    for (const { box, neighbour } of rows) {
      drawBoxOutline(printed, box);
      drawBoxOutline(printed, neighbour);
    }
    const written = { ...printed, data: printed.data.slice() };
    const digits = rows.map(({ box, overrun }) => {
      const positions = [12, 48, 83, 116, box.width + overrun - 24];
      const slots = [2, 0, 0, 0, 0].map((digit, i) => ({
        digit, box: { x: box.x + positions[i], y: box.y + 25, width: 30, height: 55 },
      }));
      for (const slot of slots) drawDigit(written, slot.box, slot.digit);
      fillBox(written, slots[1].box.x + 26, box.y + 77, 4, 7, 30);
      fillBox(written, box.x + box.width + 42, box.y + 16, 46, 7, 30);
      return slots;
    });
    const inShadow = shadowed(written, { x: 690, y: 0 }, { x: 690, y: H }, 0.48);
    const bytes = await photoJpeg(photographed(inShadow, size, uprightCorners(size, { width: W, height: H }, 70)));
    const questions = rows.flatMap(({ box, neighbour }, i) => [box, neighbour].map((b, j) => ({
      number: i * 2 + j + 1, package: pkg(`reach-${i}-${j}`, 20000), regions: [{ id: "a", kind: "box", box: b }],
    })));
    const page = await pagePng(printed);
    const m = setup({ bytes, questions, contract: { ...contract, fingerprints: { ...contract.fingerprints, image: await sha256Hex(page) } } });
    m.printed.set("page.png", page);
    const preview = await runScanCrops(m.store, ref, token(1));
    expect(preview.status).toBe("ready");
    for (const [i, { box }] of rows.entries()) {
      const number = i * 2 + 1, crop = await cropRaster(m, `crop-${number}`, token(1)), cut = shownBox(m, number);
      expect(Math.abs(cut.x + cut.width - (box.x + box.width + 40))).toBeLessThan(2);
      expect(digits[i].map(slot => readDigit(crop, cut, slot.box)), `overrun ${rows[i].overrun}`).toEqual([2, 0, 0, 0, 0]);
      const row = Math.floor((box.y + 19 - cut.y) * crop.height / cut.height);
      expect(crop.data[row * crop.width + crop.width - 1]).toBeGreaterThan(115);
    }
  });

  it("keeps legacy tick padding in a mixed crop while masking neighboring ink", async () => {
    const operation = { x: 500, y: 700, width: 110, height: 100 };
    const answer = { x: 680, y: 700, width: 100, height: 100 };
    const neighbour = { x: 440, y: 700, width: 50, height: 100 };
    const question = structuredClone(FIXTURES.A);
    question.item = { format: "tick-and-number", scorable: true, parentChecked: false, error: null,
      regions: [
        { id: "operation", kind: "choice", mark: "tick", label: null, choices: ["+", "−", "×", "÷"], answer: "+" },
        { id: "answer", kind: "box", label: null, answer: { type: "number", value: 66 } },
      ], checks: [{ kind: "operation-sign", region: "operation" }, { kind: "operation", region: "answer" }],
    };
    const questions: ScanFrame["page"]["questions"] = [
      { number: 1, package: question, regions: [{ id: "operation", kind: "choice", box: operation }, { id: "answer", kind: "box", box: answer }] },
      { number: 2, package: pkg("neighbour"), regions: [{ id: "a", kind: "box", box: neighbour }] },
    ];
    const page = drawn(false), printed = await pagePng(page);
    fillBox(page, 493, 731, 7, 10, 20);
    fillBox(page, 504, 689, 10, 10, 20);
    fillBox(page, 625, 730, 10, 10, 20);
    const bytes = await photoJpeg(page);
    const m = setup({ bytes, questions, contract: { ...contract, fingerprints: { ...contract.fingerprints, image: await sha256Hex(printed) } } });
    m.printed.set("page.png", printed);
    expect((await runScanCrops(m.store, ref, token(1))).status).toBe("ready");
    const cut = shownBox(m, 1), crop = await cropRaster(m, "crop-1", token(1));
    const pixel = (x: number, y: number) => crop.data[
      Math.floor((y - cut.y) * crop.height / cut.height) * crop.width + Math.floor((x - cut.x) * crop.width / cut.width)
    ];
    expect(pixel(509, 693)).toBeLessThan(80);
    expect(cut.x).toBeGreaterThan(493);
    expect(pixel(629, 734)).toBeGreaterThan(235);
  });

  it("stores the straightened page and one numbered crop per item, each holding its own written answer", async () => {
    const m = setup();
    const preview = await runScanCrops(m.store, ref, token(1));
    if (preview.status !== "ready") throw new Error(JSON.stringify(preview));
    expect(preview.crops.map((c) => c.number)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(m.filesOf(PHOTO).sort()).toEqual([...["straight", ...preview.crops.map((c) => c.part)].map((p) => `${token(1)}-${p}.jpg`)].sort());
    for (const [i, a] of ANSWERS.entries()) {
      const crop = await cropRaster(m, `crop-${i + 1}`, token(1));
      expect(readDigit(crop, shownBox(m, i + 1), a.box), `crop ${i + 1}`).toBe(a.digit);
      const next = ANSWERS[(i + 1) % ANSWERS.length];
      expect(next.digit).not.toBe(a.digit);
    }
    const straight = await sharp(m.objects.get(scanPartPath(PARENT, PHOTO, token(1), "straight"))!).metadata();
    expect([straight.width, straight.height, preview.straight.width, preview.straight.height]).toEqual([W, H, W, H]);
    expect(m.photos.get(PHOTO)!.storedBytes).toBeGreaterThan(1000);
  });

  it("keeps a colour photo in colour, and reads it the same", async () => {
    const grey = await greyRaster(photoBytes);
    const rgb = new Uint8Array(grey.width * grey.height * 3);
    for (let i = 0; i < grey.data.length; i++) { rgb[3 * i] = grey.data[i]; rgb[3 * i + 1] = Math.round(grey.data[i] * 0.97); rgb[3 * i + 2] = Math.round(grey.data[i] * 0.85); }
    const colour = await sharp(Buffer.from(rgb), { raw: { width: grey.width, height: grey.height, channels: 3 } }).jpeg({ quality: 85 }).toBuffer();
    const m = setup({ bytes: colour });
    expect((await runScanCrops(m.store, ref, token(1))).status).toBe("ready");
    const stored = m.objects.get(scanPartPath(PARENT, PHOTO, token(1), "crop-1"))!;
    const { channels, space } = await sharp(stored).metadata();
    expect([channels, space]).toEqual([3, "srgb"]);
    expect(readDigit(await greyRaster(stored), shownBox(m, 1), ANSWERS[0].box)).toBe(ANSWERS[0].digit);
  });

  it("the second call gets the first call's work, with no new files", async () => {
    const m = setup();
    await runScanCrops(m.store, ref, token(1));
    const before = m.filesOf(PHOTO).sort();
    const again = await runScanCrops(m.store, ref, token(2));
    expect(again.status).toBe("ready");
    expect(m.filesOf(PHOTO).sort()).toEqual(before);
  });

  it("two calls at once: one works and one waits, and they converge on one set of files", async () => {
    const m = setup();
    const answers = await Promise.all([runScanCrops(m.store, ref, token(1)), runScanCrops(m.store, ref, token(2))]);
    expect(answers.map((a) => a.status).sort()).toEqual(["busy", "ready"]);
    expect(new Set(m.filesOf(PHOTO).map((n) => n.slice(0, 36))).size).toBe(1);
    expect((await readScanPreview(m.store, ref)).status).toBe("ready");
  });

  it("crops only the single-box whole-number items of a mixed page, and names the others", async () => {
    const m = setup({ questions: [
      { number: 1, package: pkg("q1"), regions: [{ id: "a", kind: "box", box: ANSWERS[0].box }] },
      { number: 2, package: circle("q2"), regions: [{ id: "a", kind: "choice", box: ANSWERS[1].box }] },
      { number: 3, package: null, regions: null },
    ] });
    const preview = await runScanCrops(m.store, ref, token(1));
    if (preview.status !== "ready") throw new Error(JSON.stringify(preview));
    expect(preview.crops.map((c) => c.number)).toEqual([1]);
    expect(preview.notSupported).toEqual([2, 3]);
    expect(m.filesOf(PHOTO)).toHaveLength(2);
  });

  it("saves the calibration's geometry with the revision, and no image bytes", async () => {
    const m = setup();
    await runScanCrops(m.store, ref, token(1));
    const stored = await m.store.calibration(ref);
    expect(stored).toMatchObject({ state: "ready", revision: REVISION, result: { calibration: { revision: REVISION, version: 2 } } });
    expect(JSON.stringify(stored).length).toBeLessThan(5000);
  });
});

describe("results made before the sheet check", () => {
  it.each([undefined, 0, 1])("rechecks a ready result with version %s before returning its crops", async (sheetCheck) => {
    const m = setup();
    expect((await runScanCrops(m.store, ref, token(1))).status).toBe("ready");
    m.calibrations.get(PHOTO)!.result!.sheetCheck = sheetCheck;
    expect(await readScanPreview(m.store, ref)).toEqual({ status: "not-started" });
    let reads = 0;
    const store: ScanCropStore = { ...m.store, photoBytes: async (r) => { reads++; return m.store.photoBytes(r); } };
    const answers = await Promise.all([runScanCrops(store, ref, token(2)), runScanCrops(store, ref, token(3))]);
    expect(answers.map((a) => a.status).sort()).toEqual(["busy", "ready"]);
    expect(reads).toBe(1);
    expect(m.calibrations.get(PHOTO)).toMatchObject({ state: "ready", result: { sheetCheck: 2 } });
    expect(m.filesOf(PHOTO).every((name) => name.startsWith(token(2)))).toBe(true);
  });

  it("returns a sent version-one preview without reopening or replacing its crops", async () => {
    const m = setup();
    await runScanCrops(m.store, ref, token(1));
    const photo = m.photos.get(PHOTO)!;
    photo.sent = true;
    m.calibrations.get(PHOTO)!.result!.sheetCheck = 1;
    const existing = structuredClone(await m.store.calibration(ref));
    const files = m.filesOf(PHOTO);
    const readBytes = vi.spyOn(m.store, "photoBytes");

    const view = await readScanPreview(m.store, ref);
    expect(view).toMatchObject({ status: "ready", crops: expect.any(Array) });
    expect(await runScanCrops(m.store, ref, token(2))).toEqual(view);
    expect(readBytes).not.toHaveBeenCalled();
    expect(await m.store.calibration(ref)).toEqual(existing);
    expect(m.filesOf(PHOTO)).toEqual(files);
  });

  it("removes the old crops when the photo fails the new check", async () => {
    const m = setup();
    await runScanCrops(m.store, ref, token(1));
    delete m.calibrations.get(PHOTO)!.result!.sheetCheck;
    m.photos.get(PHOTO)!.bytes = await photoJpeg(blankPage(800, 1000));
    expect(await runScanCrops(m.store, ref, token(2))).toEqual({ status: "refused", reason: "marks-missing" });
    expect(m.filesOf(PHOTO)).toEqual([]);
    expect(await readScanPreview(m.store, ref)).toEqual({ status: "refused", reason: "marks-missing" });
  });
});

describe("refusals and books with no contract", () => {
  const savedRetake = (m: ReturnType<typeof setup>, retakeCause: "unknown" | "clipped" = "unknown") => {
    m.calibrations.set(PHOTO, { state: "refused", token: token(0), revision: REVISION, attempts: 1, leaseUntil: 0,
      result: { reason: "retake", details: { qrRead: 2, qrPatches: 44, retakeCause } } });
  };

  it.each(["new", "previously refused"])("keeps a %s identified worksheet for team review when its printed anchors cannot be aligned", async (source) => {
    const layout = { version: 3, side: "front" } as const;
    const sheet = blankPage(W, H);
    drawTextContent(sheet);
    const { qr } = scanLayoutPixels(layout, sheet);
    drawQr(sheet, qr, pageUrl(TOKEN));
    for (const { box } of ANSWERS) drawBoxOutline(sheet, box);
    const png = await pagePng(sheet);
    for (const { box, digit } of ANSWERS) drawDigit(sheet, box, digit);
    fillBox(sheet, 0, 0, W, 145, 248);
    const page = { ...contract, layout, fingerprints: { ...contract.fingerprints, image: await sha256Hex(png) } };
    const m = setup({ contract: page, bytes: await photoJpeg(sheet) });
    m.printed.set("page.png", png);
    if (source === "previously refused") {
      savedRetake(m);
      expect(await readScanPreview(m.store, ref)).toEqual({ status: "not-started" });
    }
    const preview = await runScanCrops(m.store, ref, token(1));
    expect(preview).toMatchObject({ status: "ready", original: true, crops: [] });
    expect(await m.store.calibration(ref)).toMatchObject({ state: "ready", token: token(1), result: {
      review: "retake", details: { qrRead: 2, retakeCause: "unknown" }, parts: ["straight"],
    } });
    expect(m.calibrations.get(PHOTO)?.result?.calibration).toBeUndefined();
    expect(await readScanPreview(m.store, ref)).toEqual(preview);
    expect(await runScanCrops(m.store, ref, token(2))).toEqual(preview);
    expect(m.filesOf(PHOTO)).toEqual([`${token(1)}-straight.jpg`]);
  });

  it("keeps the newer result when a competing recheck replaces a saved refusal", async () => {
    const m = setup();
    savedRetake(m);
    const store: ScanCropStore = { ...m.store, async reopenRefusal(old) {
      await m.store.reopenRefusal(old);
      await m.store.begin({ ...ref, token: token(2) });
      await m.store.reopenRefusal(old);
    } };
    expect(await runScanCrops(store, ref, token(1))).toEqual({ status: "busy" });
    expect(m.calibrations.get(PHOTO)).toMatchObject({ state: "running", token: token(2) });
  });

  it("does not retry a known photo problem or a sent page", async () => {
    const m = setup();
    const reopen = vi.spyOn(m.store, "reopenRefusal");
    for (const sent of [false, true]) {
      m.photos.get(PHOTO)!.sent = sent;
      const retakeCause = sent ? "unknown" : "clipped";
      savedRetake(m, retakeCause);
      expect(await runScanCrops(m.store, ref, token(1))).toEqual({ status: "refused", reason: "retake", retakeCause });
    }
    expect(reopen).not.toHaveBeenCalled();
  });

  it("keeps an interrupted recheck marked as previously checked, so a later run can finish it", async () => {
    const m = setup();
    savedRetake(m);
    const checkedAt = 123;
    m.calibrations.get(PHOTO)!.finishedAt = checkedAt;
    const interruptions: Partial<ScanCropStore>[] = [
      { begin: async () => m.calibrations.get(PHOTO)?.state === "refused" ? { status: "refused" } : { status: "busy" } },
      { photoBytes: async () => { throw new Error("storage"); } },
    ];
    for (const [i, interruption] of interruptions.entries()) {
      await runScanCrops({ ...m.store, ...interruption }, ref, token(i + 1)).catch(() => {});
      expect(m.calibrations.get(PHOTO)).toMatchObject({ state: "running", finishedAt: checkedAt });
      m.advance(91_000);
    }
    expect(await runScanCrops(m.store, ref, token(3), { sheetCheckMs: 0 })).toMatchObject({ reason: "check-timeout" });
    expect(m.calibrations.get(PHOTO)).toMatchObject({ state: "running", finishedAt: checkedAt });
    expect((await runScanCrops(m.store, ref, token(4))).status).toBe("ready");
  });

  it("a legacy book keeps its photo and makes no files", async () => {
    const m = setup({ book: null, contract: null, photoRevision: "2026-11-01 10:00:00+00" });
    expect(await runScanCrops(m.store, ref, token(1))).toEqual({ status: "unavailable", reason: "no-contract" });
    expect(m.filesOf(PHOTO)).toEqual([]);
    expect(m.photos.get(PHOTO)!.state).toBe("saved");
    expect(await m.store.calibration(ref)).toBeNull();
  });

  it("an old photo cannot use a new revision's contract", async () => {
    const m = setup({ book: "b".repeat(28) });
    expect(await runScanCrops(m.store, ref, token(1))).toEqual({ status: "unavailable", reason: "other-revision" });
    expect(m.filesOf(PHOTO)).toEqual([]);
  });

  it("records too few marks without exposing the details in the preview", async () => {
    const sheet = blankPage(W, H);
    for (const mark of ["tl", "br"] as const) drawMark(sheet, mark, POINTS[mark]);
    const m = setup({ bytes: await photoJpeg(sheet) });
    expect(await runScanCrops(m.store, ref, token(1))).toEqual({ status: "refused", reason: "marks-missing" });
    expect(m.filesOf(PHOTO)).toEqual([]);
    expect(m.photos.get(PHOTO)!.state).toBe("saved");
    expect(await m.store.calibration(ref)).toMatchObject({ state: "refused", result: {
      reason: "marks-missing", details: { markCandidates: 2, qrRead: 0 },
    } });
    expect(await readScanPreview(m.store, ref)).toEqual({ status: "refused", reason: "marks-missing" });
  });

  it("uses the original-photo review path when a manually placed page cannot be aligned", async () => {
    const m = setup({ bytes: await photoJpeg(blankPage(W, H)) });
    const preview = await runScanCrops(m.store, ref, token(1), { manualPlacement: true });
    expect(preview).toMatchObject({ status: "ready", original: true, crops: [] });
    expect(await m.store.calibration(ref)).toMatchObject({ state: "ready", result: { review: "marks-missing" } });
  });

  it("records where another page's QR was read without storing its link", async () => {
    const sheet = drawn(true), size = { width: 1500, height: 1900 };
    const code = { x: 1020, y: 1440, width: 170, height: 170 };
    const other = pageUrl("other-page-token-001");
    drawQr(sheet, code, other);
    const bytes = await photoJpeg(photographed(sheet, size, uprightCorners(size, { width: W, height: H }, 70)));
    const m = setup({ bytes });
    expect(await runScanCrops(m.store, ref, token(1))).toEqual({ status: "refused", reason: "qr-mismatch" });
    const saved = await m.store.calibration(ref);
    expect(saved).toMatchObject({ state: "refused", result: {
      reason: "qr-mismatch", details: {
        qrRead: 1, placement: 1, marks: { found: [0, 1, 2, 3], hidden: [], missing: [] },
        qrCorners: expect.arrayContaining([expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) })]),
        pageFit: { score: expect.any(Number), placement: 1 },
      },
    } });
    expect(JSON.stringify(saved)).not.toContain(other);
    const placed = setup({ bytes });
    const checked = await runScanCrops(placed.store, ref, token(2), { manualPlacement: true });
    expect(checked.status).toBe("ready");
    expect(placed.calibrations.get(PHOTO)?.result?.crops?.length).toBeGreaterThan(0);
  });

  it("refuses when the stored page image is not the one the contract fingerprints", async () => {
    const m = setup();
    m.printed.set("page.png", await pagePng(blankPage(W, H)));
    expect(await runScanCrops(m.store, ref, token(1))).toEqual({ status: "refused", reason: "printed-page-changed" });
    expect(m.filesOf(PHOTO)).toEqual([]);
  });
});

describe("the terminal state wins over a job in flight", () => {
  function held(m: ReturnType<typeof setup>) {
    let release!: () => void, reached!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const arrived = new Promise<void>((r) => { reached = r; });
    m.hooks.beforeCommit = async (part) => { if (part === "crop-1") { reached(); await gate; } };
    return { release, arrived };
  }

  it("a deletion during a held upload: the late file is refused, no crop survives and no result is saved", async () => {
    const m = setup();
    const { release, arrived } = held(m);
    const job = runScanCrops(m.store, ref, token(1));
    await arrived;
    m.terminate(PHOTO, "deleted");
    release();
    expect(await job).toEqual({ status: "unavailable", reason: "photo-ended" });
    expect(m.refusals).toContain("crop-1");
    expect(m.filesOf(PHOTO)).toEqual([]);
    expect(m.photos.get(PHOTO)!.state).toBe("deleted");
    expect((await m.store.calibration(ref))!.state).toBe("running");
    expect(await runScanCrops(m.store, ref, token(2))).toEqual({ status: "unavailable", reason: "photo-ended" });
    expect(m.filesOf(PHOTO)).toEqual([]);
  });

  it("clock expiry during a held upload, with no terminal row yet, refuses the same way", async () => {
    const m = setup();
    const { release, arrived } = held(m);
    const job = runScanCrops(m.store, ref, token(1));
    await arrived;
    m.advance(91 * 86_400_000);
    release();
    expect(await job).toEqual({ status: "unavailable", reason: "photo-ended" });
    expect(m.filesOf(PHOTO)).toEqual([]);
    expect(m.photos.get(PHOTO)!.state).toBe("saved");
    expect(await readScanPreview(m.store, ref)).toEqual({ status: "unavailable", reason: "photo-ended" });
  });

  it("a family frozen for deletion during a held upload refuses the file", async () => {
    const m = setup();
    const { release, arrived } = held(m);
    const job = runScanCrops(m.store, ref, token(1));
    await arrived;
    m.frozen.add(PARENT);
    release();
    expect(await job).toEqual({ status: "unavailable", reason: "photo-ended" });
    expect(m.refusals).toContain("crop-1");
    expect(m.filesOf(PHOTO)).toEqual([]);
    expect(await runScanCrops(m.store, ref, token(2))).toEqual({ status: "unavailable", reason: "photo-ended" });
  });

  it("a retry after a delete starts nothing", async () => {
    const m = setup();
    m.terminate(PHOTO, "expired");
    expect(await runScanCrops(m.store, ref, token(1))).toEqual({ status: "unavailable", reason: "photo-ended" });
    expect(await m.store.calibration(ref)).toBeNull();
  });
});

describe("reading Storage's answer", () => {
  it("knows the fence's refusal by the messages hosted Storage really sends, and nothing else", () => {
    expect(isFenceRefusal("database error, code: P0001")).toBe(true);
    expect(isFenceRefusal("database error, code: 55000")).toBe(true);
    for (const other of ["The resource already exists", "database error, code: 23505", "fetch failed", "Internal Server Error", "code: P00012"]) expect(isFenceRefusal(other), other).toBe(false);
  });
});

describe("leases", () => {
  it("a stalled job loses to the job that took over, and cannot remove its files", async () => {
    const m = setup();
    let release!: () => void, reached!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const arrived = new Promise<void>((r) => { reached = r; });
    m.hooks.beforeCommit = async (part) => { if (part === "crop-2") { reached(); await gate; } };
    const stalled = runScanCrops(m.store, ref, token(1));
    await arrived;
    m.hooks.beforeCommit = undefined;
    m.advance(91_000);
    const next = await runScanCrops(m.store, ref, token(2));
    expect(next.status).toBe("ready");
    const after = m.filesOf(PHOTO).sort();
    release();
    expect(await stalled).toMatchObject({ status: "ready" });
    expect(m.filesOf(PHOTO).sort()).toEqual(after);
    expect(after.every((n) => n.startsWith(token(2)))).toBe(true);
    expect((await m.store.calibration(ref))!.token).toBe(token(2));
    for (const [i, a] of ANSWERS.entries()) expect(readDigit(await cropRaster(m, `crop-${i + 1}`, token(2)), shownBox(m, i + 1), a.box)).toBe(a.digit);
  });

  it("gives up after five attempts, so a photo that keeps failing stops using work", async () => {
    const m = setup();
    m.photos.get(PHOTO)!.bytes = new Uint8Array([1, 2, 3]);
    for (let i = 0; i < 5; i++) {
      await expect(runScanCrops(m.store, ref, token(i + 1))).rejects.toThrow();
      m.advance(91_000);
    }
    expect(await runScanCrops(m.store, ref, token(6))).toEqual({ status: "refused", reason: "failed" });
  });
});

describe("comparing with the child's other pages", () => {
  function among(count: number, delay = 0) {
    const m = setup();
    m.photos.get(PHOTO)!.frame.page.others = Array.from({ length: count }, (_, i) => `other-${i}.png`);
    for (let i = 0; i < count; i++) m.printed.set(`other-${i}.png`, printedPng);
    let reading = 0, most = 0, reads = 0;
    const store: ScanCropStore = {
      ...m.store,
      async printedBytes(path) {
        if (!path.startsWith("other-")) return m.store.printedBytes(path);
        reading++; reads++; most = Math.max(most, reading);
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
        reading--;
        return m.store.printedBytes(path);
      },
    };
    return { m, store, most: () => most, reads: () => reads };
  }

  it("reads them a few at a time, however long the child's history is", async () => {
    const c = among(40, 2);
    const preview = await runScanCrops(c.store, ref, token(1));
    expect(preview.status).toBe("ready");
    expect(c.reads()).toBe(40);
    expect(c.most()).toBeLessThanOrEqual(16);
  });

  describe("a 96-page book (2026-12-13)", () => {
    const NUMBER = { x: 840, y: 123, width: 55, height: 49 };
    const twinOf = (written: boolean) => { const r = drawn(written); drawDigit(r, NUMBER, 8); return r; };
    async function book(photo: Uint8Array, delay: number, distinct = false) {
      const m = setup({ bytes: photo });
      const texts = await Promise.all(Array.from({ length: 6 }, async (_, seed) => {
        const r = blankPage(W, H);
        for (const k of SCAN_MARKS) drawMark(r, k, POINTS[k]);
        drawTextContent(r, seed + 11);
        if (distinct) {
          fillBox(r, 60, 80, W - 120, 650, 255);
          for (let i = 0; i < 4; i++) drawDigit(r, { x: 210 + seed * 25, y: 770 + i * 140, width: 110, height: 90 }, i + seed);
        }
        drawQr(r, { x: 1020, y: 1440, width: 170, height: 170 }, pageUrl(`other-page-token-${seed}`));
        return pagePng(r);
      }));
      const others = Array.from({ length: 95 }, (_, i) => `book-${i}.png`);
      others.forEach((path, i) => m.printed.set(path, texts[i % texts.length]));
      m.printed.set(others[47], await pagePng(twinOf(false)));
      m.photos.get(PHOTO)!.frame.page.others = others;
      let reads = 0;
      const store: ScanCropStore = {
        ...m.store,
        async printedBytes(path) {
          if (path.startsWith("book-")) { reads++; await new Promise((resolve) => setTimeout(resolve, delay)); }
          return m.store.printedBytes(path);
        },
      };
      return { m, store, reads: () => reads };
    }

    it("keeps both verdicts with a published list and downloads only the near twin", async () => {
      const full = await book(photoBytes, 150, true);
      const page = full.m.photos.get(PHOTO)!.frame.page;
      const source = { id: token(100), workbook_id: "w", image_path: "page.png" };
      const candidates = page.others.map((path, i) => ({ id: token(101 + i), workbook_id: "w", image_path: path }));
      const writing = sheetWriting(page.questions, contract);
      const pages = [source, ...candidates];
      const bytes = new Map(pages.map((p) => [p.id, full.m.printed.get(p.image_path)!]));
      const started = performance.now();
      const lists = await findLookAlikes(pages.map((p) => ({
        id: p.id, size: { width: W, height: H }, writing: p === source ? writing : [],
      })), async (id) => bytes.get(id)!);
      const publishMs = performance.now() - started;
      const [repeated] = candidates, twins = candidates.filter((_, i) => i !== 0 && i !== 47 && i % 6 === 0);
      const others = [source, ...candidates.slice(1)], longList = lists.get(repeated.id)!;
      expect(longList).toEqual(twins.map((p) => p.id));
      const selectLong = (look_alike_ids: string[]) => selectLookAlikePaths(others, repeated, contract, [], {
        comparison_key: lookAlikeKey(pages, repeated, contract, []), look_alike_ids,
      });
      expect(selectLong(longList)).toEqual(twins.map((p) => p.image_path));
      for (const untrusted of [longList[0], repeated.id, token(999)]) {
        expect(selectLong([...longList, untrusted])).toEqual(others.map((p) => p.image_path));
      }
      const ids = lists.get(source.id);
      if (!ids) throw new Error("Expected a short list for the source page");
      expect(ids).toEqual([candidates[47].id]);
      const comparison_key = lookAlikeKey(pages, source, contract, writing);
      const list = { comparison_key, look_alike_ids: ids };
      const selected = selectLookAlikePaths(candidates, source, contract, writing, list);
      expect(selected).toEqual([candidates[47].image_path]);
      expect(selectLookAlikePaths(candidates, source, contract, writing, null)).toEqual(page.others);
      expect(selectLookAlikePaths(candidates, source, contract, [], list)).toEqual(page.others);
      expect(selectLookAlikePaths(candidates.slice(1), source, contract, writing, list)).toEqual(page.others.slice(1));
      const older = { id: token(99), workbook_id: "previous", image_path: "previous.png" };
      expect(selectLookAlikePaths([older, ...candidates], source, contract, writing, list)).toEqual([older.image_path, ...selected]);
      expect(selectLookAlikePaths([older], source, contract, writing, {
        comparison_key: lookAlikeKey([source], source, contract, writing), look_alike_ids: [],
      })).toEqual([older.image_path]);

      const size = { width: 1500, height: 1900 };
      const twin = await photoJpeg(photographed(twinOf(true), size, uprightCorners(size, { width: W, height: H }, 70), { shade: 0.2 }));
      for (const [photo, review] of [[photoBytes, undefined], [twin, "another-page"]] as const) {
        const before = await book(photo, 150, true);
        const after = await book(photo, 150, true);
        after.m.photos.get(PHOTO)!.frame.page.others = selected;
        const oldStart = performance.now();
        const original = await runScanCrops(before.store, ref, token(1));
        const oldMs = performance.now() - oldStart;
        const newStart = performance.now();
        const indexed = await runScanCrops(after.store, ref, token(1));
        const newMs = performance.now() - newStart;
        expect(indexed).toEqual(original);
        expect(after.m.calibrations.get(PHOTO)?.result).toEqual(before.m.calibrations.get(PHOTO)?.result);
        expect(after.m.calibrations.get(PHOTO)?.result?.review).toBe(review);
        expect(before.reads()).toBe(95);
        expect(after.reads()).toBe(1);
        if (process.env.SCAN_LOOK_ALIKE_BENCHMARK) {
          console.info(`96-page book: ${review ?? "correct page"}, full ${Math.round(oldMs)} ms, indexed ${Math.round(newMs)} ms, publish ${Math.round(publishMs)} ms`);
        }
      }
    }, 120_000);

    it("checks all 95 other pages well inside the sheet check's time, over a slow network", async () => {
      const c = await book(photoBytes, 150);
      const started = Date.now();
      const preview = await runScanCrops(c.store, ref, token(1));
      const took = Date.now() - started;
      expect(preview).toMatchObject({ status: "ready", crops: expect.any(Array) });
      if (preview.status === "ready") expect(preview.original).toBeUndefined();
      expect(c.reads()).toBe(95);
      expect(took).toBeLessThan(20_000);
    });

    it("still refuses to mark a photo of the near twin among them", async () => {
      const size = { width: 1500, height: 1900 };
      const twin = await photoJpeg(photographed(twinOf(true), size, uprightCorners(size, { width: W, height: H }, 70), { shade: 0.2 }));
      const c = await book(twin, 0);
      const preview = await runScanCrops(c.store, ref, token(1));
      expect(preview).toMatchObject({ status: "ready", original: true, crops: [] });
      expect(c.m.calibrations.get(PHOTO)?.result?.review).toBe("another-page");
    });
  });

  it("runs out of time safely: it refuses, stores nothing, and a later call checks again", async () => {
    const c = among(8, 400);
    const answer = await runScanCrops(c.store, ref, token(1), { sheetCheckMs: 50 });
    expect(answer).toEqual({ status: "refused", reason: "check-timeout", retryInMs: 0 });
    expect(c.m.filesOf(PHOTO)).toEqual([]);
    expect(await readScanPreview(c.store, ref)).toEqual({ status: "not-started" });
    expect((await runScanCrops(c.store, ref, token(2))).status).toBe("ready");
  });

  it("refunds the first three timeouts while a failed input read still counts against the limit", async () => {
    const m = setup();
    const store: ScanCropStore = {
      ...m.store,
      async photoBytes() { throw new Error("photo fetch failed"); },
    };
    await expect(runScanCrops(store, ref, token(1))).rejects.toThrow("photo fetch failed");
    expect(m.calibrations.get(PHOTO)?.attempts).toBe(1);
    m.advance(91_000);

    for (let attempt = 2; attempt <= 4; attempt++) {
      expect(await runScanCrops(store, ref, token(attempt), { sheetCheckMs: 0 }))
        .toEqual({ status: "refused", reason: "check-timeout", retryInMs: 0 });
      expect(m.calibrations.get(PHOTO)?.attempts).toBe(1);
    }

    for (let attempt = 5; attempt <= 8; attempt++) {
      await expect(runScanCrops(store, ref, token(attempt))).rejects.toThrow("photo fetch failed");
      m.advance(91_000);
    }
    expect(await runScanCrops(store, ref, token(9))).toEqual({ status: "refused", reason: "failed" });
    expect(m.calibrations.get(PHOTO)?.attempts).toBe(5);
  });

  it("answers a timeout within its bound when the database stops answering the refund", async () => {
    const m = setup();
    const store: ScanCropStore = { ...m.store, releaseTimeout: () => new Promise<boolean>(() => {}) };
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const pending = runScanCrops(store, ref, token(1), { sheetCheckMs: 0 });
      await vi.advanceTimersByTimeAsync(10_000);
      const answer = await pending;
      expect(answer).toMatchObject({ status: "refused", reason: "check-timeout" });
      expect(answer.status === "refused" && answer.retryInMs).toBeGreaterThan(80_000);
    } finally { vi.useRealTimers(); }
  });

  it("refuses an always-timing-out photo after three refunds and five charged attempts", async () => {
    const m = setup();
    for (let attempt = 1; attempt <= 3; attempt++) {
      expect(await runScanCrops(m.store, ref, token(attempt), { sheetCheckMs: 0 }))
        .toEqual({ status: "refused", reason: "check-timeout", retryInMs: 0 });
      expect(m.calibrations.has(PHOTO)).toBe(false);
    }

    for (let attempt = 1; attempt <= 5; attempt++) {
      const answer = await runScanCrops(m.store, ref, token(attempt + 3), { sheetCheckMs: 0 });
      expect(answer).toMatchObject({ status: "refused", reason: "check-timeout" });
      expect(answer.status === "refused" && answer.retryInMs).toBeGreaterThan(0);
      expect(m.calibrations.get(PHOTO)?.attempts).toBe(attempt);
      expect(await runScanCrops(m.store, ref, token(9))).toEqual({ status: "busy" });
      m.advance(91_000);
    }
    expect(await runScanCrops(m.store, ref, token(9))).toEqual({ status: "refused", reason: "failed" });
    expect(m.filesOf(PHOTO)).toEqual([]);
  });

  it("only refunds the current running lease of the photo's parent", async () => {
    const m = setup();
    const current = { ...ref, token: token(2) };
    const stale = { ...ref, token: token(1) };
    expect(await m.store.begin(stale)).toMatchObject({ status: "started" });
    m.advance(91_000);
    expect(await m.store.releaseTimeout(stale)).toBe(false);
    expect(await m.store.begin(current)).toMatchObject({ status: "started" });
    expect(await m.store.releaseTimeout(stale)).toBe(false);
    expect(await m.store.releaseTimeout({ ...current, parent: token(99) })).toBe(false);
    expect(m.calibrations.get(PHOTO)?.attempts).toBe(2);
    expect(await m.store.releaseTimeout(current)).toBe(true);
    expect(await m.store.releaseTimeout(current)).toBe(false);
    expect(m.calibrations.get(PHOTO)?.attempts).toBe(1);
  });

  it("keeps the lease retry delay when the release RPC is unavailable", async () => {
    const m = setup();
    const store: ScanCropStore = {
      ...m.store,
      async releaseTimeout() { throw new Error("release RPC unavailable"); },
    };
    const answer = await runScanCrops(store, ref, token(1), { sheetCheckMs: 0 });
    expect(answer).toMatchObject({ status: "refused", reason: "check-timeout" });
    expect(answer.status === "refused" && answer.retryInMs).toBeGreaterThan(80_000);
    expect(await runScanCrops(store, ref, token(2))).toEqual({ status: "busy" });
  });

  it("clears the old crops when rechecking an older ready result times out", async () => {
    const m = setup();
    expect((await runScanCrops(m.store, ref, token(1))).status).toBe("ready");
    const stored = m.calibrations.get(PHOTO);
    if (!stored?.result) throw new Error("Missing calibration result");
    stored.result.sheetCheck = 0;
    expect(m.filesOf(PHOTO).length).toBeGreaterThan(0);
    expect(await runScanCrops(m.store, ref, token(2), { sheetCheckMs: 0 }))
      .toEqual({ status: "refused", reason: "check-timeout", retryInMs: 0 });
    expect(m.filesOf(PHOTO)).toEqual([]);
    expect(await readScanPreview(m.store, ref)).toEqual({ status: "not-started" });
  });

  it("a page image it cannot read fails the job rather than passing the page unchecked", async () => {
    const c = among(2);
    c.m.printed.delete("other-1.png");
    await expect(runScanCrops(c.store, ref, token(1))).rejects.toThrow(/another page's image/);
    expect(c.m.filesOf(PHOTO)).toEqual([]);
  });

  it("refuses when the final batch consumes the remaining time, with no stored result or files", async () => {
    const c = among(1), start = Date.now();
    let clock = start;
    const now = vi.spyOn(Date, "now").mockImplementation(() => clock);
    const store: ScanCropStore = {
      ...c.store,
      async printedBytes(path) {
        const bytes = await c.store.printedBytes(path);
        if (path.startsWith("other-")) clock = start + 35_001;
        return bytes;
      },
    };
    try {
      expect(await runScanCrops(store, ref, token(1))).toMatchObject({ status: "refused", reason: "check-timeout" });
      expect(c.m.calibrations.has(PHOTO)).toBe(false);
      expect(c.m.filesOf(PHOTO)).toEqual([]);
    } finally { now.mockRestore(); }
  });

  it.each(["frame", "photoBytes"] as const)("the deadline also bounds a held %s read", async (method) => {
    const m = setup();
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const store: ScanCropStore = {
      ...m.store,
      [method]: async (r: Parameters<ScanCropStore[typeof method]>[0]) => { await held; return m.store[method](r); },
    };
    const job = runScanCrops(store, ref, token(1), { sheetCheckMs: 20 });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const answer = await Promise.race([job, new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), 200); })]);
    clearTimeout(timer);
    release();
    await job;
    expect(answer).toMatchObject({ status: "refused", reason: "check-timeout" });
    expect(m.calibrations.has(PHOTO)).toBe(false);
    expect(m.filesOf(PHOTO)).toEqual([]);
  });
});

describe("a question the photo's edge cuts off (#912)", () => {
  it("is not cropped, the preview names it, and every other question is cropped with its own answer", async () => {
    const size = { width: 1500, height: 1900 }, corners = uprightCorners(size, { width: W, height: H }, 70);
    const t = perspectiveTransform([{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }], corners)!;
    const left = Math.round(applyTransform(t, { x: 260, y: 0 }).x);
    const bytes = await photoJpeg(cutOut(photographed(drawn(true), size, corners, { shade: 0.2 }), { x: left, y: 0, width: size.width - left, height: size.height }));
    const m = setup({ bytes });
    const preview = await runScanCrops(m.store, ref, token(1));
    if (preview.status !== "ready") throw new Error(JSON.stringify(preview));
    expect(preview.cutOff).toEqual([1, 4]);
    expect(preview.crops.map((c) => c.number)).toEqual([2, 3, 5, 6]);
    expect(m.filesOf(PHOTO).sort()).toEqual(["straight", "crop-2", "crop-3", "crop-5", "crop-6"].map((p) => `${token(1)}-${p}.jpg`).sort());
    for (const n of [2, 3, 5, 6]) {
      const a = ANSWERS[n - 1];
      expect(readDigit(await cropRaster(m, `crop-${n}`, token(1)), shownBox(m, n), a.box), `crop ${n}`).toBe(a.digit);
    }
    const stored = await m.store.calibration(ref);
    expect(stored?.result).toMatchObject({ cutOff: [1, 4], calibration: { version: 2, placedBy: "qr", missingMarks: ["tl", "bl"] } });
    expect(await readScanPreview(m.store, ref)).toEqual(preview);
  });

  it("a whole photo names no question as cut off", async () => {
    const preview = await runScanCrops(setup().store, ref, token(1));
    expect(preview.status === "ready" && preview.cutOff).toBeFalsy();
  });
});

describe("readable QR with hidden marks", () => {
  const size = { width: 1500, height: 1900 };
  const corners = uprightCorners(size, { width: W, height: H }, 70);
  const code = { x: 90, y: 1430, width: 170, height: 170 };
  const answers = ANSWERS.map((a) => ({ ...a, box: { ...a.box, height: 225 } }));
  const fixture = (other = false, written = false, distant = false) => {
    const r = blankPage(W, H);
    for (const m of SCAN_MARKS) drawMark(r, m, POINTS[m]);
    drawPrintedContent(r);
    fillBox(r, 1010, 1430, 190, 190, 248);
    drawQr(r, code, pageUrl(other ? "other-page-token-001" : TOKEN));
    if (distant) drawDigit(r, { x: 840, y: 123, width: 55, height: 49 }, other ? 8 : 2);
    for (const [i, a] of answers.entries()) {
      for (let k = 0; k < 4; k++) drawDigit(r, { x: a.box.x + 24 + k * 49, y: a.box.y - 56, width: 44, height: 42 }, other ? 8 - k : (k + i) % 4);
      if (i !== 2) drawBoxOutline(r, a.box);
      if (written) drawDigit(r, a.box, other ? (a.digit + 3) % 10 : a.digit);
    }
    return r;
  };

  async function scan(sheet: ReturnType<typeof fixture>, cover = false, curl = 0, distant = false, faintPrint?: Box) {
    const original = fixture(false, false, distant);
    if (faintPrint) drawDigit(original, faintPrint, 8);
    const printed = await pagePng(original);
    const photo = faintPrint ? sheet : photographed(sheet, size, corners, { shade: 0.12 });
    const folded = curl ? curled(photo, curl, { edge: "right", reach: 0.65 }) : photo;
    if (curl) folded.data.set(photo.data.subarray(1450 * size.width), 1450 * size.width);
    const bytes = await photoJpeg(folded);
    const questions: ScanFrame["page"]["questions"] = answers.map((a, i) => ({
      number: i + 1, package: pkg(`q${i + 1}`), regions: [{ id: "a", kind: "box", box: a.box }],
    }));
    const m = setup({ bytes, questions, contract: { ...contract, fingerprints: { ...contract.fingerprints, image: await sha256Hex(printed) } } });
    m.printed.set("page.png", printed);
    if (cover) {
      m.photos.get(PHOTO)!.frame.page.others = ["other.png"];
      const alternate = fixture(!faintPrint, false, distant);
      if (faintPrint) {
        fillBox(alternate, 835, 118, 65, 60, 255);
        drawDigit(alternate, { x: 840, y: 123, width: 55, height: 49 }, 8);
      }
      m.printed.set("other.png", await pagePng(alternate));
    }
    const preview = await runScanCrops(m.store, ref, token(1));
    return { m, preview, result: (await m.store.calibration(ref))?.result };
  }

  function hideRight(sheet: ReturnType<typeof fixture>) {
    for (let y = 6; y < H; y += 18) fillBox(sheet, W - 64, y, 64, 13, 20);
  }

  it("crops every question behind hidden marks, including an outline-less answer", async () => {
    const sheet = fixture(false, true);
    hideRight(sheet);
    const far = answers[5];
    fillBox(sheet, far.box.x - 3, far.box.y - 7, far.box.width + 14, far.box.height + 14, 248);
    const shifted = { ...far.box, x: far.box.x + 6, y: far.box.y - 5 };
    drawBoxOutline(sheet, shifted);
    drawDigit(sheet, shifted, far.digit);
    const { m, preview, result } = await scan(sheet);
    expect(preview.status).toBe("ready");
    expect(result?.calibration).toMatchObject({ placedBy: "qr", hiddenMarks: ["tr", "br"] });
    expect(result?.held, JSON.stringify(result?.snaps)).toBeUndefined();
    expect(result?.crops?.map((c) => c.number)).toEqual([1, 2, 3, 4, 5, 6]);
    const snap = result?.snaps?.find((s) => s.number === 6);
    expect(snap).toBeDefined();
    const c = result!.crops!.find((c) => c.number === 6)!;
    const pageSize = { width: W, height: H };
    const projected = perspectiveTransform([{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }], corners)!;
    const truth = applyTransform(projected, shifted);
    const error = (box: Box) => {
      const p = photoPoint(result!.calibration!, pageSize, box);
      return Math.hypot(p.x - truth.x, p.y - truth.y);
    };
    expect(error(far.box)).toBeGreaterThan(4);
    expect(error(c.box)).toBeLessThanOrEqual(4);
    expect(readDigit(await cropRaster(m, "crop-6", token(1)), shownBox(m, c.number), c.box)).toBe(far.digit);
  }, 30_000);

  it("holds a frame beyond the snap window even when its horizontal stroke matches", async () => {
    const sheet = fixture(false, true), far = answers[5];
    hideRight(sheet);
    fillBox(sheet, far.box.x - 3, far.box.y - 3, far.box.width + 20, far.box.height + 6, 248);
    drawBoxOutline(sheet, { ...far.box, x: far.box.x + 12 });
    const { result } = await scan(sheet);
    expect(result?.held).toEqual([{ number: 6, issue: "alignment" }]);
    expect(result?.crops?.map((c) => c.number)).toEqual([1, 2, 3, 4, 5]);
  }, 30_000);

  it("records the region and ring scores when a covered corner holds an answer", async () => {
    const sheet = fixture(false, true), { box } = answers[5];
    hideRight(sheet);
    fillBox(sheet, box.x - 12, box.y - 66, box.width + 24, box.height + 76, 248);
    const { preview, result } = await scan(sheet);
    expect(preview.status).toBe("ready");
    const held = [{ number: 3, issue: "covered" }, { number: 6, issue: "covered" }];
    expect(result?.held).toEqual(held);
    expect(result?.details).toMatchObject({
      marks: { found: [0, 3], hidden: [1, 2], missing: [] },
      qrRead: 2, placement: 2, qrPatches: expect.any(Number), pageFit: { score: expect.any(Number), placement: 2 },
      covered: held.map(({ number }) => ({ question: number, region: 1, shown: 0, examined: 6, required: 5 })),
    });
    expect(result?.crops?.map((c) => c.number)).toEqual([1, 2, 4, 5]);
  }, 30_000);

  it("keeps the answer near one unreadable print cell when the rest of the sheet matches", async () => {
    const sheet = fixture(false, true, true);
    const { m, preview, result } = await scan(sheet, true, 0, true, { x: 1060, y: 740, width: 23, height: 24 });

    expect(preview).toMatchObject({ status: "ready" });
    expect(result?.held).toBeUndefined();
    expect(result?.crops?.map((c) => c.number)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(readDigit(await cropRaster(m, "crop-3", token(1)), shownBox(m, 3), answers[2].box)).toBe(answers[2].digit);
  });

  it("holds only the questions under a same-template sheet (#975)", async () => {
    const sheet = fixture(false, true), other = fixture(true, true);
    for (let y = 0; y < H; y++) sheet.data.set(other.data.subarray(y * W + 790, (y + 1) * W), y * W + 790);
    hideRight(sheet);
    const { m, preview, result } = await scan(sheet, true);
    expect(preview.status).toBe("ready");
    expect(result?.held).toEqual([{ number: 3, issue: "covered" }, { number: 6, issue: "covered" }]);
    expect(result?.crops?.map((c) => c.number)).toEqual([1, 2, 4, 5]);
    for (const c of result!.crops!) {
      expect(readDigit(await cropRaster(m, c.part, token(1)), shownBox(m, c.number), c.box)).toBe(answers[c.number - 1].digit);
    }
  }, 30_000);

  it("keeps a localized hold and files the whole photo when another suspect spot has no question", async () => {
    const sheet = fixture(false, true, true), other = fixture(true, true, true);
    for (let y = 0; y < H; y++) sheet.data.set(other.data.subarray(y * W + 790, (y + 1) * W), y * W + 790);
    hideRight(sheet);
    const { preview, result } = await scan(sheet, true, 0, true);
    expect(preview).toMatchObject({ status: "ready", original: true, crops: [] });
    expect(result?.held?.map((h) => h.number)).toEqual([3, 6]);
  }, 30_000);

  it("files the code of an unplaceable curl with the original photo and no crops", async () => {
    const sheet = fixture(false, true);
    hideRight(sheet);
    const { preview, result } = await scan(sheet, false, 700);
    expect(preview).toMatchObject({ status: "ready", original: true, crops: [] });
    expect(result?.review).toBeDefined();
    expect(result?.calibration).toBeUndefined();
  }, 30_000);
});
