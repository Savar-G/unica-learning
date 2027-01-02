import { homedir } from "node:os";
import { PINS } from "../render/pins";
import { drawingFiles, typstProgram } from "../render/typst";

export const windowsTestTarget = "x86_64-pc-windows-msvc";
export const windowsTestPin = {
  archiveSha256: "19ce3551153c2fe7ee9fa2f95208310c8f4d3209fedb699e0333faf8913f6736",
  programSha256: "081217a463adb006f8894b44227fe4b9c9e91fc85f5463d5948e8370db9bb31e",
};

export function windowsTestAssets() {
  if (PINS.version !== "0.15.1") throw new Error("Update the Windows test hashes for Typst " + PINS.version);
  return {
    ...drawingFiles(process.cwd()),
    target: windowsTestTarget,
    program: typstProgram(homedir(), windowsTestTarget, PINS.version) + ".exe",
  };
}
