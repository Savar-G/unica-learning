import { lstatSync } from "node:fs";
import { join } from "node:path";
import {
  CHECK_NOT_MARKED_REASON,
  CHECK_PHOTO_MISMATCH_REASON,
  CHECK_PHOTO_MISSING_REASON,
  findCheckProblems,
  loadReportSummary,
  parseStrictUtf8Json,
  readCheckedDigests,
  readRegularFileIfExists,
  readRegularFileNoFollow,
  readStatusMap,
  sha256Hex,
  validateReferenceRecord,
  writeCheckedDigests,
  type CheckedDigests,
  type CheckProblemReason,
  type PagePhoto,
  type ReferenceRecord,
  type ReportDigests,
  type TranscriptStatus,
} from "@/lib/reference-record";
import { fileSlugFromRef } from "./answers";
import type { PhotosManifest } from "./prepare";

export interface CheckedPages {
  status: ReadonlyMap<string, TranscriptStatus>;
  digests: CheckedDigests;
  refs: Set<string>;
  reported: ReadonlyMap<string, ReportDigests>;
}

export function loadCheckedPages(finalDir: string): CheckedPages {
  const status = readStatusMap(finalDir) ?? new Map<string, TranscriptStatus>();
  const digests = readCheckedDigests(finalDir);
  const report = loadReportSummary(finalDir);
  const refs = new Set<string>([
    ...[...status.keys()].filter((ref) => status.get(ref) === "human_checked"),
    ...digests.pages.keys(),
    ...digests.checkedBefore,
    ...report.checkedRefs,
  ]);
  return { status, digests, refs, reported: withDamagedRecords(finalDir, report.digests, status.keys()) };
}

export function loadExistingFinalRecord(filePath: string): ReferenceRecord | null {
  const bytes = readRegularFileIfExists(filePath);
  if (bytes === null) return null;
  try {
    const check = validateReferenceRecord(parseStrictUtf8Json(bytes));
    return check.ok ? check.record : null;
  } catch {
    return null;
  }
}

export function isDamagedFinalRecord(filePath: string): boolean {
  return fileExists(filePath) && loadExistingFinalRecord(filePath) === null;
}

const NO_HASH_OF_DAMAGED_RECORD = "no hash, the record was damaged";

function withDamagedRecords(
  finalDir: string,
  reported: ReadonlyMap<string, ReportDigests>,
  statusRefs: Iterable<string>,
): ReadonlyMap<string, ReportDigests> {
  const next = new Map(reported);
  for (const ref of new Set([...reported.keys(), ...statusRefs])) {
    const digests = reported.get(ref) ?? { record: null, photo: null, finalPhoto: null };
    if (digests.record === null && isDamagedFinalRecord(finalRecordPath(finalDir, ref))) {
      next.set(ref, { ...digests, record: NO_HASH_OF_DAMAGED_RECORD });
    }
  }
  return next;
}

export function finalFileName(ref: string): string {
  return `${fileSlugFromRef(ref)}.json`;
}

export function finalFileKey(ref: string): string {
  return finalFileName(ref).toLowerCase();
}

export function finalFileGuard(refs: Iterable<string>): (ref: string) => boolean {
  const keys = new Set([...refs].map(finalFileKey));
  return (ref) => keys.has(finalFileKey(ref));
}

function finalRecordPath(finalDir: string, ref: string): string {
  return join(finalDir, finalFileName(ref));
}

export function fileExists(filePath: string): boolean {
  try {
    lstatSync(filePath);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
}

export function keptCheckedRefs(finalDir: string, checked: CheckedPages): Set<string> {
  return new Set([...checked.refs].filter((ref) => fileExists(finalRecordPath(finalDir, ref))));
}

export function keptPhotoDigests(finalDir: string, checked: CheckedPages): string[] {
  const kept = keptCheckedRefs(finalDir, checked);
  return [...checked.digests.pages].filter(([ref]) => kept.has(ref)).map(([, d]) => d.photo_sha256);
}

export function checkedRefsForPhoto(
  finalDir: string,
  checked: CheckedPages,
  photoSha256: string,
): string[] {
  const kept = keptCheckedRefs(finalDir, checked);
  return [...checked.digests.pages]
    .filter(([ref, d]) => d.photo_sha256 === photoSha256 && kept.has(ref))
    .map(([ref]) => ref);
}

export function rememberKeptPages(
  finalDir: string,
  checked: CheckedPages,
  kept: ReadonlySet<string>,
  repoRoot: string,
): void {
  const { pages, checkedBefore } = checked.digests;
  const next: CheckedDigests = {
    pages: new Map([...pages].filter(([ref]) => kept.has(ref))),
    checkedBefore: new Set([...kept].filter((ref) => !pages.has(ref))),
  };
  const same =
    next.pages.size === pages.size &&
    next.checkedBefore.size === checkedBefore.size &&
    [...next.checkedBefore].every((ref) => checkedBefore.has(ref));
  if (!same) writeCheckedDigests(finalDir, next, repoRoot);
}

export function pagePhoto(photosDir: string, manifest: PhotosManifest, ref: string): PagePhoto {
  const entry = manifest.photos.find((p) => p.source_ref === ref);
  const bytes = entry ? readRegularFileIfExists(join(photosDir, entry.file)) : null;
  if (!entry || bytes === null) return { problem: CHECK_PHOTO_MISSING_REASON };
  const sha256 = sha256Hex(bytes);
  return sha256 === entry.sha256 ? { sha256 } : { problem: CHECK_PHOTO_MISMATCH_REASON };
}

export function pageCheckProblems(opts: {
  finalDir: string;
  checked: CheckedPages;
  ref: string;
  photo: PagePhoto;
}): CheckProblemReason[] {
  const { finalDir, checked, ref, photo } = opts;
  const problems = findCheckProblems(checked.digests.pages.get(ref), {
    recordSha256: sha256Hex(readRegularFileNoFollow(finalRecordPath(finalDir, ref))),
    photo,
  });
  const marked = checked.status.get(ref) === "human_checked";
  return problems.length === 0 && !marked ? [CHECK_NOT_MARKED_REASON] : problems;
}

