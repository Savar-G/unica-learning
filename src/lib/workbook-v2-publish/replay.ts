import { buildBook, PART_OF_BOOK, planBook, wholeBook, type BookCheckOptions, type BuildInput } from "@/lib/workbook-v2/build/build-book";
import { REPEAT_APPROVAL_MISMATCH, validRepeatApproval } from "./approved-request";
import { ENGINE_VERSION } from "@/lib/workbook-v2/contract";
import { TEMPLATES } from "@/lib/workbook-v2/layout/templates";
import { SHAPES } from "@/lib/workbook-v2/shapes";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import type { Renderer } from "@/lib/workbook-v2/renderer";
import { fontHashes, rendererVersion } from "./contract-writer";
import type { SavedInput } from "./input";
import { hasNativeProof, readNativeLayout, type NativeLayout } from "./native-layout";

export interface ReplayExpected {
  inputHash: string;
  engineVersion: string;
  rendererVersion: string;
  fontHashes: Record<string, string>;
  pdfSha256: string;
  pageSha256s: string[];
  expectedSnapshotHash?: string;
  pageModelSha256s?: string[];
}

export interface StoredReplayEvidence {
  snapshotId: string;
  reservation: () => Promise<{ digest: string; composed: boolean }>;
  pdf: () => Promise<Uint8Array | null>;
  pages: readonly { number: number; image: () => Promise<Uint8Array | null>; model?: unknown }[];
  print: (layout: NativeLayout) => Promise<readonly string[]>;
}

export const REPLAY_CAUSES = ["input-format", "plan", "snapshot", "input-hash", "approval", "engine", "renderer", "font", "build", "page-count", "page-model", "page-pixels", "pdf", "contract"] as const;
export type ReplayCause = (typeof REPLAY_CAUSES)[number];

export interface FirstDifference { kind: ReplayCause; message: string; details?: { expected?: string; actual?: string; page?: number; name?: string } }

export type ReplayResult =
  | { ok: true; pdfSha256: string; pages: number; buildMs: number; stored?: true }
  | { ok: false; differences: string[]; firstDifference: FirstDifference };

const isPlainObject = (v: unknown): v is Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};

function readChecks(raw: unknown): BookCheckOptions | undefined | string {
  if (raw === undefined) return undefined;
  if (isPlainObject(raw) && raw.book === "part" && Object.keys(raw).length === 1) return PART_OF_BOOK;
  if (isPlainObject(raw) && raw.book === "whole" && Object.keys(raw).length === 2 && Number.isSafeInteger(raw.pagesPerDay)) return wholeBook(raw.pagesPerDay as number);
  if (isPlainObject(raw) && raw.book === "whole" && Object.keys(raw).length === 3 && Number.isSafeInteger(raw.pagesPerDay)
      && isPlainObject(raw.volume) && Number.isSafeInteger(raw.volume.days) && (raw.volume.part === 1 || raw.volume.part === 2))
    return wholeBook(raw.pagesPerDay as number, { days: raw.volume.days as number, part: raw.volume.part });
  return 'the checks of the saved input are not { "book": "part" } or { "book": "whole", "pagesPerDay": a whole number }';
}

export const STORED_BOOK = { sealedProofSides: true } as const;

export const planStoredBook = (saved: Pick<BuildInput, "snapshot" | "book">) =>
  planBook({ snapshot: saved.snapshot, book: saved.book }, SHAPES, TEMPLATES, STORED_BOOK);

export function readSavedInput(raw: unknown): SavedInput | string {
  if (!isPlainObject(raw) || raw.format !== 1 || !isPlainObject(raw.book) || raw.snapshot === undefined) return "the saved input is not a v2 book input of format 1";
  const checks = readChecks(raw.checks);
  if (typeof checks === "string") return checks;
  if (isPlainObject(raw.approval) && Object.hasOwn(raw.approval, "repeatApproval")
      && (checks?.book !== "whole" || !isPlainObject(raw.approval.composition) || !validRepeatApproval(raw.approval.repeatApproval))) {
    return REPEAT_APPROVAL_MISMATCH;
  }
  return { ...(raw as unknown as SavedInput), ...(checks ? { checks } : {}) };
}

export function checksOf(saved: Pick<SavedInput, "checks" | "approval">, checks = saved.checks ?? PART_OF_BOOK): BookCheckOptions {
  return saved.approval?.repeatApproval ? { ...checks, earlierSheetRepeats: saved.approval.repeatApproval.occurrences } : checks;
}

const isNonEmptyString = (v: unknown): v is string => typeof v === "string" && v !== "";

