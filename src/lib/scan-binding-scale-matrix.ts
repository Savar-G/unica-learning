import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import type { Raster } from "@/lib/scan-calibration";
import { sheetChecker } from "@/lib/scan-calibration";
import { normalizeScanPhoto } from "@/lib/scan-photo-image";
import { greyRaster, photoJpeg, photographed, rotatedCorners, uprightCorners } from "@/lib/scan-synthetic";
import type { Point } from "@/lib/workbook-print-contract";
import { calibrateAmong, chromium, createScanBindingContext, FULL, PAGE_SIZE, SIZE, written, type Real, type ScanBindingLevel } from "@/lib/scan-binding-chromium-harness";

export const PARTS = 3;

const SCALE_FILE = /^scan-binding-scale(?:-(\d+))?-chromium\.test\.ts$/;
export function partOfFile(name: string): number | null {
  const found = SCALE_FILE.exec(name);
  return found && Number(found[1] ?? 1);
}

export const matrixBooks = (full: boolean): [level: ScanBindingLevel, pages: number][] => [["U4", full ? 6 : 2], ["U16", full ? 12 : 3], ["U26", full ? 6 : 1]];

export function shownInPart(part: number, pages: number, full: boolean): number[] {
  const all = Array.from({ length: pages }, (_, i) => i);
  if (full) return part === 1 ? all : [];
  return all.filter((i) => i % PARTS === part - 1);
}

export function shownAt(condition: number, shown: number[], full: boolean): number[] {
  return full ? shown : shown.filter((page) => (page + condition) % 2 === 0);
}

export function wrongPagesFor<T>(others: T[], condition: number, full: boolean): T[] {
  if (full) return others;
  const start = Math.floor(condition / 2) * 2;
  return [...new Set([0, 1].map((k) => others[(start + k) % others.length]))];
}

export interface MatrixCondition { scale: number; angle: string; corners: Point[] }
export function matrixConditions(full: boolean): MatrixCondition[] {
  const margin = (share: number) => (SIZE.height - share * SIZE.height) / 2;
  const centre = { x: SIZE.width / 2, y: SIZE.height / 2 };
  const upright = (share: number) => uprightCorners(SIZE, PAGE_SIZE, margin(share));
  const tilted = (share: number) => { const c = upright(share); return [{ x: c[0].x + 90, y: c[0].y + 30 }, { x: c[1].x - 90, y: c[1].y + 30 }, c[2], c[3]]; };
  const turned = (share: number) => rotatedCorners(upright(share), 7, centre);
  return (full ? [0.5, 0.6, 0.7, 0.77, 0.85, 0.95] : [0.5, 0.77, 0.95]).flatMap((scale) => [
    { scale, angle: "upright", corners: upright(scale) },
    ...(scale <= 0.85 ? [{ scale, angle: "rotated 7 degrees", corners: turned(scale) }, { scale, angle: "tilted", corners: tilted(scale) }] : []),
  ]);
}

const PART_LIMIT = 660_000;

