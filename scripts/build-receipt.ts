import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { homedir } from "node:os";
import { sha256 } from "@/lib/workbook-v2/hash";
import { COVER_FONTS, PINS } from "@/lib/workbook-v2/render/pins";
import { openRenderer, projectAssets } from "@/lib/workbook-v2/render/typst";
import { bundledTypstRelPath, VERCEL_TYPST_TARGET } from "@/lib/workbook-v2/render/vercel";
import { smallPages } from "@/lib/workbook-v2/testing/sample";

const root = process.cwd();
const server = ".next/server";
const routes = JSON.parse(readFileSync(server + "/app-paths-manifest.json", "utf8")) as Record<string, string>;
const trace = server + "/" + routes["/api/workbook-v2-publish/route"] + ".nft.json";
const files = new Set((JSON.parse(readFileSync(trace, "utf8")).files as string[]).map(f => resolve(dirname(trace), f)));
function checked(file: string, pin?: string) {
  if (!files.has(resolve(file))) throw Error("Missing in deployed renderer trace: " + file);
  const hash = sha256(readFileSync(file));
  if (pin && hash !== pin) throw Error("Incorrect pinned bytes: " + file);
  return [file, hash];
}
const assets = [
  checked(bundledTypstRelPath(), PINS.targets[VERCEL_TYPST_TARGET].programSha256),
  checked("src/lib/workbook-v2/render/page.typ"),
  checked("src/lib/workbook-v2/render/cover.typ"),
  ...Object.entries({ ...PINS.fonts, ...COVER_FONTS }).map(([font, hash]) => checked("src/lib/workbook-v2/render/fonts/" + font, hash)),
];
const renderer = await openRenderer(projectAssets(root, homedir(), process.platform, process.arch));
const { pdf } = await renderer.render(smallPages());
if (Buffer.from(pdf).subarray(0, 5).toString() !== "%PDF-") throw Error("Invalid fixture PDF");
const digest = (value: unknown) => sha256(Buffer.from(JSON.stringify(value)));
console.log("Build receipt " + JSON.stringify({
  routes: digest(Object.entries(routes).sort()), assets: digest(assets), pdf: sha256(pdf),
  voice: sha256(readFileSync("worker/maya-voice/dist/main.mjs")),
}));