export function readReplayExpected(raw: unknown): ReplayExpected | string {
  if (!isPlainObject(raw)) return "the expected replay must be an object";
  if (!isNonEmptyString(raw.inputHash)) return "the expected replay needs a non-empty inputHash";
  if (!isNonEmptyString(raw.engineVersion)) return "the expected replay needs a non-empty engineVersion";
  if (!isNonEmptyString(raw.rendererVersion)) return "the expected replay needs a non-empty rendererVersion";
  if (!isPlainObject(raw.fontHashes) || !Object.values(raw.fontHashes).every(isNonEmptyString)) return "the expected replay needs fontHashes as a map of strings";
  if (!isNonEmptyString(raw.pdfSha256)) return "the expected replay needs a non-empty pdfSha256";
  if (!Array.isArray(raw.pageSha256s) || raw.pageSha256s.length === 0 || !raw.pageSha256s.every(isNonEmptyString)) {
    return "the expected replay needs pageSha256s as a non-empty list of hashes";
  }
  if (raw.expectedSnapshotHash !== undefined && !isNonEmptyString(raw.expectedSnapshotHash)) {
    return "expectedSnapshotHash must be a non-empty string when present";
  }
  if (raw.pageModelSha256s !== undefined) {
    if (!Array.isArray(raw.pageModelSha256s) || !raw.pageModelSha256s.every(isNonEmptyString)) {
      return "pageModelSha256s must be a list of hashes when present";
    }
    if (raw.pageModelSha256s.length !== raw.pageSha256s.length) {
      return `pageModelSha256s has ${raw.pageModelSha256s.length} entries, and pageSha256s has ${raw.pageSha256s.length}`;
    }
  }
  return {
    inputHash: raw.inputHash,
    engineVersion: raw.engineVersion,
    rendererVersion: raw.rendererVersion,
    fontHashes: { ...(raw.fontHashes as Record<string, string>) },
    pdfSha256: raw.pdfSha256,
    pageSha256s: [...raw.pageSha256s],
    ...(raw.expectedSnapshotHash !== undefined ? { expectedSnapshotHash: raw.expectedSnapshotHash } : {}),
    ...(raw.pageModelSha256s !== undefined ? { pageModelSha256s: [...raw.pageModelSha256s] } : {}),
  };
}

function engineDifference(expected: ReplayExpected, engine: string): FirstDifference | undefined {
  if (expected.engineVersion !== engine) return {
    kind: "engine",
    message: `the engine version differs: the book has ${expected.engineVersion}, this code has ${engine}`,
    details: { expected: expected.engineVersion, actual: engine },
  };
}

function identityCauses(expected: ReplayExpected, renderer: Renderer, engine: string): FirstDifference[] {
  const causes: FirstDifference[] = [];
  const engineMismatch = engineDifference(expected, engine);
  if (engineMismatch) causes.push(engineMismatch);
  const record = { ...renderer.identity };
  const version = rendererVersion(record);
  if (expected.rendererVersion !== version) causes.push({ kind: "renderer", message: `the renderer version differs: the book has ${expected.rendererVersion}, this computer has ${version}`, details: { expected: expected.rendererVersion, actual: version } });
  const here = fontHashes(record);
  for (const name of [...new Set([...Object.keys(expected.fontHashes), ...Object.keys(here)])].sort()) {
    const [was, is] = [expected.fontHashes[name] ?? "none", here[name] ?? "none"];
    if (was !== is) causes.push({ kind: "font", message: `the hash of ${name} differs: the book has ${was}, this computer has ${is}`, details: { name, expected: was, actual: is } });
  }
  return causes;
}

export function identityDifferences(expected: ReplayExpected, renderer: Renderer, engine: string = ENGINE_VERSION): string[] {
  return identityCauses(expected, renderer, engine).map((c) => c.message);
}

const differ = (first: FirstDifference, differences: string[] = [first.message]): ReplayResult => ({ ok: false, differences, firstDifference: first });
const firstOf = (causes: readonly FirstDifference[]): FirstDifference =>
  causes.reduce((first, c) => (REPLAY_CAUSES.indexOf(c.kind) < REPLAY_CAUSES.indexOf(first.kind) ? c : first));

async function verifyStoredReplay(layout: NativeLayout, expected: ReplayExpected, evidence: StoredReplayEvidence): Promise<ReplayResult> {
  const count = layout.pages.length;
  if (count !== expected.pageSha256s.length || count !== evidence.pages.length) {
    return differ({ kind: "page-count", message: "the sealed layout, recorded hashes and stored files have different page counts" });
  }
  for (const [i, page] of evidence.pages.entries()) {
    const number = i + 1;
    if (page.number !== number) return differ({ kind: "page-count", message: `stored page ${number} is missing or out of order` });
    const modelHash = expected.pageModelSha256s?.[i];
    if (modelHash !== undefined && (page.model === undefined || sha256(canonicalJson(page.model)) !== modelHash)) {
      return differ({ kind: "page-model", message: `the stored model of page ${number} is missing or differs`, details: { page: number } });
    }
    const image = await page.image();
    if (!image || sha256(image) !== expected.pageSha256s[i]) {
      return differ({ kind: "page-pixels", message: `the stored image of page ${number} is missing or differs`, details: { page: number } });
    }
  }
  const pdf = await evidence.pdf();
  if (!pdf || sha256(pdf) !== expected.pdfSha256) return differ({ kind: "pdf", message: "the stored PDF is missing or its hash differs" });
  try {
    const hashes = await evidence.print(layout);
    if (canonicalJson(hashes) !== canonicalJson(expected.pageSha256s)) {
      return differ({ kind: "contract", message: "the verified print contracts name different page image hashes" });
    }
  } catch (error) {
    return differ({ kind: "contract", message: error instanceof Error ? error.message : "the stored print contracts could not be verified" });
  }
  return { ok: true, pdfSha256: expected.pdfSha256, pages: count, buildMs: 0, stored: true };
}

