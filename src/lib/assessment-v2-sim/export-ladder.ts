import { readLadder } from "@/lib/workbook-v2-bank/ladder-reader";
import type { BankStore } from "@/lib/workbook-v2-bank/types";
import { SIM_LEVELS, extractLadderStructure, serializeRealLadder, type RealLadder } from "./real-ladder";

export type LadderExport = { ok: true; manifest: RealLadder; text: string; lines: string[] } | { ok: false; problems: string[] };

const inSim = (name: string) => /^(?:[1-9]|1[0-2])$/.test(name);

export async function exportRealLadder(store: BankStore): Promise<LadderExport> {
  const read = await readLadder(store);
  if (!read.ok) return { ok: false, problems: read.problems };
  let manifest: RealLadder;
  try {
    manifest = extractLadderStructure(read.ladder, read.versions);
  } catch (error) {
    return { ok: false, problems: [error instanceof Error ? error.message : String(error)] };
  }
  const real = manifest.levels.map((level) => level.name);
  const invented = Array.from({ length: SIM_LEVELS }, (_, i) => String(i + 1)).filter((name) => !real.includes(name));
  const outside = read.versions.map((pin) => pin.levelName).filter((name) => !inSim(name));
  const lines = [
    `Real structure: ${real.length > 0 ? `Levels ${real.join(", ")}` : "no level"} (${manifest.levels.reduce((n, level) => n + level.topics.length, 0)} topics).`,
    `Invented until frozen: ${invented.length > 0 ? `Levels ${invented.join(", ")}` : "no level"}.`,
    ...(outside.length > 0 ? [`Frozen but not on the 12-level simulation ladder, left out: ${outside.join(", ")}.`] : []),
  ];
  return { ok: true, manifest, text: serializeRealLadder(manifest), lines };
}
