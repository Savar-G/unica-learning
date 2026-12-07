import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CHECKED_DIGESTS_FILE } from "./checked-digests";
import {
  deepEqualJson,
  findUnstorableTextPath,
  formatImportResult,
  importReferenceRecords,
  MAX_REFERENCE_PHOTO_BYTES,
  TRANSCRIPT_STATUSES,
  type TranscriptStatus,
} from "./import";
import { findSharedPhotoPaths } from "./import-replace";
import { contentPath, MemoryReferenceStore, type StoredRow } from "./import-store.fixtures";
import { FakeSupabase } from "./store.fixtures";
import type { ContentsRecord, PageRecord } from "./types";

function makePage(sourceRef: string, topicTitle = "Adding small numbers"): PageRecord {
  return {
    kind: "page",
    source_ref: sourceRef,
    topic: { title: topicTitle, number: 1 },
    sections: [
      {
        instruction: "Find each sum.",
        scaffolds: [],
        items: [
          {
            n: 1,
            printed: "3 + 4 =",
            form: "horizontal",
            expr: { kind: "arith", op: "add", operands: [3, 4] },
            responses: [
              {
                position: "after_equals",
                cue: null,
                answer: "7",
                answer_source: "computed",
              },
            ],
          },
        ],
      },
    ],
    examples: [],
    score_bands: [[0, 0], [1, 1], [2, 2], [3, 3], [4, "open"]],
  };
}

function makeContents(sourceRef: string): ContentsRecord {
  return {
    kind: "contents",
    source_ref: sourceRef,
    topics: [
      {
        n: 1,
        title: "Counting forward",
        sheets: [1, 10],
        std_time_min: [2, 3],
      },
    ],
  };
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

describe("deepEqualJson", () => {
  it("ignores object key order and undefined properties while checking values deeply", () => {
    expect(
      deepEqualJson(
        { b: 2, a: 1, nested: { y: [1, 2], x: true }, opt: undefined },
        { a: 1, b: 2, nested: { x: true, y: [1, 2] } },
      ),
    ).toBe(true);
    expect(deepEqualJson({ a: [1, 2] }, { a: [2, 1] })).toBe(false);
    expect(deepEqualJson({ a: null }, { a: {} })).toBe(false);
  });

  it("is invariant to object key permutation across arbitrary JSON values", () => {
    const shuffleKeys = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(shuffleKeys);
      if (value && typeof value === "object") {
        const entries = Object.entries(value as Record<string, unknown>).reverse();
        return Object.fromEntries(entries.map(([k, v]) => [k, shuffleKeys(v)]));
      }
      return value;
    };

    fc.assert(
      fc.property(fc.jsonValue(), (val) => {
        expect(deepEqualJson(val, shuffleKeys(val))).toBe(true);
      }),
    );
  });
});

describe("findUnstorableTextPath", () => {
  it("accepts valid Unicode text in any script and flags NUL, lone surrogates, and U+FFFD with their path", () => {
    const cleanString = fc
      .string({ unit: "grapheme" })
      .filter((s) => !s.includes("\u0000") && !s.includes("\uFFFD"));
    fc.assert(
      fc.property(cleanString, cleanString, (text, key) => {
        fc.pre(key.length > 0 && !key.includes("__proto__"));
        expect(findUnstorableTextPath({ nested: [{ [key]: text }] })).toBeNull();
      }),
    );

    const badChar = fc.constantFrom("\u0000", "\uFFFD", "\uD800", "\uDC00");
    fc.assert(
      fc.property(cleanString, cleanString, badChar, (before, after, bad) => {
        expect(
          findUnstorableTextPath({ sections: [{ items: [{ printed: `${before}${bad}${after}` }] }] }),
        ).toBe("$.sections[0].items[0].printed");
        expect(findUnstorableTextPath({ [`k${bad}`]: "ok" })).toBe("$.<key>");
      }),
    );
  });
});

