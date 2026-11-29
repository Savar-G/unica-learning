import { join, resolve } from "node:path";
import { assertOutsideRepo, isPathInsideDir, prepareSafeOutputDir, writeSafeOutputFile } from "@/lib/reference-record";
import { parseImportJson, readRegularFileNoFollow } from "@/lib/reference-record/import-photos";
import { messageOf, symlinkIn } from "@/lib/reference-method/files";

// Every real file of a reference level is private. The command checks each folder and file that it is given before it
// reads or writes anything: no path inside the checkout (also through a link or in another letter case), no path in any
// other git checkout, and no link on the way.
export function checkPrivatePaths(repoRoot: string, paths: ReadonlyArray<readonly [option: string, path: string | undefined]>): string[] {
  const problems: string[] = [];
  for (const [option, path] of paths) {
    if (path === undefined) continue;
    if (path.trim() === "") {
      problems.push(`Refusing ${option}: give a path`);
      continue;
    }
    try {
      const link = symlinkIn(path);
      if (link) {
        problems.push(`Refusing ${option} ${path}: ${link} is a symlink. Give the real path`);
        continue;
      }
      assertOutsideRepo(resolve(path), repoRoot);
    } catch (err) {
      const why = messageOf(err).includes("Too many levels") ? messageOf(err) : "it must be a private folder outside every git checkout";
      problems.push(`Refusing ${option} ${path}: ${why}`);
    }
  }
  return problems;
}

// The output folder must not be an input folder, or inside one: a new file there would be read as an input.
export function checkOutputApart(out: string, inputs: ReadonlyArray<readonly [option: string, path: string | undefined]>): string[] {
  return inputs.flatMap(([option, dir]) =>
    dir !== undefined && isPathInsideDir(out, dir) ? [`Refusing --out ${out}: it must not be the ${option} folder or inside it`] : [],
  );
}

// One text file, read with no link followed. Null when it cannot be read.
export async function readTextFile(path: string): Promise<string | null> {
  const read = await readRegularFileNoFollow(resolve(path));
  return read.ok ? Buffer.from(read.bytes).toString("utf8") : null;
}

export type JsonRead = { ok: true; value: unknown } | { ok: false; problems: string[] };

// One JSON file, read with no link followed.
export async function readJsonFile(path: string, name: string): Promise<JsonRead> {
  const read = await readRegularFileNoFollow(resolve(path));
  if (!read.ok) return { ok: false, problems: [`${name}: ${read.message}`] };
  const problems: string[] = [];
  const json = parseImportJson(name, read.bytes, problems);
  return json.ok ? { ok: true, value: json.value } : { ok: false, problems };
}

// Writes the files of a report into the private folder, each with mode 0600. Nothing is written when the folder is wrong.
export function writePrivateFiles(outDir: string, files: ReadonlyArray<readonly [name: string, content: string]>, repoRoot: string): string[] {
  const dir = prepareSafeOutputDir(outDir, repoRoot);
  const written: string[] = [];
  for (const [name, content] of files) {
    const path = join(dir, name);
    writeSafeOutputFile(path, content, repoRoot);
    written.push(path);
  }
  return written;
}

export const jsonText = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
