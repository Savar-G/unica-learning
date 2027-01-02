import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { sha256 } from "@/lib/workbook-v2/hash";
import { installTypst } from "@/lib/workbook-v2/render/install";
import { PINS } from "@/lib/workbook-v2/render/pins";
import { typstTarget } from "@/lib/workbook-v2/render/typst";
import { windowsTestAssets, windowsTestPin } from "@/lib/workbook-v2/testing/windows-typst";

async function download(url: string): Promise<Uint8Array> {
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}.`);
  return new Uint8Array(await response.arrayBuffer());
}

async function installWindowsTestTypst() {
  const { program, target } = windowsTestAssets();
  const installed = await readFile(program).catch(() => null);
  if (installed && sha256(installed) === windowsTestPin.programSha256) return program;
  const archive = await download(`https://github.com/typst/typst/releases/download/v${PINS.version}/typst-${target}.zip`);
  if (sha256(archive) !== windowsTestPin.archiveSha256) throw new Error("Unexpected Windows Typst archive hash");
  await mkdir(dirname(program), { recursive: true });
  const work = await mkdtemp(join(dirname(program), "install-"));
  try {
    await writeFile(join(work, "typst.zip"), archive);
    await promisify(execFile)("tar.exe", ["-xf", "typst.zip", `typst-${target}/typst.exe`], { cwd: work });
    const unpacked = join(work, `typst-${target}`, "typst.exe");
    if (sha256(await readFile(unpacked)) !== windowsTestPin.programSha256) throw new Error("Unexpected Windows Typst program hash");
    await rename(unpacked, program);
    return program;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

const program = process.platform === "win32" && process.arch === "x64"
  ? await installWindowsTestTypst()
  : await installTypst({ home: homedir(), target: typstTarget(process.platform, process.arch), pins: PINS, download });
console.log(`Typst ${PINS.version} is at ${program}`);