describe("importReferenceRecords", () => {
  let rootDir: string;
  let recordsDir: string;
  let photosDir: string;
  let store: MemoryReferenceStore;

  beforeEach(() => {
    rootDir = mkdtempSync(join(tmpdir(), "unica-ref-import-test-"));
    recordsDir = join(rootDir, "records");
    photosDir = join(rootDir, "photos");
    store = new MemoryReferenceStore();
  });

  afterEach(() => {
    rmSync(rootDir, { recursive: true, force: true });
  });

  function writeJson(dir: string, name: string, value: unknown): void {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), `${JSON.stringify(value, null, 2)}\n`, "utf8");
  }

  function writeBytes(dir: string, name: string, bytes: Uint8Array): void {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), bytes);
  }

  // Saves the digests of one checked page, as reference:check does.
  function tieChecked(
    dir: string,
    fileName: string,
    ref: string,
    photo: Uint8Array,
    over: Record<string, unknown> = {},
  ): void {
    const entry = {
      source_ref: ref,
      record_sha256: sha256Hex(readFileSync(join(dir, fileName))),
      photo_sha256: sha256Hex(photo),
      ...over,
    };
    writeJson(dir, CHECKED_DIGESTS_FILE, { version: 1, pages: [entry], checked_before: [] });
  }

  it("imports page and contents records, ignores status.json and report.json as records, and defaults status to machine_read", async () => {
    writeJson(recordsDir, "sample-M-3a.json", makePage("sample:M:3a"));
    writeJson(recordsDir, "sample-M-contents.json", makeContents("sample:M:contents"));
    writeJson(recordsDir, "report.json", { ignored: true });
    writeJson(recordsDir, "status.json", { "sample:M:contents": "human_checked" });
    const img = new Uint8Array([1, 2, 3, 4]);
    tieChecked(recordsDir, "sample-M-contents.json", "sample:M:contents", img);
    writeBytes(photosDir, "chart.jpg", img);
    writeJson(photosDir, "photos-manifest.json", {
      version: 1,
      photos: [{ file: "chart.jpg", sha256: sha256Hex(img), source_ref: "sample:M:contents" }],
    });

    const res = await importReferenceRecords({ recordsDir, photosDir, store });
    expect(res.problems).toEqual([]);
    expect(res.counts).toEqual({
      recordsRead: 2,
      inserted: 2,
      replaced: 0,
      skipped: 0,
      skippedDifferent: 0,
      photosUploaded: 1,
    });
    expect(store.rows.get("sample:M:3a")).toMatchObject({
      kind: "page",
      path: null,
      transcript_status: "machine_read",
    });
    expect(store.rows.get("sample:M:contents")).toMatchObject({
      kind: "contents",
      path: contentPath("sample:M:contents", "jpg", img),
      transcript_status: "human_checked",
    });
  });

  it("writes a valid batch, and refuses every bad input kind before the first write when paired with a valid first record", async () => {
    const WRITE_CALL_RE = /^(insertRow|uploadObject|updateRow):/;
    const goodImg = new Uint8Array([1, 2, 3, 4]);
    const secondImg = new Uint8Array([5, 6, 7, 8]);
    const manifestEntry = (file: string, bytes: Uint8Array, ref: string) => ({
      file,
      sha256: sha256Hex(bytes),
      original_name: file,
      width: 3024,
      height: 4032,
      source_ref: ref,
    });

    // Control: valid batch with two records and photos writes both rows and photos.
    const controlDir = mkdtempSync(join(rootDir, "control-"));
    const controlRecs = join(controlDir, "records");
    const controlPhotos = join(controlDir, "photos");
    const controlStore = new MemoryReferenceStore();
    writeJson(controlRecs, "01-good.json", makePage("sample:M:1a"));
    writeJson(
      controlRecs,
      "02-target.json",
      makePage("sample:M:2a", "Compare \u{1D465}, été, 数学, جمع, сумма"),
    );
    writeJson(controlRecs, "status.json", {
      "sample:M:1a": "double_read",
      "sample:M:2a": "double_read",
    });
    writeBytes(controlPhotos, "good.jpg", goodImg);
    writeBytes(controlPhotos, "target.png", secondImg);
    writeJson(controlPhotos, "photos-manifest.json", {
      version: 1,
      photos: [
        manifestEntry("good.jpg", goodImg, "sample:M:1a"),
        manifestEntry("target.png", secondImg, "sample:M:2a"),
      ],
    });
    const controlRes = await importReferenceRecords({
      recordsDir: controlRecs,
      photosDir: controlPhotos,
      store: controlStore,
    });
    expect(controlRes.ok).toBe(true);
    expect(controlRes.counts).toMatchObject({ inserted: 2, photosUploaded: 2 });

    // Valid agreement_accepted records with leaf and containing-list paths are accepted.
    const okDir = mkdtempSync(join(rootDir, "ok-accepted-"));
    const okStore = new MemoryReferenceStore();
    writeJson(okDir, "page.json", {
      ...makePage("sample:M:3a"),
      single_read: ["topic.title", "sections[0].items", "sections[0].scaffolds"],
    });
    writeJson(okDir, "contents.json", {
      ...makeContents("sample:M:contents"),
      single_read: ["topics"],
    });
    writeJson(okDir, "status.json", {
      "sample:M:3a": "agreement_accepted",
      "sample:M:contents": "agreement_accepted",
    });
    const okRes = await importReferenceRecords({ recordsDir: okDir, store: okStore });
    expect(okRes.ok).toBe(true);
    expect(okRes.counts.inserted).toBe(2);

    // Controls for the report and for a check that does not count: each of these folders imports with
    // the status that it gives.
    const pageRow = (hash: string | null | undefined, photo_sha256?: string | null) => ({
      pages: [{ source_ref: "sample:M:3a", final_record_sha256: hash, photo_sha256 }],
    });
    const acceptedReports: Array<[string, ((recordSha: string) => unknown) | null]> = [
      ["no report.json (a converted or an older folder)", null],
      ["hash of the file", (recordSha) => pageRow(recordSha)],
      ["no hash", () => pageRow(undefined)],
      ["null hash", () => pageRow(null)],
      ["no row of this page", () => ({ pages: [{ source_ref: "sample:M:9a", final_record_sha256: "0".repeat(64) }] })],
      ["no pages", () => ({ pages: [] })],
      ["no page list", () => ({ ignored: true })],
      ["hash of the file and the photo that is sent", (recordSha) => pageRow(recordSha, sha256Hex(goodImg))],
      ["the photo that is sent, no hash", () => pageRow(undefined, sha256Hex(goodImg))],
      ["null photo", (recordSha) => pageRow(recordSha, null)],
      [
        "another photo in the row of another page",
        () => ({ pages: [{ source_ref: "sample:M:9a", photo_sha256: "0".repeat(64) }] }),
      ],
    ];
    for (const [name, report] of acceptedReports) {
      for (const status of ["machine_read", "agreement_accepted", "double_read", "human_checked", null]) {
        const dir = mkdtempSync(join(rootDir, "ok-report-"));
        const recs = join(dir, "records");
        const photos = join(dir, "photos");
        const okReportStore = new MemoryReferenceStore();
        writeJson(recs, "page.json", {
          ...makePage("sample:M:3a"),
          ...(status === "agreement_accepted" ? { single_read: ["topic.title"] } : {}),
        });
        if (status) writeJson(recs, "status.json", { "sample:M:3a": status });
        writeBytes(photos, "page.jpg", goodImg);
        writeJson(photos, "photos-manifest.json", {
          version: 1,
          photos: [manifestEntry("page.jpg", goodImg, "sample:M:3a")],
        });
        if (status === "human_checked") tieChecked(recs, "page.json", "sample:M:3a", goodImg);
        if (report) {
          writeJson(recs, "report.json", report(sha256Hex(readFileSync(join(recs, "page.json")))));
        }
        const res = await importReferenceRecords({ recordsDir: recs, photosDir: photos, store: okReportStore });
        expect(res.problems, `${name}, ${status}`).toEqual([]);
        expect(okReportStore.rows.get("sample:M:3a")?.transcript_status, `${name}, ${status}`).toBe(
          status ?? "machine_read",
        );
      }
    }

    // A run that sends no photo does not look at the photo of the report.
    for (const status of ["machine_read", "agreement_accepted", "double_read"]) {
      const recs = mkdtempSync(join(rootDir, "ok-no-photo-"));
      const noPhotoStore = new MemoryReferenceStore();
      writeJson(recs, "page.json", {
        ...makePage("sample:M:3a"),
        ...(status === "agreement_accepted" ? { single_read: ["topic.title"] } : {}),
      });
      writeJson(recs, "status.json", { "sample:M:3a": status });
      writeJson(recs, "report.json", pageRow(sha256Hex(readFileSync(join(recs, "page.json"))), "0".repeat(64)));
      const res = await importReferenceRecords({ recordsDir: recs, store: noPhotoStore });
      expect(res.problems, status).toEqual([]);
      expect(noPhotoStore.rows.get("sample:M:3a")?.path, status).toBeNull();
    }

    // A checked page follows its digests, not the older hash of the report. A page that only lost its
    // mark still has the text and the photo of the check.
    for (const status of ["human_checked", "machine_read"]) {
      const dir = mkdtempSync(join(rootDir, "ok-checked-"));
      const recs = join(dir, "records");
      const photos = join(dir, "photos");
      const okCheckedStore = new MemoryReferenceStore();
      writeJson(recs, "page.json", makePage("sample:M:3a"));
      writeJson(recs, "status.json", { "sample:M:3a": status });
      tieChecked(recs, "page.json", "sample:M:3a", goodImg);
      if (status === "human_checked") writeJson(recs, "report.json", pageRow("0".repeat(64)));
      writeBytes(photos, "page.jpg", goodImg);
      writeJson(photos, "photos-manifest.json", {
        version: 1,
        photos: [manifestEntry("page.jpg", goodImg, "sample:M:3a")],
      });
      const res = await importReferenceRecords({ recordsDir: recs, photosDir: photos, store: okCheckedStore });
      expect(res.problems, status).toEqual([]);
      expect(okCheckedStore.rows.get("sample:M:3a")?.transcript_status).toBe(status);
    }

    // Every refusal kind in import.ts, import-photos.ts, record-path.ts, and import-replace.ts,
    // paired with a valid first record (01-good.json + good.jpg) so any write before refusal fails.
    interface RefusalCase {
      name: string;
      usePhotos?: boolean;
      replace?: boolean;
      setup: (ctx: {
        recs: string;
        photos: string;
        outside: string;
        store: MemoryReferenceStore;
      }) => void | { recordsDir?: string; photosDir?: string };
      expectedProblem?: RegExp;
      expectedProblems?: RegExp[];
    }

    const withInvalidUtf8Byte = (jsonText: string, marker: string): Buffer => {
      const [left, right] = jsonText.split(marker);
      return Buffer.concat([Buffer.from(left, "utf8"), Buffer.of(0xff), Buffer.from(right, "utf8")]);
    };

    // A page that a person checked, with a valid photo. The change comes after the digests are saved.
    // Each row runs for human_checked and for a check that lapsed (machine_read in status.json, or not
    // listed there), and also with --replace over an existing row.
    const checkedRef = "sample:M:2a";
    const checkedCase = (
      name: string,
      cause: RegExp,
      change: (ctx: { recs: string; photos: string; store: MemoryReferenceStore }) => void,
      { noPhotos = false, lapsed = true }: { noPhotos?: boolean; lapsed?: boolean } = {},
    ): RefusalCase[] =>
      [
        { status: "human_checked", listed: true },
        ...(lapsed
          ? [
              { status: "machine_read", listed: true },
              { status: "machine_read", listed: false },
            ]
          : []),
      ].flatMap(({ status, listed }) => [false, true].map((replace) => ({
        name: `${status}${listed ? "" : " by default"}, ${name}${replace ? ", with replace" : ""}`,
        usePhotos: !noPhotos,
        replace,
        setup: ({ recs, photos, store: caseStore }) => {
          writeJson(recs, "02-target.json", makePage(checkedRef));
          writeJson(recs, "status.json", listed ? { [checkedRef]: status } : {});
          tieChecked(recs, "02-target.json", checkedRef, secondImg);
          writeBytes(photos, "target.jpg", secondImg);
          writeJson(photos, "photos-manifest.json", {
            version: 1,
            photos: [
              manifestEntry("good.jpg", goodImg, "sample:M:1a"),
              manifestEntry("target.jpg", secondImg, checkedRef),
            ],
          });
          if (replace) {
            caseStore.rows.set(checkedRef, {
              source_ref: checkedRef,
              kind: "page",
              path: "sample/M/2a.jpg",
              transcript: makePage(checkedRef, "Older title"),
              transcript_status: "human_checked",
            });
          }
          change({ recs, photos, store: caseStore });
        },
        expectedProblem: new RegExp(`${checkedRef}.*${status}.*${cause.source}`),
      })));
    const otherPhoto = (photos: string) => {
      writeBytes(photos, "other.jpg", new Uint8Array([7, 7, 7]));
      writeJson(photos, "photos-manifest.json", {
        version: 1,
        photos: [
          manifestEntry("good.jpg", goodImg, "sample:M:1a"),
          manifestEntry("other.jpg", new Uint8Array([7, 7, 7]), checkedRef),
        ],
      });
    };
    const changedRecord = (recs: string) =>
      writeJson(recs, "02-target.json", makePage(checkedRef, "Changed after the check"));
    const checkedCases: RefusalCase[] = [
      ...checkedCase("record changed", /record changed after the check/, ({ recs }) => changedRecord(recs)),
      ...checkedCase("record has one more byte", /record changed after the check/, ({ recs }) =>
        writeFileSync(
          join(recs, "02-target.json"),
          Buffer.concat([readFileSync(join(recs, "02-target.json")), Buffer.from(" ")]),
        ),
      ),
      ...checkedCase("photo list names another photo", /photo changed after the check/, ({ photos }) =>
        otherPhoto(photos),
      ),
      ...checkedCase(
        "record and photo changed",
        /record changed after the check; photo changed after the check/,
        ({ recs, photos }) => {
          changedRecord(recs);
          otherPhoto(photos);
        },
      ),
      ...checkedCase("photo list names no photo", /photo of the check is missing/, ({ photos }) =>
        writeJson(photos, "photos-manifest.json", {
          version: 1,
          photos: [manifestEntry("good.jpg", goodImg, "sample:M:1a")],
        }),
      ),
      ...checkedCase("photo file missing", /photo of the check is missing/, ({ photos }) =>
        rmSync(join(photos, "target.jpg")),
      ),
      ...checkedCase("run without photos", /photo of the check is missing.*--photos/, () => {}, {
        noPhotos: true,
      }),
      ...checkedCase("digest file missing", /checked before the photo check was saved/, ({ recs }) =>
        rmSync(join(recs, CHECKED_DIGESTS_FILE)),
        { lapsed: false },
      ),
      ...checkedCase("page has no digests", /checked before the photo check was saved/, ({ recs }) =>
        writeJson(recs, CHECKED_DIGESTS_FILE, { version: 1, pages: [], checked_before: [checkedRef] }),
      ),
      ...[
        { record_sha256: "x" },
        { photo_sha256: null },
        { record_sha256: undefined },
      ].map((over) => ({
        name: `digest that is not valid ${JSON.stringify(over)}`,
        usePhotos: true,
        setup: ({ recs, photos }: { recs: string; photos: string }) => {
          writeJson(recs, "02-target.json", makePage(checkedRef));
          writeJson(recs, "status.json", { [checkedRef]: "human_checked" });
          tieChecked(recs, "02-target.json", checkedRef, secondImg, over);
          writeBytes(photos, "target.jpg", secondImg);
          writeJson(photos, "photos-manifest.json", {
            version: 1,
            photos: [manifestEntry("target.jpg", secondImg, checkedRef)],
          });
        },
        expectedProblem: /checked-pages\.digests: .*not a SHA-256/,
      })),
      {
        name: "machine_read, in checked_before and with digests that match",
        usePhotos: true,
        setup: ({ recs, photos }) => {
          writeJson(recs, "02-target.json", makePage(checkedRef));
          writeBytes(photos, "target.jpg", secondImg);
          writeJson(photos, "photos-manifest.json", {
            version: 1,
            photos: [manifestEntry("target.jpg", secondImg, checkedRef)],
          });
          const record_sha256 = sha256Hex(readFileSync(join(recs, "02-target.json")));
          writeJson(recs, CHECKED_DIGESTS_FILE, {
            version: 1,
            pages: [{ source_ref: checkedRef, record_sha256, photo_sha256: sha256Hex(secondImg) }],
            checked_before: [checkedRef],
          });
        },
        expectedProblem: /sample:M:2a.*checked before the photo check was saved/,
      },
      // A damaged digest file stops the run, also when no page is human_checked.
      ...["{ bad", "", "null"].map((text) => ({
        name: `damaged digest file ${JSON.stringify(text)}`,
        setup: ({ recs }: { recs: string }) => writeFileSync(join(recs, CHECKED_DIGESTS_FILE), text),
        expectedProblem: /Damaged file .*checked-pages\.digests/,
      })),
      {
        name: "digest file is a link",
        setup: ({ recs, outside }) => {
          writeJson(outside, "digests", { version: 1, pages: [], checked_before: [] });
          symlinkSync(join(outside, "digests"), join(recs, CHECKED_DIGESTS_FILE));
        },
        expectedProblem: /symlink.*checked-pages\.digests/,
      },
      // G1: missing checked-pages.digests, but report.json remembers a checked page.
      ...(["machine_read", null, "double_read", "agreement_accepted"] as const).flatMap((status) =>
        (["kept_human_checked", "check_problems"] as const).flatMap((source) =>
          [false, true].map((replace) => ({
            name: `missing digests, report ${source}, status ${status ?? "default"}${replace ? ", with replace" : ""}`,
            usePhotos: true,
            replace,
            setup: ({ recs, photos, store: caseStore }: { recs: string; photos: string; store: MemoryReferenceStore }) => {
              const page = makePage(checkedRef);
              writeJson(
                recs,
                "02-target.json",
                status === "agreement_accepted" ? { ...page, single_read: ["topic.title"] } : page,
              );
              if (status) writeJson(recs, "status.json", { [checkedRef]: status });
              const recordSha = sha256Hex(readFileSync(join(recs, "02-target.json")));
              writeBytes(photos, "target.jpg", secondImg);
              writeJson(photos, "photos-manifest.json", {
                version: 1,
                photos: [
                  manifestEntry("good.jpg", goodImg, "sample:M:1a"),
                  manifestEntry("target.jpg", secondImg, checkedRef),
                ],
              });
              writeJson(
                recs,
                "report.json",
                source === "kept_human_checked"
                  ? {
                      pages: [{ source_ref: checkedRef, final_record_sha256: recordSha, photo_sha256: sha256Hex(secondImg) }],
                      kept_human_checked: [{ source_ref: checkedRef }],
                    }
                  : {
                      pages: [
                        {
                          source_ref: checkedRef,
                          final_record_sha256: recordSha,
                          photo_sha256: sha256Hex(secondImg),
                          check_problems: ["photo changed after the check"],
                        },
                      ],
                    },
              );
              if (replace) {
                caseStore.rows.set(checkedRef, {
                  source_ref: checkedRef,
                  kind: "page",
                  path: "sample/M/2a.jpg",
                  transcript: makePage(checkedRef, "Older title"),
                  transcript_status: "human_checked",
                });
              }
            },
            expectedProblem: new RegExp(
              `${checkedRef}: a person checked this page before and its status is ${status ?? "machine_read"} now: checked before the photo check was saved`,
            ),
          })),
        ),
      ),
      // G1: malformed kept_human_checked or check_problems refuses import.
      ...(
        [
          ["kept_human_checked is an object", JSON.stringify({ pages: [], kept_human_checked: {} }), /kept_human_checked is not a list/],
          ["kept_human_checked is null", JSON.stringify({ pages: [], kept_human_checked: null }), /kept_human_checked is not a list/],
          ["kept_human_checked row is null", JSON.stringify({ pages: [], kept_human_checked: [null] }), /kept_human_checked\[0\] has no valid source_ref/],
          ["kept_human_checked row has no source_ref", JSON.stringify({ pages: [], kept_human_checked: [{}] }), /kept_human_checked\[0\] has no valid source_ref/],
          ["kept_human_checked row has invalid source_ref", JSON.stringify({ pages: [], kept_human_checked: [{ source_ref: "bad-ref" }] }), /kept_human_checked\[0\] has no valid source_ref/],
          ["kept_human_checked row has blank source_ref", JSON.stringify({ pages: [], kept_human_checked: [{ source_ref: "" }] }), /kept_human_checked\[0\] has no valid source_ref/],
          ["pages check_problems is not a list", JSON.stringify({ pages: [{ source_ref: checkedRef, check_problems: "oops" }] }), /check_problems that is not a list/],
        ] as Array<[string, string, RegExp]>
      ).map(([name, text, expectedProblem]) => ({
        name,
        setup: ({ recs }: { recs: string }) => writeFileSync(join(recs, "report.json"), text),
        expectedProblem,
      })),
    ];

    // A page that the report of the last compare lists, and whose file is not the file that compare
    // wrote (or whose row cannot be used). Each row also runs with --replace over an existing row.
    const otherHash = "0".repeat(64);
    const reportCases: RefusalCase[] = (
      [
        ["double_read", { report: "other hash" }, /sample:M:2a.*report\.json.*run reference:compare/],
        ["agreement_accepted", { report: "other hash" }, /sample:M:2a.*report\.json.*run reference:compare/],
        ["machine_read", { report: "other hash" }, /sample:M:2a.*report\.json.*run reference:compare/],
        ["not in status.json", { report: "other hash" }, /sample:M:2a.*report\.json.*run reference:compare/],
        ["double_read", { edit: "one more byte" }, /sample:M:2a.*report\.json.*run reference:compare/],
        ["double_read", { hash: "" }, /sample:M:2a.*report\.json.*run reference:compare/],
        ["double_read", { hash: 7 }, /report\.json.*sample:M:2a.*hash that is not text/],
        ["double_read", { rows: [{ final_record_sha256: otherHash }] }, /report\.json: pages\[0\] has no valid source_ref/],
        ["double_read", { rows: [null] }, /report\.json: pages\[0\] has no valid source_ref/],
        [
          "double_read",
          { rows: [{ source_ref: checkedRef, final_record_sha256: otherHash }], addValidRow: true },
          /report\.json.*second hash for sample:M:2a/,
        ],
        ["double_read", { text: '{"pages":{}}' }, /report\.json: pages is not a list/],
        ["double_read", { text: "{ bad" }, /Damaged file .*report\.json/],
        ["double_read", { text: "" }, /Damaged file .*report\.json/],
        ["double_read", { link: "to a report" }, /symlink.*report\.json/],
        ["double_read", { link: "to nothing" }, /symlink.*report\.json/],
      ] as Array<[string, Record<string, unknown>, RegExp]>
    ).flatMap(([status, change, expectedProblem]) =>
      [false, true].map((replace) => ({
        name: `${status}, report ${JSON.stringify(change)}${replace ? ", with replace" : ""}`,
        replace,
        expectedProblem,
        setup: ({ recs, outside, store: caseStore }) => {
          const file = join(recs, "02-target.json");
          const page = makePage(checkedRef);
          writeJson(
            recs,
            "02-target.json",
            status === "agreement_accepted" ? { ...page, single_read: ["topic.title"] } : page,
          );
          if (status !== "not in status.json") writeJson(recs, "status.json", { [checkedRef]: status });
          const row = {
            source_ref: checkedRef,
            final_record_sha256:
              change.report === "other hash" ? otherHash : (change.hash ?? sha256Hex(readFileSync(file))),
          };
          const rows = (change.rows as unknown[] | undefined) ?? [row];
          const reportPath = join(recs, "report.json");
          if (change.link === undefined) {
            writeJson(recs, "report.json", { pages: change.addValidRow ? [row, ...rows] : rows });
            if (typeof change.text === "string") writeFileSync(reportPath, change.text);
          } else {
            if (change.link === "to a report") writeJson(outside, "real.json", { pages: rows });
            symlinkSync(join(outside, "real.json"), reportPath);
          }
          if (change.edit) writeFileSync(file, Buffer.concat([readFileSync(file), Buffer.from(" ")]));
          if (replace) {
            caseStore.rows.set(checkedRef, {
              source_ref: checkedRef,
              kind: "page",
              path: null,
              transcript: makePage(checkedRef, "Older title"),
              transcript_status: "machine_read",
            });
          }
        },
      })),
    );

    // The agreed text belongs to the photo that the readers saw (report.json). The photo that would
    // be sent is another one, or the row cannot be used.
    const photoCases: RefusalCase[] = (
      [
        ["double_read", [{ photo_sha256: otherHash }], /sample:M:2a.*another photo.*run reference:compare/],
        ["agreement_accepted", [{ photo_sha256: otherHash }], /sample:M:2a.*another photo/],
        ["machine_read", [{ photo_sha256: otherHash }], /sample:M:2a.*another photo/],
        [null, [{ photo_sha256: otherHash }], /sample:M:2a.*another photo/],
        ["double_read", [{ photo_sha256: "" }], /sample:M:2a.*another photo/],
        ["double_read", [{ photo_sha256: 7 }], /report\.json.*sample:M:2a.*photo_sha256 that is not text/],
        [
          "double_read",
          [{ photo_sha256: sha256Hex(secondImg) }, { photo_sha256: otherHash }],
          /report\.json.*second photo_sha256 for sample:M:2a/,
        ],
        // G4: final_photo_sha256 takes precedence over photo_sha256 and uses mergeDigest validation.
        ["double_read", [{ photo_sha256: null, final_photo_sha256: otherHash }], /sample:M:2a.*another photo/],
        ["agreement_accepted", [{ photo_sha256: null, final_photo_sha256: otherHash }], /sample:M:2a.*another photo/],
        ["machine_read", [{ photo_sha256: null, final_photo_sha256: otherHash }], /sample:M:2a.*another photo/],
        [null, [{ photo_sha256: null, final_photo_sha256: otherHash }], /sample:M:2a.*another photo/],
        ["double_read", [{ photo_sha256: sha256Hex(secondImg), final_photo_sha256: "" }], /sample:M:2a.*another photo/],
        ["double_read", [{ final_photo_sha256: 7 }], /report\.json.*sample:M:2a.*final_photo_sha256 that is not text/],
        [
          "double_read",
          [{ final_photo_sha256: sha256Hex(secondImg) }, { final_photo_sha256: otherHash }],
          /report\.json.*second final_photo_sha256 for sample:M:2a/,
        ],
      ] as Array<[string | null, Array<Record<string, unknown>>, RegExp]>
    ).flatMap(([status, rows, expectedProblem]) =>
      [false, true].map((replace) => ({
        name: `${status ?? "not in status.json"}, photo of the report ${JSON.stringify(rows)}${replace ? ", with replace" : ""}`,
        usePhotos: true,
        replace,
        expectedProblem,
        setup: ({ recs, photos, store: caseStore }) => {
          const page = makePage(checkedRef);
          writeJson(
            recs,
            "02-target.json",
            status === "agreement_accepted" ? { ...page, single_read: ["topic.title"] } : page,
          );
          if (status) writeJson(recs, "status.json", { [checkedRef]: status });
          const final_record_sha256 = sha256Hex(readFileSync(join(recs, "02-target.json")));
          writeJson(recs, "report.json", {
            pages: rows.map((row) => ({ source_ref: checkedRef, final_record_sha256, ...row })),
          });
          writeBytes(photos, "target.jpg", secondImg);
          writeJson(photos, "photos-manifest.json", {
            version: 1,
            photos: [manifestEntry("target.jpg", secondImg, checkedRef)],
          });
          if (replace) {
            caseStore.rows.set(checkedRef, {
              source_ref: checkedRef,
              kind: "page",
              path: null,
              transcript: makePage(checkedRef, "Older title"),
              transcript_status: "machine_read",
            });
          }
        },
      })),
    );

    const refusalCases: RefusalCase[] = [
      ...checkedCases,
      ...reportCases,
      ...photoCases,
      {
        name: "missing recordsDir",
        setup: ({ outside }) => ({ recordsDir: join(outside, "missing-records") }),
        expectedProblem: /records folder .* could not be read/,
      },
      {
        name: "invalid UTF-8 byte 0xff in record file",
        setup: ({ recs }) => {
          const text = JSON.stringify(makePage("sample:M:2a", "MARKER"));
          writeFileSync(join(recs, "02-bad.json"), withInvalidUtf8Byte(text, "MARKER"));
        },
        expectedProblem: /02-bad\.json:.*UTF-8/i,
      },
      {
        name: "invalid JSON in record file",
        setup: ({ recs }) => {
          writeFileSync(join(recs, "02-target.json"), "{ not valid json", "utf8");
        },
        expectedProblem: /02-target\.json: invalid JSON/,
      },
      {
        name: "record fails schema validation",
        setup: ({ recs }) => {
          writeJson(recs, "02-target.json", { ...makePage("sample:M:2a"), extra_key: "nope" });
        },
        expectedProblem: /02-target\.json.*extra_key/,
      },
      {
        name: "multiple record errors in one batch (schema, JSON, duplicate all reported)",
        setup: ({ recs }) => {
          writeJson(recs, "02-bad-schema.json", { ...makePage("sample:M:2a"), extra_a: 1 });
          writeFileSync(join(recs, "03-bad-json.json"), "{ broken", "utf8");
          writeJson(recs, "04-bad-schema-2.json", { ...makePage("sample:M:4a"), extra_b: 2 });
          writeJson(recs, "05-dup.json", makePage("sample:M:1a"));
        },
        expectedProblems: [
          /02-bad-schema\.json.*extra_a/,
          /03-bad-json\.json: invalid JSON/,
          /04-bad-schema-2\.json.*extra_b/,
          /duplicate source_ref "sample:M:1a".*05-dup\.json/,
        ],
      },
      {
        name: "NUL character in record text",
        setup: ({ recs }) => {
          writeJson(recs, "02-target.json", makePage("sample:M:2a", "Bad\u0000title"));
        },
        expectedProblem: /02-target\.json:.*cannot store/,
      },
      {
        name: "lone high surrogate in record text",
        setup: ({ recs }) => {
          writeJson(recs, "02-target.json", makePage("sample:M:2a", "Compare \u{1D465} and y".slice(0, 9)));
        },
        expectedProblem: /02-target\.json:.*cannot store/,
      },
      {
        name: "lone low surrogate in record text",
        setup: ({ recs }) => {
          writeJson(recs, "02-target.json", makePage("sample:M:2a", "Bad\uDC00title"));
        },
        expectedProblem: /02-target\.json:.*cannot store/,
      },
      {
        name: "U+FFFD replacement character in nested record string",
        setup: ({ recs }) => {
          const page = makePage("sample:M:2a");
          page.sections[0].items[0].printed = "3 + \uFFFD =";
          writeJson(recs, "02-target.json", page);
        },
        expectedProblem: /02-target\.json: \$\.sections\[0\]\.items\[0\]\.printed:.*U\+FFFD/i,
      },
      {
        name: "duplicate source_ref across two record files",
        setup: ({ recs }) => {
          writeJson(recs, "02-dup.json", makePage("sample:M:1a"));
        },
        expectedProblem: /duplicate source_ref "sample:M:1a"/,
      },
      {
        name: "symlink record file",
        setup: ({ recs, outside }) => {
          writeJson(outside, "secret.json", makePage("sample:M:2a"));
          symlinkSync(join(outside, "secret.json"), join(recs, "02-link.json"));
        },
        expectedProblem: /02-link\.json: refusing symlink/,
      },
      {
        name: "symlink status.json",
        setup: ({ recs, outside }) => {
          writeJson(outside, "status.json", { "sample:M:1a": "double_read" });
          symlinkSync(join(outside, "status.json"), join(recs, "status.json"));
        },
        expectedProblem: /Refusing to read symlink: .*status\.json/,
      },
      {
        name: "invalid UTF-8 byte 0xff in status.json",
        setup: ({ recs }) => {
          const text = JSON.stringify({ "sample:M:1a": "MARKER" });
          writeFileSync(join(recs, "status.json"), withInvalidUtf8Byte(text, "MARKER"));
        },
        expectedProblem: /Damaged file \(Invalid UTF-8 in .*status\.json\)/,
      },
      {
        name: "U+FFFD replacement character in status.json key",
        setup: ({ recs }) => {
          writeJson(recs, "status.json", {
            "sample:M:1a": "double_read",
            "sample:M:2\uFFFDa": "double_read",
          });
        },
        expectedProblem: /status\.json: "sample:M:2\uFFFDa" is not a page id/,
      },
      {
        name: "NUL character in status.json key",
        setup: ({ recs }) => {
          writeJson(recs, "status.json", {
            "sample:M:1a": "double_read",
            "sample:M:2\u0000a": "double_read",
          });
        },
        expectedProblem: /status\.json: "sample:M:2\\u0000a" is not a page id/,
      },
      {
        name: "lone surrogate in status.json key",
        setup: ({ recs }) => {
          writeJson(recs, "status.json", {
            "sample:M:1a": "double_read",
            "sample:M:2\uD800a": "double_read",
          });
        },
        expectedProblem: /status\.json: "sample:M:2\\ud800a" is not a page id/,
      },
      {
        name: "invalid JSON in status.json",
        setup: ({ recs }) => {
          writeFileSync(join(recs, "status.json"), "{ bad", "utf8");
        },
        expectedProblem: /Damaged file \(Invalid JSON in .*status\.json\)/,
      },
      {
        name: "non-object status.json",
        setup: ({ recs }) => {
          writeJson(recs, "status.json", ["double_read"]);
        },
        expectedProblem: /status\.json: must be a JSON object/,
      },
      {
        name: "unknown status value",
        setup: ({ recs }) => {
          writeJson(recs, "02-target.json", makePage("sample:M:2a"));
          writeJson(recs, "status.json", { "sample:M:2a": "verified_by_magic" });
        },
        expectedProblem: /unknown status for "sample:M:2a"/,
      },
      {
        name: "prototype property keys in status.json",
        setup: ({ recs }) => {
          writeFileSync(
            join(recs, "status.json"),
            '{"__proto__":"machine_read","constructor":"double_read","toString":"human_checked"}\n',
            "utf8",
          );
        },
        expectedProblems: [
          /"__proto__" is not a page id/,
          /"constructor" is not a page id/,
          /"toString" is not a page id/,
        ],
      },
      {
        name: "prototype property name as status value in status.json",
        setup: ({ recs }) => {
          writeFileSync(join(recs, "status.json"), '{"sample:M:1a":"toString"}\n', "utf8");
        },
        expectedProblem: /unknown status for "sample:M:1a": "toString"/,
      },
      {
        name: "orphan source_ref in status.json",
        setup: ({ recs }) => {
          writeJson(recs, "status.json", { "sample:M:99a": "double_read" });
        },
        expectedProblem: /"sample:M:99a" has no matching record file/,
      },
      {
        name: "agreement_accepted without single_read",
        setup: ({ recs }) => {
          writeJson(recs, "02-target.json", makeContents("sample:M:contents"));
          writeJson(recs, "status.json", { "sample:M:contents": "agreement_accepted" });
        },
        expectedProblem: /sample:M:contents.*single_read/,
      },
      {
        name: "agreement_accepted with empty single_read",
        setup: ({ recs }) => {
          writeJson(recs, "02-target.json", { ...makeContents("sample:M:contents"), single_read: [] });
          writeJson(recs, "status.json", { "sample:M:contents": "agreement_accepted" });
        },
        expectedProblem: /sample:M:contents.*single_read/,
      },
      {
        name: "single_read on default machine_read",
        setup: ({ recs }) => {
          writeJson(recs, "02-target.json", {
            ...makeContents("sample:M:contents"),
            single_read: ["topics[0].title"],
          });
        },
        expectedProblem: /sample:M:contents.*single_read/,
      },
      {
        name: "single_read on explicit machine_read",
        setup: ({ recs }) => {
          writeJson(recs, "02-target.json", {
            ...makeContents("sample:M:contents"),
            single_read: ["topics[0].title"],
          });
          writeJson(recs, "status.json", { "sample:M:contents": "machine_read" });
        },
        expectedProblem: /sample:M:contents.*single_read/,
      },
      {
        name: "single_read on double_read",
        setup: ({ recs }) => {
          writeJson(recs, "02-target.json", {
            ...makeContents("sample:M:contents"),
            single_read: ["topics[0].title"],
          });
          writeJson(recs, "status.json", { "sample:M:contents": "double_read" });
        },
        expectedProblem: /sample:M:contents.*single_read/,
      },
      {
        name: "single_read on human_checked",
        setup: ({ recs }) => {
          writeJson(recs, "02-target.json", { ...makePage("sample:M:2a"), single_read: ["topic.title"] });
          writeJson(recs, "status.json", { "sample:M:2a": "human_checked" });
        },
        expectedProblem: /sample:M:2a.*single_read/,
      },
      {
        name: "single_read path out of range",
        setup: ({ recs }) => {
          writeJson(recs, "02-target.json", {
            ...makeContents("sample:M:contents"),
            single_read: ["topics[9].title"],
          });
          writeJson(recs, "status.json", { "sample:M:contents": "agreement_accepted" });
        },
        expectedProblem: /sample:M:contents.*topics\[9\]\.title/,
      },
      {
        name: "single_read path using [] syntax",
        setup: ({ recs }) => {
          writeJson(recs, "02-target.json", {
            ...makePage("sample:M:2a"),
            single_read: ["sections[0].scaffolds[]"],
          });
          writeJson(recs, "status.json", { "sample:M:2a": "agreement_accepted" });
        },
        expectedProblem: /sample:M:2a.*sections\[0\]\.scaffolds\[\]/,
      },
      {
        name: "single_read path targeting metadata single_read",
        setup: ({ recs }) => {
          writeJson(recs, "02-target.json", { ...makePage("sample:M:2a"), single_read: ["single_read"] });
          writeJson(recs, "status.json", { "sample:M:2a": "agreement_accepted" });
        },
        expectedProblem: /sample:M:2a.*single_read/,
      },
      {
        name: "photosDir is not a directory",
        usePhotos: true,
        setup: ({ outside }) => {
          const notDir = join(outside, "not-a-dir");
          writeFileSync(notDir, "x", "utf8");
          return { photosDir: notDir };
        },
        expectedProblem: /is not a directory/,
      },
      {
        name: "missing photos-manifest.json",
        usePhotos: true,
        setup: ({ photos }) => {
          rmSync(join(photos, "photos-manifest.json"));
        },
        expectedProblem: /photos-manifest\.json/,
      },
      {
        name: "symlink photos-manifest.json",
        usePhotos: true,
        setup: ({ photos, outside }) => {
          rmSync(join(photos, "photos-manifest.json"));
          writeJson(outside, "photos-manifest.json", { version: 1, photos: [] });
          symlinkSync(join(outside, "photos-manifest.json"), join(photos, "photos-manifest.json"));
        },
        expectedProblem: /Refusing to read symlink: .*photos-manifest\.json/,
      },
      {
        name: "invalid UTF-8 byte 0xff in photos-manifest.json",
        usePhotos: true,
        setup: ({ photos }) => {
          const text = JSON.stringify({
            version: 1,
            photos: [{ ...manifestEntry("good.jpg", goodImg, "sample:M:1a"), original_name: "MARKER" }],
          });
          writeFileSync(join(photos, "photos-manifest.json"), withInvalidUtf8Byte(text, "MARKER"));
        },
        expectedProblem: /Damaged file \(Invalid UTF-8 in .*photos-manifest\.json\)/,
      },
      {
        name: "U+FFFD replacement character in photos-manifest.json field",
        usePhotos: true,
        setup: ({ photos }) => {
          writeJson(photos, "photos-manifest.json", {
            version: 1,
            photos: [
              { ...manifestEntry("good.jpg", goodImg, "sample:M:1a"), original_name: "IMG_\uFFFD.jpg" },
            ],
          });
        },
        expectedProblem: /photos-manifest\.json: \$\.photos\[0\]\.original_name:.*U\+FFFD/i,
      },
      {
        name: "NUL character in photos-manifest.json field",
        usePhotos: true,
        setup: ({ photos }) => {
          writeJson(photos, "photos-manifest.json", {
            version: 1,
            photos: [
              { ...manifestEntry("good.jpg", goodImg, "sample:M:1a"), original_name: "IMG_\u0000.jpg" },
            ],
          });
        },
        expectedProblem: /photos-manifest\.json: \$\.photos\[0\]\.original_name:.*cannot store/i,
      },
      {
        name: "lone surrogate in photos-manifest.json field",
        usePhotos: true,
        setup: ({ photos }) => {
          writeJson(photos, "photos-manifest.json", {
            version: 1,
            photos: [
              { ...manifestEntry("good.jpg", goodImg, "sample:M:1a"), original_name: "IMG_\uDC00.jpg" },
            ],
          });
        },
        expectedProblem: /photos-manifest\.json: \$\.photos\[0\]\.original_name:.*cannot store/i,
      },
      {
        name: "invalid JSON in photos-manifest.json",
        usePhotos: true,
        setup: ({ photos }) => {
          writeFileSync(join(photos, "photos-manifest.json"), "{ bad", "utf8");
        },
        expectedProblem: /Damaged file \(Invalid JSON in .*photos-manifest\.json\)/,
      },
      {
        name: "wrong shape photos-manifest.json",
        usePhotos: true,
        setup: ({ photos }) => {
          writeJson(photos, "photos-manifest.json", { version: 2, photos: [] });
        },
        expectedProblem: /version: 1 and a photos array/,
      },
      {
        name: "non-object entry in photos-manifest.json",
        usePhotos: true,
        setup: ({ photos }) => {
          writeJson(photos, "photos-manifest.json", {
            version: 1,
            photos: [manifestEntry("good.jpg", goodImg, "sample:M:1a"), "bad-entry"],
          });
        },
        expectedProblem: /photos\[1\] must be an object/,
      },
      {
        name: "empty source_ref in photos-manifest.json",
        usePhotos: true,
        setup: ({ photos }) => {
          writeJson(photos, "photos-manifest.json", {
            version: 1,
            photos: [manifestEntry("good.jpg", goodImg, "sample:M:1a"), manifestEntry("x.jpg", secondImg, "   ")],
          });
        },
        expectedProblem: /photos\[1\]\.source_ref must be a non-empty string/,
      },
      {
        name: "duplicate source_ref in photos-manifest.json",
        usePhotos: true,
        setup: ({ photos }) => {
          writeJson(photos, "photos-manifest.json", {
            version: 1,
            photos: [
              manifestEntry("good.jpg", goodImg, "sample:M:1a"),
              manifestEntry("dup.jpg", secondImg, "sample:M:1a"),
            ],
          });
        },
        expectedProblem: /photos-manifest\.json: duplicate source_ref "sample:M:1a"/,
      },
      {
        name: "path traversal in manifest file name",
        usePhotos: true,
        setup: ({ recs, photos }) => {
          writeJson(recs, "02-target.json", makePage("sample:M:2a"));
          writeJson(photos, "photos-manifest.json", {
            version: 1,
            photos: [
              manifestEntry("good.jpg", goodImg, "sample:M:1a"),
              manifestEntry("../escape.jpg", secondImg, "sample:M:2a"),
            ],
          });
        },
        expectedProblem: /outside the photos folder/,
      },
      {
        name: "unsupported photo extension (.gif)",
        usePhotos: true,
        setup: ({ recs, photos }) => {
          writeJson(recs, "02-target.json", makePage("sample:M:2a"));
          writeBytes(photos, "bad.gif", secondImg);
          writeJson(photos, "photos-manifest.json", {
            version: 1,
            photos: [
              manifestEntry("good.jpg", goodImg, "sample:M:1a"),
              manifestEntry("bad.gif", secondImg, "sample:M:2a"),
            ],
          });
        },
        expectedProblem: /unsupported photo extension "\.gif"/,
      },
      {
        name: "inherited property extension (mask.constructor)",
        usePhotos: true,
        setup: ({ recs, photos }) => {
          writeJson(recs, "02-target.json", makePage("sample:M:2a"));
          writeBytes(photos, "mask.constructor", secondImg);
          writeJson(photos, "photos-manifest.json", {
            version: 1,
            photos: [
              manifestEntry("good.jpg", goodImg, "sample:M:1a"),
              manifestEntry("mask.constructor", secondImg, "sample:M:2a"),
            ],
          });
        },
        expectedProblem: /unsupported photo extension.*mask\.constructor/,
      },
      {
        name: "invalid sha256 format in manifest",
        usePhotos: true,
        setup: ({ recs, photos }) => {
          writeJson(recs, "02-target.json", makePage("sample:M:2a"));
          writeBytes(photos, "target.jpg", secondImg);
          writeJson(photos, "photos-manifest.json", {
            version: 1,
            photos: [
              manifestEntry("good.jpg", goodImg, "sample:M:1a"),
              { ...manifestEntry("target.jpg", secondImg, "sample:M:2a"), sha256: "not-hex" },
            ],
          });
        },
        expectedProblem: /sha256 must be a 64-character hex string/,
      },
      {
        name: "missing photo file",
        usePhotos: true,
        setup: ({ recs, photos }) => {
          writeJson(recs, "02-target.json", makePage("sample:M:2a"));
          writeJson(photos, "photos-manifest.json", {
            version: 1,
            photos: [
              manifestEntry("good.jpg", goodImg, "sample:M:1a"),
              manifestEntry("missing.jpg", secondImg, "sample:M:2a"),
            ],
          });
        },
        expectedProblem: /sample:M:2a \(missing\.jpg\): missing file/,
      },
      {
        name: "symlink photo file",
        usePhotos: true,
        setup: ({ recs, photos }) => {
          writeJson(recs, "02-target.json", makePage("sample:M:2a"));
          symlinkSync(join(photos, "good.jpg"), join(photos, "link.jpg"));
          writeJson(photos, "photos-manifest.json", {
            version: 1,
            photos: [
              manifestEntry("good.jpg", goodImg, "sample:M:1a"),
              manifestEntry("link.jpg", goodImg, "sample:M:2a"),
            ],
          });
        },
        expectedProblem: /link\.jpg.*refusing symlink/,
      },
      {
        name: "non-regular photo file (directory)",
        usePhotos: true,
        setup: ({ recs, photos }) => {
          writeJson(recs, "02-target.json", makePage("sample:M:2a"));
          mkdirSync(join(photos, "dir.jpg"), { recursive: true });
          writeJson(photos, "photos-manifest.json", {
            version: 1,
            photos: [
              manifestEntry("good.jpg", goodImg, "sample:M:1a"),
              manifestEntry("dir.jpg", secondImg, "sample:M:2a"),
            ],
          });
        },
        expectedProblem: /dir\.jpg.*not a regular file/,
      },
      {
        name: "empty photo file (0 bytes)",
        usePhotos: true,
        setup: ({ recs, photos }) => {
          writeJson(recs, "02-target.json", makePage("sample:M:2a"));
          const empty = new Uint8Array(0);
          writeBytes(photos, "empty.png", empty);
          writeJson(photos, "photos-manifest.json", {
            version: 1,
            photos: [
              manifestEntry("good.jpg", goodImg, "sample:M:1a"),
              manifestEntry("empty.png", empty, "sample:M:2a"),
            ],
          });
        },
        expectedProblem: /empty\.png.*file size 0 bytes is not allowed/,
      },
      {
        name: "photo too large (above bucket limit)",
        usePhotos: true,
        setup: ({ recs, photos }) => {
          writeJson(recs, "02-target.json", makePage("sample:M:2a"));
          const bigPath = join(photos, "big.jpg");
          writeFileSync(bigPath, "");
          truncateSync(bigPath, MAX_REFERENCE_PHOTO_BYTES + 1);
          writeJson(photos, "photos-manifest.json", {
            version: 1,
            photos: [
              manifestEntry("good.jpg", goodImg, "sample:M:1a"),
              { ...manifestEntry("big.jpg", secondImg, "sample:M:2a"), sha256: "a".repeat(64) },
            ],
          });
        },
        expectedProblem: /big\.jpg.*above the limit/,
      },
      {
        name: "photo hash mismatch",
        usePhotos: true,
        setup: ({ recs, photos }) => {
          writeJson(recs, "02-target.json", makePage("sample:M:2a"));
          writeBytes(photos, "bad-hash.jpg", secondImg);
          writeJson(photos, "photos-manifest.json", {
            version: 1,
            photos: [
              manifestEntry("good.jpg", goodImg, "sample:M:1a"),
              { ...manifestEntry("bad-hash.jpg", secondImg, "sample:M:2a"), sha256: "b".repeat(64) },
            ],
          });
        },
        expectedProblem: /sample:M:2a.*sha256 mismatch/,
      },
      {
        name: "multiple photo hash mismatches in one batch (all reported)",
        usePhotos: true,
        setup: ({ recs, photos }) => {
          writeJson(recs, "02-target.json", makePage("sample:M:2a"));
          writeJson(recs, "03-target.json", makePage("sample:M:3a"));
          writeBytes(photos, "bad-hash-1.jpg", secondImg);
          writeBytes(photos, "bad-hash-2.jpg", new Uint8Array([9, 10, 11, 12]));
          writeJson(photos, "photos-manifest.json", {
            version: 1,
            photos: [
              manifestEntry("good.jpg", goodImg, "sample:M:1a"),
              { ...manifestEntry("bad-hash-1.jpg", secondImg, "sample:M:2a"), sha256: "b".repeat(64) },
              {
                ...manifestEntry("bad-hash-2.jpg", new Uint8Array([9, 10, 11, 12]), "sample:M:3a"),
                sha256: "c".repeat(64),
              },
            ],
          });
        },
        expectedProblems: [
          /sample:M:2a \(bad-hash-1\.jpg\): sha256 mismatch/,
          /sample:M:3a \(bad-hash-2\.jpg\): sha256 mismatch/,
        ],
      },
      {
        name: "existing storage object sha256 mismatch for new row",
        usePhotos: true,
        setup: ({ recs, photos, store: caseStore }) => {
          writeJson(recs, "02-target.json", makePage("sample:M:2a"));
          writeBytes(photos, "target.jpg", secondImg);
          writeJson(photos, "photos-manifest.json", {
            version: 1,
            photos: [
              manifestEntry("good.jpg", goodImg, "sample:M:1a"),
              manifestEntry("target.jpg", secondImg, "sample:M:2a"),
            ],
          });
          caseStore.objects.set(contentPath("sample:M:2a", "jpg", secondImg), {
            bytes: new Uint8Array([99, 98, 97]),
            contentType: "image/jpeg",
          });
        },
        expectedProblem: /sample\/M\/2a\.[0-9a-f]{16}\.jpg" has other bytes/,
      },
      ...["sample/M/2a.jpg", contentPath("sample:M:2a", "jpg", secondImg)].map((storedPath) => ({
        name: `existing storage object sha256 mismatch for the row with the path ${storedPath}`,
        usePhotos: true,
        replace: true,
        setup: ({ recs, photos, store: caseStore }: Parameters<RefusalCase["setup"]>[0]) => {
          writeJson(recs, "02-target.json", makePage("sample:M:2a"));
          writeBytes(photos, "target.jpg", secondImg);
          writeJson(photos, "photos-manifest.json", {
            version: 1,
            photos: [
              manifestEntry("good.jpg", goodImg, "sample:M:1a"),
              manifestEntry("target.jpg", secondImg, "sample:M:2a"),
            ],
          });
          caseStore.rows.set("sample:M:2a", {
            source_ref: "sample:M:2a",
            kind: "page",
            path: storedPath,
            transcript: makePage("sample:M:2a"),
            transcript_status: "machine_read",
          });
          for (const path of ["sample/M/2a.jpg", contentPath("sample:M:2a", "jpg", secondImg)]) {
            caseStore.objects.set(path, { bytes: new Uint8Array([99, 98, 97]), contentType: "image/jpeg" });
          }
        },
        expectedProblem: /sample\/M\/2a\.[0-9a-f]{16}\.jpg" has other bytes/,
      })),
    ];

    for (const c of refusalCases) {
      const caseDir = mkdtempSync(join(rootDir, "refuse-"));
      const recs = join(caseDir, "records");
      const photos = join(caseDir, "photos");
      const outside = join(caseDir, "outside");
      mkdirSync(recs, { recursive: true });
      mkdirSync(outside, { recursive: true });
      writeJson(recs, "01-good.json", makePage("sample:M:1a"));
      if (c.usePhotos) {
        writeBytes(photos, "good.jpg", goodImg);
        writeJson(photos, "photos-manifest.json", {
          version: 1,
          photos: [manifestEntry("good.jpg", goodImg, "sample:M:1a")],
        });
      }
      const caseStore = new MemoryReferenceStore();
      const override = c.setup({ recs, photos, outside, store: caseStore }) ?? {};
      const rowsBefore = caseStore.rows.size;
      const objectsBefore = caseStore.objects.size;

      const res = await importReferenceRecords({
        recordsDir: override.recordsDir ?? recs,
        ...(c.usePhotos || override.photosDir ? { photosDir: override.photosDir ?? photos } : {}),
        ...(c.replace ? { replace: true } : {}),
        store: caseStore,
      });

      expect(res.ok, c.name).toBe(false);
      expect(res.stopped, c.name).toBeUndefined();
      expect(res.counts.inserted, c.name).toBe(0);
      expect(res.counts.replaced, c.name).toBe(0);
      expect(res.counts.photosUploaded, c.name).toBe(0);
      expect(caseStore.rows.size, c.name).toBe(rowsBefore);
      expect(caseStore.objects.size, c.name).toBe(objectsBefore);
      expect(
        caseStore.calls.filter((call) => WRITE_CALL_RE.test(call)),
        `${c.name} must perform zero writes`,
      ).toEqual([]);
      const patterns = c.expectedProblems ?? (c.expectedProblem ? [c.expectedProblem] : []);
      expect(patterns.length, `${c.name} must define expected problem pattern(s)`).toBeGreaterThan(0);
      for (const pattern of patterns) {
        expect(
          res.problems.some((p) => pattern.test(p)),
          `${c.name} missing ${pattern}: ${res.problems.join("; ")}`,
        ).toBe(true);
      }
    }
  });

  it("is idempotent on re-run and reports skipped_different without modifying existing rows or uploading photos", async () => {
    const page1 = makePage("sample:M:3a", "First title");
    const page2 = makePage("sample:M:4a", "Second title");
    writeJson(recordsDir, "p1.json", page1);
    writeJson(recordsDir, "p2.json", page2);

    const first = await importReferenceRecords({ recordsDir, store });
    expect(first.ok).toBe(true);
    expect(first.counts.inserted).toBe(2);

    const second = await importReferenceRecords({ recordsDir, store });
    expect(second.ok).toBe(true);
    expect(second.counts).toEqual({
      recordsRead: 2,
      inserted: 0,
      replaced: 0,
      skipped: 2,
      skippedDifferent: 0,
      photosUploaded: 0,
    });

    // Mutate page2 on disk and add a photo for page2 - existing row must not change and photo must not upload.
    writeJson(recordsDir, "p2.json", makePage("sample:M:4a", "Changed title"));
    const img = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    writeBytes(photosDir, "IMG_0002.jpg", img);
    writeJson(photosDir, "photos-manifest.json", {
      version: 1,
      photos: [
        {
          file: "IMG_0002.jpg",
          sha256: sha256Hex(img),
          original_name: "IMG_0002.jpg",
          width: 3024,
          height: 4032,
          source_ref: "sample:M:4a",
        },
      ],
    });

    const third = await importReferenceRecords({ recordsDir, photosDir, store });
    expect(third.ok).toBe(true);
    expect(third.counts).toEqual({
      recordsRead: 2,
      inserted: 0,
      replaced: 0,
      skipped: 1,
      skippedDifferent: 1,
      photosUploaded: 0,
    });
    expect(third.skippedDifferentRefs).toEqual(["sample:M:4a"]);
    expect((store.rows.get("sample:M:4a")?.transcript as PageRecord).topic.title).toBe(
      "Second title",
    );
    expect(store.objects.size).toBe(0);
    expect(formatImportResult(third)).toContain("sample:M:4a");
  });

  it("uploads matched photos before row insert, ignores unmanifested or unidentified photos, and never overwrites existing objects", async () => {
    writeJson(recordsDir, "p1.json", makePage("sample:M:3a"));
    writeJson(recordsDir, "p2.json", makePage("sample:M:3b"));
    writeJson(recordsDir, "p3.json", makePage("sample:M:4a"));

    const img1 = new Uint8Array([1, 2, 3, 4]);
    const img2 = new Uint8Array([5, 6, 7, 8]);
    const other = new Uint8Array([7, 7, 7]);
    const loose = new Uint8Array([9, 9, 9]);
    writeBytes(photosDir, "IMG_0001.jpg", img1);
    writeBytes(photosDir, "IMG_0002.png", img2);
    writeBytes(photosDir, "OTHER.jpg", other);
    writeBytes(photosDir, "UNLISTED.jpg", loose);
    writeJson(photosDir, "photos-manifest.json", {
      version: 1,
      photos: [
        {
          file: "IMG_0001.jpg",
          sha256: sha256Hex(img1),
          original_name: "IMG_0001.jpg",
          width: 3024,
          height: 4032,
          source_ref: "sample:M:3a",
        },
        {
          file: "IMG_0002.png",
          sha256: sha256Hex(img2),
          original_name: "IMG_0002.png",
          width: 3024,
          height: 4032,
          source_ref: "sample:M:3b",
        },
        {
          // Manifest entry for a record not in this batch: ignored
          file: "OTHER.jpg",
          sha256: sha256Hex(other),
          original_name: "OTHER.jpg",
          width: 3024,
          height: 4032,
          source_ref: "sample:M:99a",
        },
        {
          // No source_ref yet: ignored
          file: "UNIDENTIFIED.jpg",
          sha256: "0".repeat(64),
          original_name: "UNIDENTIFIED.jpg",
          width: 3024,
          height: 4032,
        },
      ],
    });

    // Pre-populate the matching object for sample:M:3b so import reuses it without overwriting.
    const path3a = contentPath("sample:M:3a", "jpg", img1);
    const path3b = contentPath("sample:M:3b", "png", img2);
    store.objects.set(path3b, {
      bytes: new Uint8Array(img2),
      contentType: "image/png",
    });

    const res = await importReferenceRecords({ recordsDir, photosDir, store });
    expect(res.ok).toBe(true);
    expect(res.counts).toEqual({
      recordsRead: 3,
      inserted: 3,
      replaced: 0,
      skipped: 0,
      skippedDifferent: 0,
      photosUploaded: 1,
    });
    expect(store.rows.get("sample:M:3a")?.path).toBe(path3a);
    expect(store.rows.get("sample:M:3b")?.path).toBe(path3b);
    expect(store.rows.get("sample:M:4a")?.path).toBeNull();
    expect(store.objects.get(path3a)?.contentType).toBe("image/jpeg");
    expect(store.objects.get(path3b)?.bytes).toEqual(img2);
    expect([...store.objects.keys()].sort()).toEqual([path3a, path3b]);

    // Upload must happen before row insert for sample:M:3a.
    const uploadIdx = store.calls.indexOf(`uploadObject:${path3a}`);
    const insertIdx = store.calls.indexOf("insertRow:sample:M:3a");
    expect(uploadIdx).toBeGreaterThan(-1);
    expect(insertIdx).toBeGreaterThan(uploadIdx);
  });

  it("refuses dry-run on invalid input and performs no write calls on valid dry-run", async () => {
    writeJson(recordsDir, "p1.json", makePage("sample:M:3a"));
    const img = new Uint8Array([10, 20, 30]);
    writeBytes(photosDir, "IMG_0001.jpg", img);
    writeJson(photosDir, "photos-manifest.json", {
      version: 1,
      photos: [
        {
          file: "IMG_0001.jpg",
          sha256: sha256Hex(img),
          original_name: "IMG_0001.jpg",
          width: 3024,
          height: 4032,
          source_ref: "sample:M:3a",
        },
      ],
    });

    const res = await importReferenceRecords({
      recordsDir,
      photosDir,
      dryRun: true,
      store,
    });
    expect(res.ok).toBe(true);
    expect(res.dryRun).toBe(true);
    expect(res.counts).toEqual({
      recordsRead: 1,
      inserted: 1,
      replaced: 0,
      skipped: 0,
      skippedDifferent: 0,
      photosUploaded: 1,
    });
    expect(store.rows.size).toBe(0);
    expect(store.objects.size).toBe(0);
    expect(store.calls.some((c) => c.startsWith("insertRow:") || c.startsWith("uploadObject:"))).toBe(
      false,
    );
    expect(formatImportResult(res)).toContain("Dry run");
  });

  it("reclassifies concurrent duplicate inserts as skipped or skipped_different instead of inflating inserted", async () => {
    const page1 = makePage("sample:M:3a", "Same title");
    const page2 = makePage("sample:M:4a", "Local title");
    writeJson(recordsDir, "p1.json", page1);
    writeJson(recordsDir, "p2.json", page2);

    // Simulate another writer inserting both rows after initial findExisting returns empty.
    let initialLookupDone = false;
    const baseFindExisting = store.findExisting.bind(store);
    store.findExisting = async (sourceRefs: string[]) => {
      const result = await baseFindExisting(sourceRefs);
      if (!initialLookupDone) {
        initialLookupDone = true;
        store.rows.set("sample:M:3a", {
          source_ref: "sample:M:3a",
          kind: "page",
          path: null,
          transcript: structuredClone(page1),
          transcript_status: "machine_read",
        });
        store.rows.set("sample:M:4a", {
          source_ref: "sample:M:4a",
          kind: "page",
          path: null,
          transcript: makePage("sample:M:4a", "Concurrent different title"),
          transcript_status: "machine_read",
        });
      }
      return result;
    };

    const res = await importReferenceRecords({ recordsDir, store });
    expect(res.ok).toBe(true);
    expect(res.counts).toEqual({
      recordsRead: 2,
      inserted: 0,
      replaced: 0,
      skipped: 1,
      skippedDifferent: 1,
      photosUploaded: 0,
    });
    expect(res.skippedDifferentRefs).toEqual(["sample:M:4a"]);
  });

  it("CLI fails with a clear error before reading files when SUPABASE_URL or SUPABASE_SECRET_KEY is missing", () => {
    const scriptPath = resolve(process.cwd(), "scripts/reference-import.mjs");
    let failed = false;
    let stderr = "";
    try {
      execFileSync(process.execPath, [scriptPath, "--records", join(rootDir, "does-not-exist")], {
        env: { NODE_ENV: "test", PATH: process.env.PATH ?? "" },
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (err) {
      failed = true;
      const e = err as { status?: number; stderr?: string };
      expect(e.status).not.toBe(0);
      stderr = e.stderr ?? "";
    }
    expect(failed).toBe(true);
    expect(stderr).toContain("SUPABASE_URL");
    expect(stderr).toContain("SUPABASE_SECRET_KEY");
  });

  it("CLI sends the calls of the store, and exits with an error when another run changes the row first", async () => {
    const ref = "sample:M:3a";
    const [oldImg, newImg] = [new Uint8Array([1, 2, 3, 4]), new Uint8Array([5, 6, 7, 8])];
    const fake = new FakeSupabase(store);
    const r2Objects = new Map<string, { bytes: Uint8Array; sha: string | null }>();
    const r2Calls: Array<{ method: string; key: string; ifNoneMatch: string | null; metaSha: string | null }> = [];
    const server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const body = Buffer.concat(chunks);
      const urlPath = req.url ?? "/";
      if (urlPath.startsWith("/r2/curriculum-reference/")) {
        const key = decodeURIComponent(urlPath.slice("/r2/curriculum-reference/".length));
        const method = req.method ?? "GET";
        const ifNoneMatch = typeof req.headers["if-none-match"] === "string" ? req.headers["if-none-match"] : null;
        const metaSha = typeof req.headers["x-amz-meta-sha256"] === "string" ? req.headers["x-amz-meta-sha256"] : null;
        r2Calls.push({ method, key, ifNoneMatch, metaSha });
        if (method === "PUT") {
          if (ifNoneMatch === "*" && r2Objects.has(key)) {
            res.writeHead(412);
            res.end();
            return;
          }
          r2Objects.set(key, { bytes: new Uint8Array(body), sha: metaSha });
          res.writeHead(200);
          res.end();
          return;
        }
        if (method === "HEAD") {
          const entry = r2Objects.get(key);
          if (!entry) {
            res.writeHead(404);
            res.end();
            return;
          }
          res.writeHead(200, entry.sha ? { "x-amz-meta-sha256": entry.sha } : {});
          res.end();
          return;
        }
        res.writeHead(405);
        res.end();
        return;
      }
      const isJson = req.headers["content-type"]?.includes("json") ?? false;
      const answer = await fake.fetch(`http://db.invalid${urlPath}`, {
        method: req.method,
        headers: Object.entries(req.headers).map(([key, value]) => [key, String(value)] as [string, string]),
        ...(body.length > 0 ? { body: isJson ? body.toString("utf8") : new Uint8Array(body) } : {}),
      });
      res.writeHead(answer.status, { "content-type": answer.headers.get("content-type") ?? "image/jpeg" });
      res.end(Buffer.from(await answer.arrayBuffer()));
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as AddressInfo;
    const runCli = (title: string, img: Uint8Array) => {
      writeJson(recordsDir, "p1.json", makePage(ref, title));
      writeBytes(photosDir, "a.jpg", img);
      writeJson(photosDir, "photos-manifest.json", { version: 1, photos: [{ file: "a.jpg", sha256: sha256Hex(img), source_ref: ref }] });
      const args = [resolve(process.cwd(), "scripts/reference-import.mjs"), "--records", recordsDir, "--photos", photosDir, "--replace"];
      const env = {
        NODE_ENV: "test" as const,
        PATH: process.env.PATH ?? "",
        SUPABASE_URL: `http://127.0.0.1:${port}`,
        SUPABASE_SECRET_KEY: "key",
        R2_ACCOUNT_ID: "test-acct",
        R2_ACCESS_KEY_ID: "test-key",
        R2_SECRET_ACCESS_KEY: "test-secret",
        R2_ENDPOINT: `http://127.0.0.1:${port}/r2`,
      };
      return new Promise<{ code: number; output: string }>((done) => {
        execFile(process.execPath, args, { env }, (err, stdout, stderr) =>
          done({ code: err ? Number(err.code) : 0, output: `${stdout}${stderr}` }),
        );
      });
    };
    try {
      const first = await runCli("First title", oldImg);
      expect(first).toMatchObject({ code: 0, output: expect.stringContaining("inserted=1") });
      const second = await runCli("Second title", newImg);
      expect(second).toMatchObject({ code: 0, output: expect.stringContaining(`new_photo_path: ${ref} -> "${contentPath(ref, "jpg", newImg)}"`) });

      fake.onRequest = ({ method }) => {
        const row = store.rows.get(ref);
        if (method === "PATCH" && row) row.updated_at = "2030-01-01T00:00:00+00:00";
      };
      const third = await runCli("Third title", oldImg);
      expect(third).toMatchObject({ code: 1, output: expect.stringContaining(`problem: ${ref}: the row changed`) });
      expect((store.rows.get(ref)?.transcript as PageRecord).topic.title).toBe("Second title");
      expect(store.rows.get(ref)?.path).toBe(contentPath(ref, "jpg", newImg));
    } finally {
      await new Promise((done) => server.close(done));
    }
    const r2Puts = r2Calls.filter((c) => c.method === "PUT");
    expect(r2Puts.map((c) => c.ifNoneMatch)).toEqual(["*", "*"]);
    expect(r2Puts.map((c) => c.metaSha)).toEqual([sha256Hex(oldImg), sha256Hex(newImg)]);
    expect(fake.sent.filter((r) => r.path.startsWith("/storage/"))).toEqual([]);
    const updates = fake.sent.filter((r) => r.method === "PATCH");
    expect(updates.map((r) => [r.params.get("source_ref"), r.params.get("path"), r.params.get("transcript_status")])).toEqual([
      [`eq.${ref}`, `eq.${contentPath(ref, "jpg", oldImg)}`, "eq.machine_read"],
      [`eq.${ref}`, `eq.${contentPath(ref, "jpg", newImg)}`, "eq.machine_read"],
    ]);
    for (const { params } of updates) expect(params.get("updated_at")).toMatch(/^eq\.2/);
  }, 60_000);

  describe("with replace", () => {
    const WRITE_CALL_RE = /^(insertRow|uploadObject|updateRow):/;
    const oldImg = new Uint8Array([1, 2, 3, 4]);
    const newImg = new Uint8Array([5, 6, 7, 8]);

    function writeCalls(target: MemoryReferenceStore = store): string[] {
      return target.calls.filter((c) => WRITE_CALL_RE.test(c));
    }

    function rowOf(ref: string, target: MemoryReferenceStore = store): StoredRow {
      const row = target.rows.get(ref);
      if (!row) throw new Error(`no row for ${ref}`);
      return row;
    }

    function titleOf(ref: string, target: MemoryReferenceStore = store): string | null {
      return (rowOf(ref, target).transcript as PageRecord).topic.title;
    }

    function writePhotos(entries: Array<{ file: string; bytes: Uint8Array; ref: string }>): void {
      for (const e of entries) writeBytes(photosDir, e.file, e.bytes);
      writeJson(photosDir, "photos-manifest.json", {
        version: 1,
        photos: entries.map((e) => ({
          file: e.file,
          sha256: sha256Hex(e.bytes),
          original_name: e.file,
          width: 3024,
          height: 4032,
          source_ref: e.ref,
        })),
      });
    }

    it("without the flag still counts a different row as skipped_different and writes nothing", async () => {
      writeJson(recordsDir, "p1.json", makePage("sample:M:3a", "First title"));
      await importReferenceRecords({ recordsDir, store });
      writeJson(recordsDir, "p1.json", makePage("sample:M:3a", "Changed title"));
      store.calls = [];

      const res = await importReferenceRecords({ recordsDir, store });
      expect(res.counts).toMatchObject({ replaced: 0, skippedDifferent: 1 });
      expect(res.skippedDifferentRefs).toEqual(["sample:M:3a"]);
      expect(res.replacedRefs).toEqual([]);
      expect(writeCalls()).toEqual([]);
      expect(titleOf("sample:M:3a")).toBe("First title");
      expect(formatImportResult(res)).toContain("inserted=0 replaced=0 skipped=0 skipped_different=1");

      // A new photo for the existing row: still no write, and no lookup of which rows use a path.
      writePhotos([{ file: "IMG_0001.jpg", bytes: newImg, ref: "sample:M:3a" }]);
      store.calls = [];
      const withPhoto = await importReferenceRecords({ recordsDir, photosDir, store });
      expect(withPhoto.counts).toMatchObject({ skippedDifferent: 1, photosUploaded: 0 });
      expect(writeCalls()).toEqual([]);
      expect(store.calls.some((c) => c.startsWith("refsByPath:"))).toBe(false);
    });

    it("refuses two records of one run that plan the same photo path", () => {
      // buildReferencePhotoPath gives each source_ref its own path, so files alone cannot make this.
      const problems = findSharedPhotoPaths([
        { ref: "sample:M:3a", plannedPhotoPath: "sample/M/3a.jpg", decision: null },
        { ref: "sample:M:3b", plannedPhotoPath: "sample/M/3a.jpg", decision: null },
      ]);
      expect(problems).toEqual([
        'storage: sample:M:3a and sample:M:3b plan the same photo path "sample/M/3a.jpg"; nothing was written',
      ]);
    });

    it("replaces a changed transcript in place and keeps id, created_at and note", async () => {
      writeJson(recordsDir, "p1.json", makePage("sample:M:3a", "First title"));
      await importReferenceRecords({ recordsDir, store });
      rowOf("sample:M:3a").note = "kept note";
      const before = { ...rowOf("sample:M:3a") };
      writeJson(recordsDir, "p1.json", makePage("sample:M:3a", "Changed title"));
      store.calls = [];

      const res = await importReferenceRecords({ recordsDir, store, replace: true });
      expect(res.ok).toBe(true);
      expect(res.counts).toEqual({
        recordsRead: 1,
        inserted: 0,
        replaced: 1,
        skipped: 0,
        skippedDifferent: 0,
        photosUploaded: 0,
      });
      expect(res.replacedRefs).toEqual(["sample:M:3a"]);
      expect(res.statusLowered).toEqual([]);
      expect(res.leftoverPhotos).toEqual([]);
      expect(writeCalls()).toEqual(["updateRow:sample:M:3a"]);
      expect(titleOf("sample:M:3a")).toBe("Changed title");
      const after = rowOf("sample:M:3a");
      expect(after).toMatchObject({
        id: before.id,
        created_at: before.created_at,
        note: "kept note",
        path: null,
        transcript_status: "machine_read",
      });
      expect(after.updated_at).not.toBe(before.updated_at);
      expect(formatImportResult(res)).toContain("replaced: sample:M:3a");
    });

    it("replaces a status change up without a list entry, and lists every change down", async () => {
      writeJson(recordsDir, "p1.json", makePage("sample:M:3a"));
      await importReferenceRecords({ recordsDir, store });

      writeJson(recordsDir, "status.json", { "sample:M:3a": "human_checked" });
      tieChecked(recordsDir, "p1.json", "sample:M:3a", oldImg);
      writePhotos([{ file: "IMG_0001.jpg", bytes: oldImg, ref: "sample:M:3a" }]);
      const up = await importReferenceRecords({ recordsDir, photosDir, store, replace: true });
      expect(up.problems).toEqual([]);
      expect(up.counts.replaced).toBe(1);
      const again = await importReferenceRecords({ recordsDir, photosDir, store, replace: true });
      expect(again.counts).toMatchObject({ replaced: 0, skipped: 1 });
      expect(up.statusLowered).toEqual([]);
      expect(rowOf("sample:M:3a").transcript_status).toBe("human_checked");

      // A saved digest is checked under each status, so the run needs the photo of the check.
      writeJson(recordsDir, "status.json", { "sample:M:3a": "double_read" });
      const noPhoto = await importReferenceRecords({ recordsDir, store, replace: true });
      expect(noPhoto.problems.join("\n")).toMatch(/sample:M:3a.*photo of the check is missing/);

      // The page was read again in a new folder: it has no digests there.
      rmSync(join(recordsDir, CHECKED_DIGESTS_FILE));
      const down = await importReferenceRecords({ recordsDir, store, replace: true });
      expect(down.counts.replaced).toBe(1);
      expect(down.statusLowered).toEqual([
        { ref: "sample:M:3a", from: "human_checked", to: "double_read" },
      ]);
      expect(rowOf("sample:M:3a").transcript_status).toBe("double_read");
      expect(formatImportResult(down)).toContain(
        "status_lowered: sample:M:3a (human_checked -> double_read)",
      );

      // A record left out of status.json is machine_read, which is also a change down.
      rmSync(join(recordsDir, "status.json"));
      const dropped = await importReferenceRecords({ recordsDir, store, replace: true });
      expect(dropped.statusLowered).toEqual([
        { ref: "sample:M:3a", from: "double_read", to: "machine_read" },
      ]);
    });

    it("accepts agreement_accepted status on import and orders it between machine_read and double_read", async () => {
      writeJson(recordsDir, "p1.json", {
        ...makePage("sample:M:3a"),
        single_read: ["topic.title"],
      });
      writeJson(recordsDir, "status.json", { "sample:M:3a": "agreement_accepted" });

      const first = await importReferenceRecords({ recordsDir, store });
      expect(first.ok).toBe(true);
      expect(first.counts.inserted).toBe(1);
      expect(rowOf("sample:M:3a").transcript_status).toBe("agreement_accepted");

      // Upgrading agreement_accepted -> double_read is not a lowering.
      writeJson(recordsDir, "p1.json", makePage("sample:M:3a"));
      writeJson(recordsDir, "status.json", { "sample:M:3a": "double_read" });
      const up = await importReferenceRecords({ recordsDir, store, replace: true });
      expect(up.ok).toBe(true);
      expect(up.statusLowered).toEqual([]);
      expect(rowOf("sample:M:3a").transcript_status).toBe("double_read");

      // Lowering double_read -> agreement_accepted and agreement_accepted -> machine_read are both reported.
      writeJson(recordsDir, "p1.json", {
        ...makePage("sample:M:3a"),
        single_read: ["topic.title"],
      });
      writeJson(recordsDir, "status.json", { "sample:M:3a": "agreement_accepted" });
      const toAccepted = await importReferenceRecords({ recordsDir, store, replace: true });
      expect(toAccepted.statusLowered).toEqual([
        { ref: "sample:M:3a", from: "double_read", to: "agreement_accepted" },
      ]);

      writeJson(recordsDir, "p1.json", makePage("sample:M:3a"));
      writeJson(recordsDir, "status.json", { "sample:M:3a": "machine_read" });
      const toMachine = await importReferenceRecords({ recordsDir, store, replace: true });
      expect(toMachine.statusLowered).toEqual([
        { ref: "sample:M:3a", from: "agreement_accepted", to: "machine_read" },
      ]);
    });

    it("puts a changed photo at a new path, switches the row to it in one update and writes over no object", async () => {
      writeJson(recordsDir, "p1.json", makePage("sample:M:3a"));
      writePhotos([{ file: "IMG_0001.jpg", bytes: oldImg, ref: "sample:M:3a" }]);
      await importReferenceRecords({ recordsDir, photosDir, store });
      const before = { ...rowOf("sample:M:3a") };
      writePhotos([{ file: "IMG_0001.jpg", bytes: newImg, ref: "sample:M:3a" }]);
      store.calls = [];

      const res = await importReferenceRecords({ recordsDir, photosDir, store, replace: true });
      expect(res.ok).toBe(true);
      expect(res.counts).toMatchObject({ replaced: 1, skipped: 0, photosUploaded: 1 });
      const [oldPath, newPath] = [oldImg, newImg].map((bytes) => contentPath("sample:M:3a", "jpg", bytes));
      expect(writeCalls()).toEqual([`uploadObject:${newPath}`, "updateRow:sample:M:3a"]);
      expect(store.objects.get(oldPath)?.bytes).toEqual(oldImg);
      expect(store.objects.get(newPath)?.bytes).toEqual(newImg);
      const after = rowOf("sample:M:3a");
      expect({ ...after, updated_at: undefined }).toEqual({ ...before, path: newPath, updated_at: undefined });
      expect(after.updated_at).not.toBe(before.updated_at);
      expect(res.newPhotoPaths).toEqual([{ ref: "sample:M:3a", path: newPath }]);
      expect(formatImportResult(res)).toContain(`new_photo_path: sample:M:3a -> "${newPath}"`);
      expect(res.leftoverPhotos).toEqual([oldPath]);
    });

    it("moves the row to a new photo path and names the old object as a leftover without deleting it", async () => {
      writeJson(recordsDir, "p1.json", makePage("sample:M:3a"));
      writePhotos([{ file: "IMG_0001.jpg", bytes: oldImg, ref: "sample:M:3a" }]);
      await importReferenceRecords({ recordsDir, photosDir, store });
      writePhotos([{ file: "IMG_0001.png", bytes: newImg, ref: "sample:M:3a" }]);
      store.calls = [];

      const res = await importReferenceRecords({ recordsDir, photosDir, store, replace: true });
      expect(res.ok).toBe(true);
      const oldPath = contentPath("sample:M:3a", "jpg", oldImg);
      const newPath = contentPath("sample:M:3a", "png", newImg);
      expect(rowOf("sample:M:3a").path).toBe(newPath);
      expect(store.objects.get(oldPath)?.bytes).toEqual(oldImg);
      expect(store.objects.get(newPath)?.bytes).toEqual(newImg);
      expect(res.leftoverPhotos).toEqual([oldPath]);
      expect(writeCalls()).toEqual([`uploadObject:${newPath}`, "updateRow:sample:M:3a"]);
      expect(formatImportResult(res)).toContain(`leftover_photo: "${oldPath}"`);
    });

    it("prints a stored path in one quoted form with quote, backslash, control and direction marks escaped", async () => {
      // Escape, Arabic letter mark, left-to-right and right-to-left marks, embeddings and
      // overrides, isolates, and the byte order mark.
      const marks = [0x1b, 0x61c, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e]
        .concat([0x2066, 0x2067, 0x2068, 0x2069, 0xfeff])
        .map((code) => String.fromCodePoint(code));
      const storedPath = `sample/M/3a"\\${marks.join("")}.jpg`;
      writeJson(recordsDir, "p1.json", makePage("sample:M:3a"));
      writePhotos([{ file: "IMG_0001.jpg", bytes: newImg, ref: "sample:M:3a" }]);
      store.rows.set("sample:M:3a", {
        source_ref: "sample:M:3a",
        kind: "page",
        path: storedPath,
        transcript: makePage("sample:M:3a"),
        transcript_status: "machine_read",
      });
      store.objects.set(storedPath, { bytes: oldImg, contentType: "image/jpeg" });

      const res = await importReferenceRecords({ recordsDir, photosDir, store, replace: true });
      const out = formatImportResult(res);
      expect(res.leftoverPhotos).toEqual([storedPath]);
      const escaped = [
        "\\u{1b}\\u{61c}\\u{200e}\\u{200f}\\u{202a}\\u{202b}\\u{202c}\\u{202d}\\u{202e}",
        "\\u{2066}\\u{2067}\\u{2068}\\u{2069}\\u{feff}",
      ].join("");
      expect(out).toContain(`leftover_photo: "sample/M/3a\\"\\\\${escaped}.jpg" is no longer used`);
      for (const mark of marks) expect(out).not.toContain(mark);
    });

    it("leaves the photo of another row that uses the same object, and does not name it as a leftover", async () => {
      writeJson(recordsDir, "z.json", makeContents("demo:Z:contents"));
      writePhotos([{ file: "chart.jpg", bytes: newImg, ref: "demo:Z:contents" }]);
      // demo:Y:contents is not in this run and points to the same object.
      for (const ref of ["demo:Z:contents", "demo:Y:contents"]) {
        store.rows.set(ref, {
          source_ref: ref,
          kind: "contents",
          path: "demo/Z/contents.jpg",
          transcript: makeContents(ref),
          transcript_status: "machine_read",
        });
      }
      store.objects.set("demo/Z/contents.jpg", { bytes: oldImg, contentType: "image/jpeg" });

      for (const dryRun of [true, false]) {
        const res = await importReferenceRecords({ recordsDir, photosDir, store, replace: true, dryRun });
        expect(res.problems).toEqual([]);
        expect(res.counts).toMatchObject({ replaced: 1, photosUploaded: 1 });
        expect(res.leftoverPhotos).toEqual([]);
      }
      expect(rowOf("demo:Y:contents").path).toBe("demo/Z/contents.jpg");
      expect(store.objects.get("demo/Z/contents.jpg")?.bytes).toEqual(oldImg);
      expect(rowOf("demo:Z:contents").path).toBe(contentPath("demo:Z:contents", "jpg", newImg));
    });

    it("names an old path as a leftover only when no row uses it after the run, and only once", async () => {
      writeJson(recordsDir, "p1.json", makePage("sample:M:3a"));
      writeJson(recordsDir, "p2.json", makePage("sample:M:3b"));
      writePhotos([{ file: "IMG_0001.jpg", bytes: oldImg, ref: "sample:M:3a" }]);
      await importReferenceRecords({ recordsDir, photosDir, store });
      const shared = contentPath("sample:M:3a", "jpg", oldImg);
      // sample:M:3b uses the same object as sample:M:3a.
      rowOf("sample:M:3b").path = shared;
      const dryAndReal = async () => {
        const dry = await importReferenceRecords({ recordsDir, photosDir, store, replace: true, dryRun: true });
        const real = await importReferenceRecords({ recordsDir, photosDir, store, replace: true });
        expect({ ...dry, dryRun: false }).toEqual(real);
        return real;
      };

      // The run holds only sample:M:3a and moves it to a new path; sample:M:3b still uses the old one.
      rmSync(join(recordsDir, "p2.json"));
      writePhotos([{ file: "IMG_0001.png", bytes: newImg, ref: "sample:M:3a" }]);
      const one = await dryAndReal();
      expect(one.counts.replaced).toBe(1);
      expect(one.leftoverPhotos).toEqual([]);
      expect(formatImportResult(one)).not.toContain("leftover_photo");
      expect(rowOf("sample:M:3b").path).toBe(shared);
      expect(store.objects.get(shared)?.bytes).toEqual(oldImg);

      // Both rows use the old path again, and this run moves both away: one leftover line.
      rowOf("sample:M:3a").path = shared;
      writeJson(recordsDir, "p2.json", makePage("sample:M:3b"));
      writePhotos([
        { file: "IMG_0001.png", bytes: newImg, ref: "sample:M:3a" },
        { file: "IMG_0002.png", bytes: oldImg, ref: "sample:M:3b" },
      ]);
      const both = await dryAndReal();
      expect(both.counts.replaced).toBe(2);
      expect(both.leftoverPhotos).toEqual([shared]);
      expect(formatImportResult(both).match(/leftover_photo:/g)).toHaveLength(1);
      expect(store.objects.has(shared)).toBe(true);
    });

    it("names no leftover when the old object was not there, or when only one of two rows left it before a stop", async () => {
      const refs = ["sample:M:3a", "sample:M:3b"];
      refs.forEach((ref, i) => writeJson(recordsDir, `p${i}.json`, makePage(ref)));
      writePhotos(refs.map((ref, i) => ({ file: `IMG_${i}.jpg`, bytes: newImg, ref })));
      const start = (objectIsThere: boolean) => {
        store = new MemoryReferenceStore();
        for (const ref of refs) {
          store.rows.set(ref, { source_ref: ref, kind: "page", path: "sample/M/3a.jpg", transcript: makePage(ref), transcript_status: "machine_read" });
        }
        if (objectIsThere) store.objects.set("sample/M/3a.jpg", { bytes: oldImg, contentType: "image/jpeg" });
      };
      const run = (dryRun = false) => importReferenceRecords({ recordsDir, photosDir, store, replace: true, dryRun });

      start(true);
      const realUpdate = store.updateRow.bind(store);
      store.updateRow = async (row, seen) => {
        if (row.source_ref === refs[1]) throw new Error("database is not reachable");
        return realUpdate(row, seen);
      };
      const stopped = await run();
      expect(stopped).toMatchObject({ ok: false, stopped: true, replacedRefs: [refs[0]], leftoverPhotos: [] });
      store.updateRow = realUpdate;
      const retry = await run();
      expect(retry).toMatchObject({ ok: true, replacedRefs: [refs[1]], leftoverPhotos: ["sample/M/3a.jpg"] });
      expect((await run()).leftoverPhotos).toEqual([]);

      // The row of sample:M:3a points to its own path, where no object is.
      start(false);
      store.rows.delete(refs[1]);
      rmSync(join(recordsDir, "p1.json"));
      for (const dryRun of [true, false]) {
        expect(await run(dryRun)).toMatchObject({ ok: true, replacedRefs: [refs[0]], leftoverPhotos: [] });
      }
    });

    it("keeps the stored path and touches no object on a status-only lower with no planned photo, and refuses a status-only raise", async () => {
      writeJson(recordsDir, "p1.json", makePage("sample:M:3a", "First title"));
      writeJson(recordsDir, "p2.json", makePage("sample:M:3b", "First title"));
      writeJson(recordsDir, "status.json", { "sample:M:3a": "double_read", "sample:M:3b": "double_read" });
      writePhotos([
        { file: "IMG_0001.jpg", bytes: oldImg, ref: "sample:M:3a" },
        { file: "IMG_0002.jpg", bytes: newImg, ref: "sample:M:3b" },
      ]);
      await importReferenceRecords({ recordsDir, photosDir, store });

      // Lowering sample:M:3b without a manifest entry keeps its stored path and touches no object.
      writeJson(recordsDir, "status.json", { "sample:M:3a": "double_read", "sample:M:3b": "machine_read" });
      writePhotos([{ file: "IMG_0001.jpg", bytes: oldImg, ref: "sample:M:3a" }]);
      store.calls = [];
      const partial = await importReferenceRecords({ recordsDir, photosDir, store, replace: true });
      expect(partial.ok).toBe(true);
      expect(partial.counts).toMatchObject({ replaced: 1, skipped: 1, photosUploaded: 0 });
      expect(rowOf("sample:M:3b")).toMatchObject({ path: contentPath("sample:M:3b", "jpg", newImg), transcript_status: "machine_read" });
      expect(partial.statusLowered).toEqual([
        { ref: "sample:M:3b", from: "double_read", to: "machine_read" },
      ]);
      expect(store.calls.some((c) => c.includes("sample/M/3b"))).toBe(false);
      expect(partial.leftoverPhotos).toEqual([]);

      // No --photos at all: lowering sample:M:3a is allowed and touches no storage object.
      writeJson(recordsDir, "status.json", { "sample:M:3a": "machine_read", "sample:M:3b": "machine_read" });
      store.calls = [];
      const none = await importReferenceRecords({ recordsDir, store, replace: true });
      expect(none.ok).toBe(true);
      expect(none.counts).toMatchObject({ replaced: 1, skipped: 1, photosUploaded: 0 });
      expect(rowOf("sample:M:3a")).toMatchObject({ path: contentPath("sample:M:3a", "jpg", oldImg), transcript_status: "machine_read" });
      expect(
        store.calls.filter((c) => c.startsWith("objectSha256:") || c.startsWith("uploadObject:")),
      ).toEqual([]);
      expect(none.leftoverPhotos).toEqual([]);

      // Raising status back to double_read without a planned photo is refused before any write.
      writeJson(recordsDir, "status.json", { "sample:M:3a": "double_read", "sample:M:3b": "double_read" });
      store.calls = [];
      const raised = await importReferenceRecords({ recordsDir, store, replace: true });
      expect(raised.ok).toBe(false);
      expect(raised.problems).toHaveLength(2);
      expect(raised.problems.join("\n")).toMatch(/sample:M:3a:.*--photos/);
      expect(raised.problems.join("\n")).toMatch(/sample:M:3b:.*--photos/);
      expect(writeCalls()).toEqual([]);
      expect(rowOf("sample:M:3a").transcript_status).toBe("machine_read");
      expect(rowOf("sample:M:3b").transcript_status).toBe("machine_read");
    });

    it("refuses before any write a changed text or raised status for a row that would keep its stored photo, and only then", async () => {
      const refs = ["sample:M:3a", "sample:M:3b", "sample:M:contents"];
      const setUp = async (withPhotos: boolean) => {
        rmSync(recordsDir, { recursive: true, force: true });
        store = new MemoryReferenceStore();
        writeJson(recordsDir, "p1.json", makePage(refs[0], "First title"));
        writeJson(recordsDir, "p2.json", makePage(refs[1], "First title"));
        writeJson(recordsDir, "c.json", makeContents(refs[2]));
        writePhotos(refs.map((ref, i) => ({ file: `IMG_${i}.jpg`, bytes: oldImg, ref })));
        await importReferenceRecords({ recordsDir, store, ...(withPhotos ? { photosDir } : {}) });
        writeJson(recordsDir, "p1.json", makePage(refs[0], "Changed title"));
        writeJson(recordsDir, "c.json", { ...makeContents(refs[2]), readers: ["x:y"] });
        writeJson(recordsDir, "status.json", { [refs[1]]: "double_read" });
        store.calls = [];
      };
      const before = () => JSON.stringify([[...store.rows], [...store.objects.keys()]]);

      for (const dryRun of [false, true]) {
        for (const photos of ["no --photos", "a photo list that names no photo of the changed pages"]) {
          const name = `${photos}, dry run ${dryRun}`;
          await setUp(true);
          if (photos !== "no --photos") writePhotos([{ file: "IMG_1.jpg", bytes: oldImg, ref: refs[1] }]);
          const start = before();
          const res = await importReferenceRecords({
            recordsDir,
            store,
            replace: true,
            dryRun,
            ...(photos === "no --photos" ? {} : { photosDir }),
          });
          expect(res.ok, name).toBe(false);
          expect(res.stopped, name).toBeUndefined();
          const expectedRefs = photos === "no --photos" ? [refs[0], refs[1], refs[2]] : [refs[0], refs[2]];
          expect(res.problems, name).toHaveLength(expectedRefs.length);
          for (const ref of expectedRefs) {
            expect(res.problems.join("\n"), name).toMatch(new RegExp(`${ref}: .*--photos`));
          }
          expect(writeCalls(), name).toEqual([]);
          expect(before(), name).toBe(start);
        }
      }

      // With the photos of the pages, or when the rows have no stored photo, the text is replaced.
      for (const stored of [true, false]) {
        await setUp(stored);
        const res = await importReferenceRecords({
          recordsDir,
          store,
          replace: true,
          ...(stored ? { photosDir } : {}),
        });
        expect(res.problems, `stored photo ${stored}`).toEqual([]);
        expect(res.counts.replaced, `stored photo ${stored}`).toBe(3);
        expect(titleOf(refs[0])).toBe("Changed title");
      }
    });

    it("enforces status-change rules across every from/to status, stored photo, planned photo, and dry-run cell", async () => {
      const ref = "sample:M:3a";
      const fromStatuses = [...TRANSCRIPT_STATUSES, "legacy_unknown"] as const;
      const rankOf = (s: string) => (TRANSCRIPT_STATUSES as readonly string[]).indexOf(s);

      for (const from of fromStatuses) {
        for (const to of TRANSCRIPT_STATUSES) {
          for (const storedPhoto of [false, true]) {
            for (const plannedPhoto of [false, true]) {
              for (const dryRun of [false, true]) {
                const label = `${from} -> ${to}, storedPhoto=${storedPhoto}, plannedPhoto=${plannedPhoto}, dryRun=${dryRun}`;
                rmSync(recordsDir, { recursive: true, force: true });
                rmSync(photosDir, { recursive: true, force: true });
                mkdirSync(recordsDir, { recursive: true });
                mkdirSync(photosDir, { recursive: true });
                const caseStore = new MemoryReferenceStore();

                const fileRecord =
                  to === "agreement_accepted"
                    ? { ...makePage(ref), single_read: ["topic.title"] }
                    : makePage(ref);
                writeJson(recordsDir, "p1.json", fileRecord);
                writeJson(recordsDir, "status.json", { [ref]: to });
                if (to === "human_checked" && plannedPhoto) {
                  tieChecked(recordsDir, "p1.json", ref, oldImg);
                }
                if (plannedPhoto) {
                  writePhotos([{ file: "IMG_0001.jpg", bytes: oldImg, ref }]);
                }
                caseStore.rows.set(ref, {
                  source_ref: ref,
                  kind: "page",
                  path: storedPhoto ? "sample/M/3a.jpg" : null,
                  transcript: fileRecord,
                  transcript_status: from,
                });
                if (storedPhoto) {
                  caseStore.objects.set("sample/M/3a.jpg", { bytes: oldImg, contentType: "image/jpeg" });
                }

                const res = await importReferenceRecords({
                  recordsDir,
                  ...(plannedPhoto ? { photosDir } : {}),
                  store: caseStore,
                  replace: true,
                  dryRun,
                });

                const isRaise = rankOf(from) < rankOf(to);
                const needsPhotoForChecked = to === "human_checked" && !plannedPhoto;
                const refusedForRaise = storedPhoto && !plannedPhoto && isRaise;

                if (needsPhotoForChecked || refusedForRaise) {
                  expect(res.ok, label).toBe(false);
                  expect(res.stopped, label).toBeUndefined();
                  expect(res.problems, label).toHaveLength(1);
                  expect(res.problems[0], label).toMatch(new RegExp(`${ref}:.*--photos`));
                  expect(writeCalls(caseStore), label).toEqual([]);
                  expect(rowOf(ref, caseStore).transcript_status, label).toBe(from);
                  continue;
                }

                expect(res.problems, label).toEqual([]);
                expect(res.ok, label).toBe(true);
                const expectedSame = from === to && (!plannedPhoto || storedPhoto);
                expect(res.counts.skipped, label).toBe(expectedSame ? 1 : 0);
                expect(res.counts.replaced, label).toBe(expectedSame ? 0 : 1);
                if (dryRun) {
                  expect(writeCalls(caseStore), label).toEqual([]);
                  expect(rowOf(ref, caseStore).transcript_status, label).toBe(from);
                } else {
                  expect(rowOf(ref, caseStore).transcript_status, label).toBe(to);
                  expect(rowOf(ref, caseStore).path, label).toBe(
                    storedPhoto ? "sample/M/3a.jpg" : plannedPhoto ? contentPath(ref, "jpg", oldImg) : null,
                  );
                }
                const expectedLowered = rankOf(from) >= 0 && rankOf(from) > rankOf(to);
                expect(res.statusLowered, label).toEqual(
                  expectedLowered ? [{ ref, from: from as TranscriptStatus, to }] : [],
                );
              }
            }
          }
        }
      }
    });

    it("skips a row that is the same in transcript, status, path and photo bytes with zero writes", async () => {
      writeJson(recordsDir, "p1.json", makePage("sample:M:3a"));
      writeJson(recordsDir, "p2.json", makePage("sample:M:3b"));
      writeJson(recordsDir, "status.json", { "sample:M:3a": "double_read" });
      writePhotos([{ file: "IMG_0001.jpg", bytes: oldImg, ref: "sample:M:3a" }]);
      await importReferenceRecords({ recordsDir, photosDir, store });
      store.calls = [];

      const res = await importReferenceRecords({ recordsDir, photosDir, store, replace: true });
      expect(res.counts).toEqual({
        recordsRead: 2,
        inserted: 0,
        replaced: 0,
        skipped: 2,
        skippedDifferent: 0,
        photosUploaded: 0,
      });
      expect(writeCalls()).toEqual([]);
    });

    it("inserts new rows, replaces changed rows and skips same rows in one run", async () => {
      writeJson(recordsDir, "p1.json", makePage("sample:M:3a"));
      writeJson(recordsDir, "p2.json", makePage("sample:M:3b", "First title"));
      await importReferenceRecords({ recordsDir, store });
      writeJson(recordsDir, "p2.json", makePage("sample:M:3b", "Changed title"));
      writeJson(recordsDir, "p3.json", makePage("sample:M:4a"));

      const res = await importReferenceRecords({ recordsDir, store, replace: true });
      expect(res.ok).toBe(true);
      expect(res.counts).toEqual({
        recordsRead: 3,
        inserted: 1,
        replaced: 1,
        skipped: 1,
        skippedDifferent: 0,
        photosUploaded: 0,
      });
      expect(res.replacedRefs).toEqual(["sample:M:3b"]);
      expect(titleOf("sample:M:3b")).toBe("Changed title");
      expect(store.rows.has("sample:M:4a")).toBe(true);
      expect(formatImportResult(res).split("\n")[0]).toBe(
        "Import summary: records_read=3 inserted=1 replaced=1 skipped=1 skipped_different=0 photos_uploaded=0",
      );
    });

    it("dry run makes zero write calls and reports the same counts and lists as the real run", async () => {
      writeJson(recordsDir, "p1.json", makePage("sample:M:3a"));
      writeJson(recordsDir, "p2.json", makePage("sample:M:3b", "First title"));
      writeJson(recordsDir, "status.json", { "sample:M:3a": "human_checked" });
      tieChecked(recordsDir, "p1.json", "sample:M:3a", oldImg);
      writePhotos([{ file: "IMG_0001.jpg", bytes: oldImg, ref: "sample:M:3a" }]);
      const firstRun = await importReferenceRecords({ recordsDir, photosDir, store });
      expect(firstRun.problems).toEqual([]);

      // The page was read again in a new folder: it has no digests there.
      writeJson(recordsDir, "status.json", {});
      rmSync(join(recordsDir, CHECKED_DIGESTS_FILE));
      writeJson(recordsDir, "p2.json", makePage("sample:M:3b", "Changed title"));
      writeJson(recordsDir, "p3.json", makePage("sample:M:4a"));
      writePhotos([{ file: "IMG_0001.png", bytes: newImg, ref: "sample:M:3a" }]);
      const snapshot = () => structuredClone({ rows: [...store.rows], objects: [...store.objects] });
      const before = snapshot();
      store.calls = [];

      const dry = await importReferenceRecords({
        recordsDir,
        photosDir,
        store,
        dryRun: true,
        replace: true,
      });
      expect(dry.ok).toBe(true);
      expect(writeCalls()).toEqual([]);
      expect(snapshot()).toEqual(before);
      expect(formatImportResult(dry)).toContain("Dry run summary");

      const real = await importReferenceRecords({ recordsDir, photosDir, store, replace: true });
      expect(real.counts).toEqual({
        recordsRead: 3,
        inserted: 1,
        replaced: 2,
        skipped: 0,
        skippedDifferent: 0,
        photosUploaded: 1,
      });
      expect(real.statusLowered).toEqual([
        { ref: "sample:M:3a", from: "human_checked", to: "machine_read" },
      ]);
      expect(real.newPhotoPaths).toEqual([{ ref: "sample:M:3a", path: contentPath("sample:M:3a", "png", newImg) }]);
      expect(formatImportResult(dry)).toContain(`new_photo_path: sample:M:3a -> "${contentPath("sample:M:3a", "png", newImg)}"`);
      expect(real.leftoverPhotos).toEqual([contentPath("sample:M:3a", "jpg", oldImg)]);
      expect({ ...dry, dryRun: false }).toEqual(real);
    });

    it("still refuses before any write when an object with other bytes is at the path of a ref with no row", async () => {
      writeJson(recordsDir, "p1.json", makePage("sample:M:3a"));
      writePhotos([{ file: "IMG_0001.jpg", bytes: newImg, ref: "sample:M:3a" }]);
      const planned = contentPath("sample:M:3a", "jpg", newImg);
      store.objects.set(planned, { bytes: oldImg, contentType: "image/jpeg" });

      const res = await importReferenceRecords({ recordsDir, photosDir, store, replace: true });
      expect(res.ok).toBe(false);
      expect(res.stopped).toBeUndefined();
      expect(writeCalls()).toEqual([]);
      expect(res.problems.some((p) => p.includes(planned) && p.includes("by hand"))).toBe(
        true,
      );
    });

    it("refuses an invalid record before any write", async () => {
      writeJson(recordsDir, "p1.json", makePage("sample:M:3a"));
      await importReferenceRecords({ recordsDir, store });
      writeJson(recordsDir, "p2.json", { ...makePage("sample:M:3b"), extra_key: "nope" });
      store.calls = [];

      const res = await importReferenceRecords({ recordsDir, store, replace: true });
      expect(res.ok).toBe(false);
      expect(store.calls).toEqual([]);
      expect(res.problems.some((p) => p.includes("p2.json"))).toBe(true);
    });

    it("stops when a row update fails after its photo was uploaded, and a second run ends like a clean run", async () => {
      const clean = new MemoryReferenceStore();
      writeJson(recordsDir, "p1.json", makePage("sample:M:3a", "First title"));
      writeJson(recordsDir, "p2.json", makePage("sample:M:3b", "First title"));
      writePhotos([{ file: "IMG_0002.jpg", bytes: oldImg, ref: "sample:M:3b" }]);
      await importReferenceRecords({ recordsDir, photosDir, store });
      await importReferenceRecords({ recordsDir, photosDir, store: clean });

      writeJson(recordsDir, "p1.json", makePage("sample:M:3a", "Changed title"));
      writeJson(recordsDir, "p2.json", makePage("sample:M:3b", "Changed title"));
      writePhotos([{ file: "IMG_0002.jpg", bytes: newImg, ref: "sample:M:3b" }]);

      const realUpdate = store.updateRow.bind(store);
      let failNext = true;
      store.updateRow = async (row, seen) => {
        if (row.source_ref === "sample:M:3b" && failNext) {
          failNext = false;
          throw new Error("database is not reachable");
        }
        return realUpdate(row, seen);
      };

      const first = await importReferenceRecords({ recordsDir, photosDir, store, replace: true });
      expect(first.ok).toBe(false);
      expect(first.stopped).toBe(true);
      expect(first.counts).toMatchObject({ replaced: 1, photosUploaded: 1 });
      expect(first.replacedRefs).toEqual(["sample:M:3a"]);
      expect(first.unreferencedPhotos).toEqual([contentPath("sample:M:3b", "jpg", newImg)]);
      expect(first.problems.some((p) => p.includes("replaced 1"))).toBe(true);
      expect(formatImportResult(first)).toContain("Import stopped after a write error");
      // The row still has its old text with its old photo.
      expect(store.objects.get(rowOf("sample:M:3b").path ?? "")?.bytes).toEqual(oldImg);
      expect(titleOf("sample:M:3b")).toBe("First title");

      const second = await importReferenceRecords({ recordsDir, photosDir, store, replace: true });
      expect(second.ok).toBe(true);
      expect(second.counts).toMatchObject({ replaced: 1, skipped: 1, photosUploaded: 0 });
      expect(second.replacedRefs).toEqual(["sample:M:3b"]);

      const cleanRun = await importReferenceRecords({
        recordsDir,
        photosDir,
        store: clean,
        replace: true,
      });
      expect(cleanRun.ok).toBe(true);
      const endState = (target: MemoryReferenceStore) => ({
        rows: [...target.rows].map(([ref, row]) => [ref, { ...row, updated_at: undefined }]),
        objects: [...target.objects],
      });
      expect(endState(store)).toEqual(endState(clean));
    });

    it("stops with a clear problem when the row to update is no longer there", async () => {
      writeJson(recordsDir, "p1.json", makePage("sample:M:3a", "First title"));
      await importReferenceRecords({ recordsDir, store });
      writeJson(recordsDir, "p1.json", makePage("sample:M:3a", "Changed title"));
      // Another person removes the row after this run read it.
      store.updateRow = async (row) => {
        store.rows.delete(row.source_ref);
        return false;
      };

      const res = await importReferenceRecords({ recordsDir, store, replace: true });
      expect(res.ok).toBe(false);
      expect(res.stopped).toBe(true);
      expect(res.counts.replaced).toBe(0);
      expect(res.replacedRefs).toEqual([]);
      expect(
        res.problems.some((p) => p.includes("sample:M:3a") && p.includes("changed or was removed")),
      ).toBe(true);
    });

    it("needs no photo to take a page back to machine_read when only single_read goes, and needs it for another text or a raise", async () => {
      const ref = "sample:M:3a";
      const single = { single_read: ["topic.title"] };
      const otherTitle = makePage(ref, "Other title");
      const otherAnswer = makePage(ref);
      otherAnswer.sections[0].items[0].responses[0].answer = "8";
      const rows: Array<{
        name: string;
        stored: PageRecord;
        from: TranscriptStatus;
        file: PageRecord;
        to: TranscriptStatus;
        problem?: RegExp;
      }> = [
        { name: "downgrade", stored: { ...makePage(ref), ...single }, from: "agreement_accepted", file: makePage(ref), to: "machine_read" },
        { name: "same status, other single_read", stored: { ...makePage(ref), single_read: ["score_bands"] }, from: "agreement_accepted", file: { ...makePage(ref), ...single }, to: "agreement_accepted" },
        { name: "downgrade, other title", stored: { ...makePage(ref), ...single }, from: "agreement_accepted", file: otherTitle, to: "machine_read", problem: /change the text.*--photos/ },
        { name: "downgrade, other answer", stored: { ...makePage(ref), ...single }, from: "agreement_accepted", file: otherAnswer, to: "machine_read", problem: /change the text.*--photos/ },
        { name: "raise, single_read added", stored: makePage(ref), from: "machine_read", file: { ...makePage(ref), ...single }, to: "agreement_accepted", problem: /raise the status.*--photos/ },
        { name: "raise, single_read removed", stored: { ...makePage(ref), ...single }, from: "agreement_accepted", file: makePage(ref), to: "double_read", problem: /raise the status.*--photos/ },
      ];
      for (const row of rows) {
        for (const dryRun of [false, true]) {
          const label = `${row.name}, dry run ${dryRun}`;
          const caseStore = new MemoryReferenceStore();
          writeJson(recordsDir, "p1.json", row.file);
          writeJson(recordsDir, "status.json", { [ref]: row.to });
          caseStore.rows.set(ref, {
            source_ref: ref,
            kind: "page",
            path: "sample/M/3a.jpg",
            transcript: row.stored,
            transcript_status: row.from,
          });
          const res = await importReferenceRecords({ recordsDir, store: caseStore, replace: true, dryRun });
          const written = row.problem === undefined && !dryRun;
          expect(res.ok, label).toBe(row.problem === undefined);
          if (row.problem) expect(res.problems.join("\n"), label).toMatch(row.problem);
          else expect(res.counts.replaced, label).toBe(1);
          expect(writeCalls(caseStore), label).toEqual(written ? [`updateRow:${ref}`] : []);
          expect(rowOf(ref, caseStore).transcript, label).toEqual(written ? row.file : row.stored);
          expect(rowOf(ref, caseStore).path, label).toBe("sample/M/3a.jpg");
        }
      }
    });

    it("matches the explicit state grid for G1, G2, and G4 across status x digests x report x planned photo", async () => {
      const ref = "sample:M:3a";
      type GridRow = {
        status: TranscriptStatus;
        digests: "present" | "missing";
        report: "none" | "machine" | "kept_checked";
        photo: "same" | "other" | "none";
        expected: "ok" | RegExp;
      };

      // Existing row is machine_read with stored photo (oldImg) and same text, so:
      // - A saved digest (digests=present) is checked under every status: photo=other and photo=none stop.
      // - G1 triggers when digests=missing and report=kept_checked (any status).
      // - G2 triggers on status raises (agreement_accepted, double_read) with photo=none.
      // - G4 triggers on machine statuses with report having final_photo_sha256 (photo_sha256=null) and photo=other.
      const grid: GridRow[] = [
        // machine_read (same status as stored row)
        { status: "machine_read", digests: "present", report: "machine", photo: "same", expected: "ok" },
        { status: "machine_read", digests: "present", report: "machine", photo: "other", expected: /another photo/ },
        { status: "machine_read", digests: "present", report: "machine", photo: "none", expected: /photo of the check is missing/ },
        { status: "machine_read", digests: "present", report: "kept_checked", photo: "same", expected: "ok" },
        { status: "machine_read", digests: "present", report: "kept_checked", photo: "other", expected: /photo changed after the check/ },
        { status: "machine_read", digests: "present", report: "kept_checked", photo: "none", expected: /photo of the check is missing/ },
        { status: "machine_read", digests: "present", report: "none", photo: "same", expected: "ok" },
        { status: "machine_read", digests: "present", report: "none", photo: "other", expected: /photo changed after the check/ },
        { status: "machine_read", digests: "present", report: "none", photo: "none", expected: /photo of the check is missing/ },
        { status: "machine_read", digests: "missing", report: "machine", photo: "same", expected: "ok" },
        { status: "machine_read", digests: "missing", report: "machine", photo: "other", expected: /another photo/ },
        { status: "machine_read", digests: "missing", report: "machine", photo: "none", expected: "ok" },
        { status: "machine_read", digests: "missing", report: "kept_checked", photo: "same", expected: /checked before the photo check was saved/ },
        { status: "machine_read", digests: "missing", report: "kept_checked", photo: "other", expected: /checked before the photo check was saved/ },
        { status: "machine_read", digests: "missing", report: "kept_checked", photo: "none", expected: /checked before the photo check was saved/ },
        { status: "machine_read", digests: "missing", report: "none", photo: "same", expected: "ok" },
        { status: "machine_read", digests: "missing", report: "none", photo: "other", expected: "ok" },
        { status: "machine_read", digests: "missing", report: "none", photo: "none", expected: "ok" },

        // agreement_accepted (raises stored machine_read)
        { status: "agreement_accepted", digests: "present", report: "machine", photo: "same", expected: "ok" },
        { status: "agreement_accepted", digests: "present", report: "machine", photo: "other", expected: /photo changed after the check/ },
        { status: "agreement_accepted", digests: "present", report: "machine", photo: "none", expected: /photo of the check is missing/ },
        { status: "agreement_accepted", digests: "present", report: "kept_checked", photo: "same", expected: "ok" },
        { status: "agreement_accepted", digests: "present", report: "kept_checked", photo: "other", expected: /photo changed after the check/ },
        { status: "agreement_accepted", digests: "present", report: "kept_checked", photo: "none", expected: /photo of the check is missing/ },
        { status: "agreement_accepted", digests: "present", report: "none", photo: "same", expected: "ok" },
        { status: "agreement_accepted", digests: "present", report: "none", photo: "other", expected: /photo changed after the check/ },
        { status: "agreement_accepted", digests: "present", report: "none", photo: "none", expected: /photo of the check is missing/ },
        { status: "agreement_accepted", digests: "missing", report: "machine", photo: "same", expected: "ok" },
        { status: "agreement_accepted", digests: "missing", report: "machine", photo: "other", expected: /another photo/ },
        { status: "agreement_accepted", digests: "missing", report: "machine", photo: "none", expected: /raise the status.*--photos/ },
        { status: "agreement_accepted", digests: "missing", report: "kept_checked", photo: "same", expected: /checked before the photo check was saved/ },
        { status: "agreement_accepted", digests: "missing", report: "kept_checked", photo: "other", expected: /checked before the photo check was saved/ },
        { status: "agreement_accepted", digests: "missing", report: "kept_checked", photo: "none", expected: /checked before the photo check was saved/ },
        { status: "agreement_accepted", digests: "missing", report: "none", photo: "same", expected: "ok" },
        { status: "agreement_accepted", digests: "missing", report: "none", photo: "other", expected: "ok" },
        { status: "agreement_accepted", digests: "missing", report: "none", photo: "none", expected: /raise the status.*--photos/ },

        // double_read (raises stored machine_read)
        { status: "double_read", digests: "present", report: "machine", photo: "same", expected: "ok" },
        { status: "double_read", digests: "present", report: "machine", photo: "other", expected: /photo changed after the check/ },
        { status: "double_read", digests: "present", report: "machine", photo: "none", expected: /photo of the check is missing/ },
        { status: "double_read", digests: "present", report: "kept_checked", photo: "same", expected: "ok" },
        { status: "double_read", digests: "present", report: "kept_checked", photo: "other", expected: /photo changed after the check/ },
        { status: "double_read", digests: "present", report: "kept_checked", photo: "none", expected: /photo of the check is missing/ },
        { status: "double_read", digests: "present", report: "none", photo: "same", expected: "ok" },
        { status: "double_read", digests: "present", report: "none", photo: "other", expected: /photo changed after the check/ },
        { status: "double_read", digests: "present", report: "none", photo: "none", expected: /photo of the check is missing/ },
        { status: "double_read", digests: "missing", report: "machine", photo: "same", expected: "ok" },
        { status: "double_read", digests: "missing", report: "machine", photo: "other", expected: /another photo/ },
        { status: "double_read", digests: "missing", report: "machine", photo: "none", expected: /raise the status.*--photos/ },
        { status: "double_read", digests: "missing", report: "kept_checked", photo: "same", expected: /checked before the photo check was saved/ },
        { status: "double_read", digests: "missing", report: "kept_checked", photo: "other", expected: /checked before the photo check was saved/ },
        { status: "double_read", digests: "missing", report: "kept_checked", photo: "none", expected: /checked before the photo check was saved/ },
        { status: "double_read", digests: "missing", report: "none", photo: "same", expected: "ok" },
        { status: "double_read", digests: "missing", report: "none", photo: "other", expected: "ok" },
        { status: "double_read", digests: "missing", report: "none", photo: "none", expected: /raise the status.*--photos/ },

        // human_checked
        { status: "human_checked", digests: "present", report: "machine", photo: "same", expected: "ok" },
        { status: "human_checked", digests: "present", report: "machine", photo: "other", expected: /photo changed after the check/ },
        { status: "human_checked", digests: "present", report: "machine", photo: "none", expected: /photo of the check is missing/ },
        { status: "human_checked", digests: "present", report: "kept_checked", photo: "same", expected: "ok" },
        { status: "human_checked", digests: "present", report: "kept_checked", photo: "other", expected: /photo changed after the check/ },
        { status: "human_checked", digests: "present", report: "kept_checked", photo: "none", expected: /photo of the check is missing/ },
        { status: "human_checked", digests: "present", report: "none", photo: "same", expected: "ok" },
        { status: "human_checked", digests: "present", report: "none", photo: "other", expected: /photo changed after the check/ },
        { status: "human_checked", digests: "present", report: "none", photo: "none", expected: /photo of the check is missing/ },
        { status: "human_checked", digests: "missing", report: "machine", photo: "same", expected: /checked before the photo check was saved/ },
        { status: "human_checked", digests: "missing", report: "machine", photo: "other", expected: /checked before the photo check was saved/ },
        { status: "human_checked", digests: "missing", report: "machine", photo: "none", expected: /checked before the photo check was saved/ },
        { status: "human_checked", digests: "missing", report: "kept_checked", photo: "same", expected: /checked before the photo check was saved/ },
        { status: "human_checked", digests: "missing", report: "kept_checked", photo: "other", expected: /checked before the photo check was saved/ },
        { status: "human_checked", digests: "missing", report: "kept_checked", photo: "none", expected: /checked before the photo check was saved/ },
        { status: "human_checked", digests: "missing", report: "none", photo: "same", expected: /checked before the photo check was saved/ },
        { status: "human_checked", digests: "missing", report: "none", photo: "other", expected: /checked before the photo check was saved/ },
        { status: "human_checked", digests: "missing", report: "none", photo: "none", expected: /checked before the photo check was saved/ },
      ];

      // Confirm every cell in status x digests x report x photo is present once.
      expect(grid).toHaveLength(4 * 2 * 3 * 3);

      for (const cell of grid) {
        const label = `${cell.status} | digests=${cell.digests} | report=${cell.report} | photo=${cell.photo}`;
        rmSync(recordsDir, { recursive: true, force: true });
        rmSync(photosDir, { recursive: true, force: true });
        mkdirSync(recordsDir, { recursive: true });
        mkdirSync(photosDir, { recursive: true });
        const caseStore = new MemoryReferenceStore();

        const fileRecord =
          cell.status === "agreement_accepted"
            ? { ...makePage(ref), single_read: ["topic.title"] }
            : makePage(ref);
        writeJson(recordsDir, "p1.json", fileRecord);
        writeJson(recordsDir, "status.json", { [ref]: cell.status });
        const recSha = sha256Hex(readFileSync(join(recordsDir, "p1.json")));

        if (cell.digests === "present") {
          tieChecked(recordsDir, "p1.json", ref, oldImg);
        }
        if (cell.report !== "none") {
          writeJson(recordsDir, "report.json", {
            pages: [
              {
                source_ref: ref,
                final_record_sha256: recSha,
                photo_sha256: null,
                final_photo_sha256: sha256Hex(oldImg),
              },
            ],
            kept_human_checked: cell.report === "kept_checked" ? [{ source_ref: ref }] : [],
          });
        }
        if (cell.photo !== "none") {
          writePhotos([{ file: "IMG_0001.jpg", bytes: cell.photo === "same" ? oldImg : newImg, ref }]);
        }

        caseStore.rows.set(ref, {
          source_ref: ref,
          kind: "page",
          path: "sample/M/3a.jpg",
          transcript: fileRecord,
          transcript_status: "machine_read",
        });
        caseStore.objects.set("sample/M/3a.jpg", { bytes: oldImg, contentType: "image/jpeg" });

        const res = await importReferenceRecords({
          recordsDir,
          ...(cell.photo !== "none" ? { photosDir } : {}),
          store: caseStore,
          replace: true,
        });

        if (cell.expected === "ok") {
          expect(res.problems, label).toEqual([]);
          expect(res.ok, label).toBe(true);
        } else {
          expect(res.ok, label).toBe(false);
          expect(res.problems.join("\n"), label).toMatch(cell.expected);
          expect(writeCalls(caseStore), label).toEqual([]);
        }
      }
    });
  });
});
