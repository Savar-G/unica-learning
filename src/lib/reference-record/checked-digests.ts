import { join } from "node:path";
import { writeSafeOutputFile } from "./output-guard";
import { isPlainObject, readJsonNote } from "./read-file";
import { isSourceRef } from "./validate";

export const CHECKED_DIGESTS_FILE = "checked-pages.digests";
export const AI_CHECKED_DIGESTS_FILE = "ai-checked-pages.digests";
type DigestFile = typeof CHECKED_DIGESTS_FILE | typeof AI_CHECKED_DIGESTS_FILE;

export const CHECK_RECORD_CHANGED_REASON = "record changed after the check" as const;
export const CHECK_PHOTO_CHANGED_REASON = "photo changed after the check" as const;
export const CHECK_PHOTO_MISSING_REASON = "photo of the check is missing" as const;
export const CHECK_PHOTO_MISMATCH_REASON = "photo does not match the photo list" as const;
export const CHECK_WITHOUT_DIGESTS_REASON = "checked before the photo check was saved" as const;
export const CHECK_NOT_MARKED_REASON = "check does not count any more (check the page again)" as const;

export const CHECK_PROBLEM_REASONS = [
  CHECK_RECORD_CHANGED_REASON,
  CHECK_PHOTO_CHANGED_REASON,
  CHECK_PHOTO_MISSING_REASON,
  CHECK_PHOTO_MISMATCH_REASON,
  CHECK_WITHOUT_DIGESTS_REASON,
  CHECK_NOT_MARKED_REASON,
] as const;
export type CheckProblemReason = (typeof CHECK_PROBLEM_REASONS)[number];

export interface CheckedDigest {
  record_sha256: string;
  photo_sha256: string;
}

export interface CheckedDigests {
  pages: Map<string, CheckedDigest>;
  checkedBefore: Set<string>;
}

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

function parseCheckedDigests(raw: unknown): CheckedDigests {
  if (!isPlainObject(raw) || raw.version !== 1) throw new Error("expected an object with version 1");
  if (!Array.isArray(raw.pages)) throw new Error("pages is not a list");
  if (!Array.isArray(raw.checked_before)) throw new Error("checked_before is not a list");
  const pages = new Map<string, CheckedDigest>();
  raw.pages.forEach((entry: unknown, i) => {
    if (!isPlainObject(entry) || !isSourceRef(entry.source_ref)) {
      throw new Error(`pages[${i}] has no valid source_ref`);
    }
    const { source_ref, record_sha256, photo_sha256 } = entry;
    if (pages.has(source_ref)) throw new Error(`pages[${i}] is a second entry for ${source_ref}`);
    for (const value of [record_sha256, photo_sha256]) {
      if (typeof value !== "string" || !SHA256_HEX_RE.test(value)) {
        throw new Error(`pages[${i}] (${source_ref}) has a digest that is not a SHA-256`);
      }
    }
    pages.set(source_ref, {
      record_sha256: record_sha256 as string,
      photo_sha256: photo_sha256 as string,
    });
  });
  const checkedBefore = new Set<string>();
  raw.checked_before.forEach((ref: unknown, i) => {
    if (!isSourceRef(ref)) throw new Error(`checked_before[${i}] is not a page id`);
    checkedBefore.add(ref);
  });
  return { pages, checkedBefore };
}

export function readCheckedDigests(finalDir: string, file: DigestFile = CHECKED_DIGESTS_FILE): CheckedDigests {
  return (
    readJsonNote(join(finalDir, file), parseCheckedDigests) ?? {
      pages: new Map(),
      checkedBefore: new Set(),
    }
  );
}

function formatCheckedDigests(digests: CheckedDigests): string {
  const pages = [...digests.pages].map(([source_ref, d]) => ({
    source_ref,
    record_sha256: d.record_sha256,
    photo_sha256: d.photo_sha256,
  }));
  return `${JSON.stringify({ version: 1, pages, checked_before: [...digests.checkedBefore] }, null, 2)}\n`;
}

export function writeCheckedDigests(
  finalDir: string,
  digests: CheckedDigests,
  repoRoot: string,
  file: DigestFile = CHECKED_DIGESTS_FILE,
): void {
  const badRef = [...digests.pages.keys(), ...digests.checkedBefore].find((ref) => !isSourceRef(ref));
  if (badRef !== undefined) {
    throw new Error(`Refusing to write ${file}: ${JSON.stringify(badRef)} is not a page id`);
  }
  writeSafeOutputFile(join(finalDir, file), formatCheckedDigests(digests), repoRoot);
}

export type PagePhoto =
  | { sha256: string }
  | { problem: typeof CHECK_PHOTO_MISSING_REASON | typeof CHECK_PHOTO_MISMATCH_REASON };

export function findCheckProblems(
  digest: CheckedDigest | undefined,
  now: { recordSha256: string; photo: PagePhoto },
): CheckProblemReason[] {
  if (digest === undefined) return [CHECK_WITHOUT_DIGESTS_REASON];
  const problems: CheckProblemReason[] = [];
  if (now.recordSha256 !== digest.record_sha256) problems.push(CHECK_RECORD_CHANGED_REASON);
  if ("problem" in now.photo) problems.push(now.photo.problem);
  else if (now.photo.sha256 !== digest.photo_sha256) problems.push(CHECK_PHOTO_CHANGED_REASON);
  return problems;
}

export function checkCheckedPages(args: {
  finalDir: string;
  statusByRef: ReadonlyMap<string, string>;
  recordSha256ByRef: ReadonlyMap<string, string>;
  plannedPhotos: ReadonlyMap<string, { sha256: string }>;
  problems: string[];
  reportCheckedRefs: ReadonlySet<string>;
}): void {
  let digests: CheckedDigests;
  try {
    digests = readCheckedDigests(args.finalDir);
  } catch (err) {
    args.problems.push(err instanceof Error ? err.message : String(err));
    return;
  }
  for (const [ref, recordSha256] of args.recordSha256ByRef) {
    const status = args.statusByRef.get(ref) ?? "machine_read";
    const digest = digests.pages.get(ref);
    const checkedBefore =
      digests.checkedBefore.has(ref) || (digest === undefined && args.reportCheckedRefs.has(ref));
    const lapsed = status !== "human_checked" && (checkedBefore || digest !== undefined);
    if (status !== "human_checked" && !lapsed) continue;
    const photo = args.plannedPhotos.get(ref);
    const causes = findCheckProblems(lapsed && checkedBefore ? undefined : digest, {
      recordSha256,
      photo: photo ?? { problem: CHECK_PHOTO_MISSING_REASON },
    });
    if (causes.length === 0) continue;
    const photoHint = photo === undefined ? " (give the prepared photos with --photos)" : "";
    const what = lapsed
      ? `a person checked this page before and its status is ${status} now`
      : "status.json says human_checked, but";
    args.problems.push(
      `${ref}: ${what}: ${causes.join("; ")}${photoHint}; run reference:compare, then a person runs reference:check for this page`,
    );
  }
}
