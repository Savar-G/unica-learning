import { chmod, lstat, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { sha256 } from "../hash";
import { RenderError } from "../renderer";
import { installTypst } from "./install";
import { PINS, type Pins } from "./pins";
import { readRegularFile } from "./regular-file";
import { drawingFiles, type RenderAssets } from "./typst";

export const VERCEL_TYPST_TARGET = "x86_64-unknown-linux-musl";

const MODE = 0o755;

export function bundledTypstRelPath(version: string = PINS.version, target: string = VERCEL_TYPST_TARGET): string {
  return `.workbook-v2/typst/${version}/${target}/typst`;
}

export function workbookV2TraceFiles(pins: Pins = PINS): readonly string[] {
  return [
    `./${bundledTypstRelPath(pins.version, VERCEL_TYPST_TARGET)}`,
    "./src/lib/workbook-v2/render/page.typ",
    "./src/lib/workbook-v2/render/cover.typ",
    "./src/lib/workbook-v2/render/fonts/**",
    "./THIRD_PARTY_NOTICES.md",
    "./node_modules/qrcode/license",
    "./node_modules/jsqr/LICENSE",
  ];
}

// External (Vercel Serverless): function bundle directories are read-only and only the temp folder is writable.
export function vercelAssets(root: string, pins: Pins = PINS): RenderAssets {
  return {
    program: join(root, ".workbook-v2", "typst", pins.version, VERCEL_TYPST_TARGET, "typst"),
    target: VERCEL_TYPST_TARGET,
    ...drawingFiles(root),
    copyIfNotExecutable: true,
  };
}

export interface StageTypstInput {
  root: string;
  home: string;
  pins?: Pins;
  download: (url: string) => Promise<Uint8Array>;
}

export interface StageTypstResult {
  path: string;
  bytes: number;
  reused: boolean;
}

async function makeFolders(root: string, place: string): Promise<void> {
  let folder = root;
  for (const part of relative(root, place).split(sep)) {
    folder = join(folder, part);
    await mkdir(folder).catch(() => undefined);
    if (!(await lstat(folder)).isDirectory()) throw new RenderError(`${folder} must be a folder.`);
  }
}

export async function stageBundledTypst({ root, home, pins = PINS, download }: StageTypstInput): Promise<StageTypstResult> {
  const pin = pins.targets[VERCEL_TYPST_TARGET];
  if (!pin) throw new RenderError(`The workbook engine has no pinned Typst for ${VERCEL_TYPST_TARGET}.`);
  const dest = vercelAssets(root, pins).program;
  await makeFolders(root, dirname(dest));
  const existing = await readRegularFile(dest);
  if (existing && sha256(existing) === pin.programSha256) {
    await chmod(dest, MODE);
    return { path: dest, bytes: existing.byteLength, reused: true };
  }

  const cached = await installTypst({ home, target: VERCEL_TYPST_TARGET, pins, download });
  const bytes = await readRegularFile(cached);
  if (!bytes || sha256(bytes) !== pin.programSha256) {
    throw new RenderError(`The cached program ${cached} is not the pinned Typst ${pins.version} for ${VERCEL_TYPST_TARGET}.`);
  }

  const work = await mkdtemp(join(dirname(dest), ".stage-"));
  try {
    const temp = join(work, "typst");
    await writeFile(temp, bytes);
    await chmod(temp, MODE);
    await rename(temp, dest);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  return { path: dest, bytes: bytes.byteLength, reused: false };
}
