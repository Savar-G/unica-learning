import { PINS } from "../render/pins";
import { openRenderer } from "../render/typst";
import { quickAssets, skipTypstTests, testAssets } from "./typst";
import { windowsTestAssets, windowsTestPin } from "./windows-typst";

const windows = process.platform === "win32" && process.arch === "x64";

export function skipBookRendering() {
  return !windows && skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1");
}

export function bookAssets(folder?: string) {
  if (windows) {
    const assets = windowsTestAssets();
    return { assets, pins: { ...PINS, targets: { [assets.target]: windowsTestPin } } };
  }
  return folder ? quickAssets(folder) : { assets: testAssets(), pins: PINS };
}

export function bookRenderer(folder?: string) {
  const { assets, pins } = bookAssets(folder);
  return openRenderer(assets, pins);
}
