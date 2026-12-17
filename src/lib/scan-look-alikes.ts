import { createHash } from "node:crypto";
import { prepareLookAlike } from "@/lib/scan-calibration";
import { decodeScanRaster } from "@/lib/scan-raster-decode";
import type { Box, PagePrintContract } from "@/lib/workbook-print-contract";

export interface LookAlikePage {
  id: string;
  image_path: string | null;
}

/** Called only with the source page and the same-kind, same-size pages of its book. */
export function lookAlikeKey(
  pages: readonly LookAlikePage[], source: LookAlikePage, contract: PagePrintContract, writing: readonly Box[],
): string {
  const members = pages.map(({ id, image_path }) => [id, image_path]).sort(([a], [b]) => (a ?? "").localeCompare(b ?? ""));
  const boxes = writing.map(({ x, y, width, height }) => [x, y, width, height]).sort((a, b) =>
    a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3]);
  const { layout, fingerprints } = contract;
  // Bump this version if the page-to-page test or its inputs change.
  return createHash("sha256").update(JSON.stringify([1, members, source.id, fingerprints.image,
    layout ? [layout.version, layout.side] : null, boxes])).digest("hex");
}

const READ_CONCURRENCY = 8;

/** Compare one page type and image size. A null list means all candidates must be checked. */
export async function findLookAlikes(
  pages: readonly { id: string; size: { width: number; height: number }; writing: readonly Box[]; layout?: PagePrintContract["layout"] }[],
  read: (id: string) => Promise<Uint8Array>,
  checkBudget: () => void = () => {},
): Promise<Map<string, string[] | null>> {
  const preparedList = new Array<ReturnType<typeof prepareLookAlike> | undefined>(pages.length);
  let gridBytes = 0;
  let nextIndex = 0;
  let overMemory = false;
  let failed = false;

  async function worker() {
    while (!overMemory && !failed) {
      const index = nextIndex++;
      if (index >= pages.length) return;
      const page = pages[index];
      try {
        checkBudget();
        const bytes = await read(page.id);
        if (overMemory || failed) return;
        checkBudget();
        const raster = await decodeScanRaster(bytes, 1);
        if (overMemory || failed) return;
        checkBudget();
        if (raster.width !== page.size.width || raster.height !== page.size.height) throw new Error("look-alikes: page size changed");
        const print = prepareLookAlike(raster, page.writing, page.layout);
        gridBytes += print.grid.byteLength;
        // Keep at most 256 MiB of page grids in the worker.
        if (gridBytes > 256 * 1024 * 1024) {
          overMemory = true;
          preparedList.fill(undefined);
          return;
        }
        preparedList[index] = print;
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  }

  const concurrency = Math.min(READ_CONCURRENCY, pages.length);
  if (concurrency > 0) {
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
  }
  if (overMemory) return new Map();

  const prepared = new Map<string, ReturnType<typeof prepareLookAlike>>();
  for (let i = 0; i < pages.length; i++) {
    const print = preparedList[i];
    if (print) prepared.set(pages[i].id, print);
  }
  const result = new Map<string, string[] | null>();
  for (const [id, source] of prepared) {
    const matches: string[] = [];
    for (const [other, page] of prepared) {
      checkBudget();
      if (other === id || !source.matches?.(page.grid)) continue;
      matches.push(other);
      if (matches.length > 2) break;
    }
    result.set(id, matches.length > 2 ? null : matches);
  }
  return result;
}

export function selectLookAlikePaths(
  candidates: readonly (LookAlikePage & { workbook_id: string })[],
  source: LookAlikePage & { workbook_id: string },
  contract: PagePrintContract,
  writing: readonly Box[],
  list: { comparison_key: string; look_alike_ids: string[] } | null,
): string[] {
  if (list) {
    const own = candidates.filter((p) => p.workbook_id === source.workbook_id);
    const ids = new Set(list.look_alike_ids);
    if (ids.size <= 2 && ids.size === list.look_alike_ids.length
      && own.filter((p) => ids.has(p.id)).length === ids.size
      && list.comparison_key === lookAlikeKey([source, ...own], source, contract, writing)) {
      return candidates.flatMap((p) => p.image_path && (p.workbook_id !== source.workbook_id || ids.has(p.id)) ? [p.image_path] : []);
    }
  }
  return candidates.flatMap((p) => p.image_path ? [p.image_path] : []);
}
