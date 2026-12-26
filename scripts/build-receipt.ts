import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { sha256 } from "@/lib/workbook-v2/hash";
import { openCoverRenderer } from "@/lib/workbook-v2/render/cover";
import { COVER_FONTS, PINS } from "@/lib/workbook-v2/render/pins";
import { openRenderer } from "@/lib/workbook-v2/render/typst";
import { bundledTypstRelPath, vercelAssets, VERCEL_TYPST_TARGET } from "@/lib/workbook-v2/render/vercel";
import { smallPages } from "@/lib/workbook-v2/testing/sample";

const server = ".next/server";
const routes = JSON.parse(readFileSync(server + "/app-paths-manifest.json", "utf8")) as Record<string, string>;
const traces = ["/api/workbook-v2-publish/route", "/api/admin/workbooks/[id]/cover/route"].map(route => {
  const trace = server + "/" + routes[route] + ".nft.json";
  return new Set((JSON.parse(readFileSync(trace, "utf8")).files as string[]).map(f => resolve(dirname(trace), f)));
});
function checked(file: string, pin?: string) {
  if (!traces.every(files => files.has(resolve(file)))) throw Error("Missing in deployed renderer trace: " + file);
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
const deployed = mkdtempSync(join(tmpdir(), "deployed-"));
for (const [file] of assets) cpSync(file, join(deployed, file));
const { pdf } = await (await openRenderer(vercelAssets(deployed))).render(smallPages());
const cover = await (await openCoverRenderer(vercelAssets(deployed))).render({
  child: "Ava",
  front: { brand: "Unica Learning", headline: { lead: "Level ", mark: "3" }, book: "Book 1", topic: "Division", label: "Placement", paragraph: "This workbook includes:", bullets: ["Times tables"] },
  plan: {
    title: "Plan", continued: "Plan, continued", head: { day: "Day", topic: "Topic", pages: "Pages" },
    rows: [{ day: "Day 1", topic: "Times tables", short: "Times tables", pages: "1" }],
    howTitle: "How each day works", steps: ["Time log", "Work in order", "Scan pages"].map(title => ({ title, body: title })), note: { lead: "Note:", body: "Ask Maya." },
  },
});
rmSync(deployed, { recursive: true });
if (cover.problems.length) throw Error("Invalid fixture cover: " + cover.problems.join(" "));
for (const drawn of [pdf, cover.pdf]) if (Buffer.from(drawn).subarray(0, 5).toString() !== "%PDF-") throw Error("Invalid fixture PDF");
const digest = (value: unknown) => sha256(Buffer.from(JSON.stringify(value)));
console.log("Build receipt " + JSON.stringify({
  routes: digest(Object.entries(routes).sort()), assets: digest(assets), pdf: sha256(pdf),
  voice: sha256(readFileSync("worker/maya-voice/dist/main.mjs")),
}));