export async function replayBook(raw: unknown, rawExpected: ReplayExpected, renderer: Renderer, clock: () => number = () => 0, evidence?: StoredReplayEvidence): Promise<ReplayResult> {
  const saved = readSavedInput(raw);
  if (typeof saved === "string") return differ({ kind: "input-format", message: saved });
  const expected = readReplayExpected(rawExpected);
  if (typeof expected === "string") return differ({ kind: "input-format", message: expected });
  const plan = planStoredBook(saved);
  if (!plan.ok && hasNativeProof(saved.snapshot)) {
    const reservation = await evidence?.reservation();
    if (saved.approval || reservation?.composed) {
      if (!evidence || !expected.expectedSnapshotHash) {
        return differ({ kind: "input-format", message: "sealed native replay needs stored print evidence and the issued snapshot hash" });
      }
      const read = readNativeLayout(raw, saved, {
        snapshotId: evidence.snapshotId, snapshotHash: expected.expectedSnapshotHash, inputHash: expected.inputHash,
      }, reservation?.digest ?? "");
      if (!read.ok) return differ({ kind: read.kind, message: read.message });
      const engineMismatch = engineDifference(expected, ENGINE_VERSION);
      if (engineMismatch) return differ(engineMismatch);
      return verifyStoredReplay(read.layout, expected, evidence);
    }
  }
  if (!plan.ok) return differ({ kind: "plan", message: "the saved input does not plan a book" }, ["the saved input does not plan a book:", ...plan.problems]);
  const causes: FirstDifference[] = [];
  const snapshotHash = expected.expectedSnapshotHash;
  if (snapshotHash !== undefined && snapshotHash !== plan.snapshot.hash) {
    causes.push({ kind: "snapshot", message: `the snapshot differs: the book has ${snapshotHash}, the saved input gives ${plan.snapshot.hash} (${plan.snapshot.id})`, details: { expected: snapshotHash, actual: plan.snapshot.hash } });
  }
  if (plan.inputHash !== expected.inputHash) causes.push({ kind: "input-hash", message: `the input hash differs: the book has ${expected.inputHash}, the saved input gives ${plan.inputHash}`, details: { expected: expected.inputHash, actual: plan.inputHash } });
  causes.push(...identityCauses(expected, renderer, ENGINE_VERSION));
  if (causes.length > 0) return differ(firstOf(causes), causes.map((c) => c.message));

  const started = clock();
  const built = await buildBook({ snapshot: saved.snapshot, book: saved.book }, renderer, checksOf(saved), SHAPES, STORED_BOOK);
  if (built.status === "failed") return differ({ kind: "build", message: "the book does not build again" }, ["the book does not build again:", ...built.problems]);
  const buildMs = Math.round(clock() - started);
  const pdfSha256 = sha256(built.pdf);
  const differences: string[] = [];
  const add = (cause: FirstDifference) => { causes.push(cause); differences.push(cause.message); };
  const pdf: FirstDifference = { kind: "pdf", message: `the PDF differs: the book has ${expected.pdfSha256}, the replay gives ${pdfSha256}`, details: { expected: expected.pdfSha256, actual: pdfSha256 } };
  if (pdfSha256 !== expected.pdfSha256) differences.push(pdf.message);
  const [wasCount, count] = [expected.pageSha256s.length, built.pages.length];
  if (count !== wasCount) add({ kind: "page-count", message: `the book has ${wasCount} pages, the replay gives ${count}`, details: { expected: String(wasCount), actual: String(count) } });
  built.pages.forEach((page, i) => {
    const [wasModel, model] = [expected.pageModelSha256s?.[i], sha256(canonicalJson(page.model))];
    if (wasModel !== undefined && model !== wasModel) add({ kind: "page-model", message: `the model of page ${i + 1} differs: the book has ${wasModel}, the replay gives ${model}`, details: { page: i + 1, expected: wasModel, actual: model } });
    const [was, hash] = [expected.pageSha256s[i], sha256(page.image)];
    if (was !== undefined && hash !== was) add({ kind: "page-pixels", message: `page ${i + 1} differs: the book has ${was}, the replay gives ${hash}`, details: { page: i + 1, expected: was, actual: hash } });
  });
  if (pdfSha256 !== expected.pdfSha256) causes.push(pdf);
  return causes.length > 0 ? differ(firstOf(causes), differences) : { ok: true, pdfSha256, pages: built.pages.length, buildMs };
}