export function describeMatrixPart(fileUrl: string) {
  const part = partOfFile(fileURLToPath(fileUrl).split(/[\\/]/).at(-1)!)!;
  const ctx = createScanBindingContext();
  afterAll(() => ctx.close());

  it.runIf(process.env.CI)("has a browser in CI", () => expect(Boolean(chromium)).toBe(true));

  describe.skipIf(!chromium || (FULL && part > 1))(`telling pages apart at every scale, part ${part}`, () => {
    it("over scale and angle: no other page ever calibrates, and each right page the upload accepts does", async () => {
      const full = FULL;
      const pages: Real[] = [];
      for (const [level, count] of matrixBooks(full)) pages.push(...(await ctx.realPages(level, ["Day 1", "Day 2"], count)).filter((p) => p.contract));
      expect(pages.length, "pages of the matrix").toBe(full ? 24 : 6);
      const shownPages = (at: number) => shownAt(at, shownInPart(part, pages.length, full), full).map((i) => pages[i]);
      const greys = pages.map((p) => p.grey);
      const asked: string[] = [];
      const among = (c: MatrixCondition, photo: { of: Real; raster: Raster }, p: Real) => {
        asked.push(`${c.scale} ${c.angle} ${photo.of.key} against ${p.key}`);
        return calibrateAmong(photo.raster, p, greys);
      };
      const conditions = matrixConditions(full);
      const right: { page: string; scale: number; angle: string; uploadReads: boolean; status: string; reason: string | null }[] = [];
      const wrong: { photo: string; against: string; scale: number; angle: string; status: string; reason: string | null; sheetStops?: boolean }[] = [];
      const wrongFor = (at: number, shown: Real) => wrongPagesFor(pages.filter((p) => p !== shown), at, full);
      for (const [at, c] of conditions.entries()) for (const shown of shownPages(at)) {
        const bytes = await photoJpeg(photographed(written(shown, (i) => (i * 3 + 1) % 10), SIZE, c.corners, { shade: 0.2 }));
        const normalized = await normalizeScanPhoto(bytes).catch(() => null);
        const uploadReads = normalized?.token === shown.token;
        const photo = { of: shown, raster: await greyRaster(normalized ? normalized.bytes : bytes) };
        const own = among(c, photo, shown);
        right.push({ page: shown.key, scale: c.scale, angle: c.angle, uploadReads, status: own.status, reason: own.status === "calibrated" ? null : own.reason });
        for (const against of wrongFor(at, shown)) {
          const r = among(c, photo, against);
          const reason = r.status === "calibrated" ? null : r.reason;
          const sheetStops = reason === "qr-mismatch" && own.status === "calibrated"
            ? sheetChecker({ photo: photo.raster, printed: against.grey, transform: own.calibration.transform, writing: against.writing })(greys).verdict !== "this-page" : undefined;
          wrong.push({ photo: shown.key, against: against.key, scale: c.scale, angle: c.angle, status: r.status, reason, sheetStops });
        }
      }
      const accepted = right.filter((r) => r.uploadReads);
      const byCondition = conditions.map(({ scale, angle }) => {
        const rows = right.filter((r) => r.scale === scale && r.angle === angle), read = rows.filter((r) => r.uploadReads);
        const others = wrong.filter((r) => r.scale === scale && r.angle === angle);
        return {
          pageFill: Math.round(scale * 100), angle, rightPages: rows.length, uploadReads: read.length,
          rightAccepted: read.filter((r) => r.status === "calibrated").length,
          falseRefusals: read.filter((r) => r.status !== "calibrated").length,
          wrongPages: others.length, wrongAccepted: others.filter((r) => r.status === "calibrated").length,
          passedInkStoppedByQr: others.filter((r) => r.reason === "qr-mismatch").length,
          nearTwinsAlsoStoppedBySheet: others.filter((r) => r.sheetStops).length,
        };
      });
      const summary = {
        pages: pages.length, conditions: conditions.length, right: right.length, uploadReads: accepted.length,
        calibratedOfRead: accepted.filter((r) => r.status === "calibrated").length,
        falseRefusals: accepted.filter((r) => r.status !== "calibrated").length,
        wrong: wrong.length, falseAccepts: wrong.filter((r) => r.status === "calibrated").length,
        passedInkStoppedByQr: wrong.filter((r) => r.reason === "qr-mismatch").length,
        nearTwinsSheetChecked: wrong.filter((r) => r.sheetStops !== undefined).length,
        nearTwinsAlsoStoppedBySheet: wrong.filter((r) => r.sheetStops).length,
        refusedOtherwise: wrong.filter((r) => r.status !== "calibrated" && r.reason !== "page-mismatch" && r.reason !== "qr-mismatch").length,
      };
      console.info(`[scan-matrix] part ${part}: ${JSON.stringify(summary)}`);
      if (process.env.SCAN_MATRIX_OUT) writeFileSync(process.env.SCAN_MATRIX_OUT, `${JSON.stringify({ summary, byCondition, nearTwins: wrong.filter((r) => r.reason === "qr-mismatch"), falseRefusals: accepted.filter((r) => r.status !== "calibrated"), uploadCannotRead: right.filter((r) => !r.uploadReads).map((r) => ({ page: r.page, scale: r.scale, angle: r.angle, status: r.status })) }, null, 2)}\n`);
      const quick = ["0.5 upright", "0.5 rotated 7 degrees", "0.5 tilted", "0.77 upright", "0.77 rotated 7 degrees", "0.77 tilted", "0.95 upright"];
      const expected = full ? conditions.map((c) => `${c.scale} ${c.angle}`) : quick;
      expect(expected.length).toBe(full ? 16 : 7);
      expect(right.map((r) => `${r.scale} ${r.angle} ${r.page}`)).toEqual(expected.flatMap((c, at) => shownPages(at).map((p) => `${c} ${p.key}`)));
      expect(wrong.map((r) => `${r.scale} ${r.angle} ${r.photo} against ${r.against}`))
        .toEqual(expected.flatMap((c, at) => shownPages(at).flatMap((p) => wrongFor(at, p).map((q) => `${c} ${p.key} against ${q.key}`))));
      expect(asked).toEqual(expected.flatMap((c, at) => shownPages(at).flatMap((p) => [p, ...wrongFor(at, p)].map((q) => `${c} ${p.key} against ${q.key}`))));
      expect(new Set(pages.map((p) => p.key)).size).toBe(pages.length);
      expect(summary.falseAccepts, JSON.stringify(summary)).toBe(0);
      expect(summary.falseRefusals, JSON.stringify(accepted.filter((r) => r.status !== "calibrated"))).toBe(0);
      expect(summary.uploadReads, JSON.stringify(summary)).toBeGreaterThan(0);
      expect(summary.passedInkStoppedByQr / summary.wrong, JSON.stringify(summary)).toBeLessThan(0.05);
      if (full) expect(summary.nearTwinsSheetChecked, JSON.stringify(summary)).toBeGreaterThan(0);
      expect(wrong.filter((r) => r.sheetStops === false), "near twins the sheet check passes").toEqual([]);
    }, FULL ? 3_600_000 : PART_LIMIT);
  });
  return ctx;
}
