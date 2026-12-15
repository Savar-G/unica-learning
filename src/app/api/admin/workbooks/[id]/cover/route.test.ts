import { PDFDocument } from "pdf-lib";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkbookCoverRow } from "@/lib/admin-workbook-cover";
import type { CoverModel } from "@/lib/workbook-v2/render/cover";

vi.mock("server-only", () => ({}));

// UNI-252: the cover route over the real cover model, saved-input reader and print merge, with stand-ins for the admin
// gate, the book row, the bucket and the Typst renderer. Admins only (404); a v1 book or one with no PDF or input is 409.
const h = vi.hoisted(() => ({
  admin: true as boolean,
  row: null as WorkbookCoverRow | null,
  files: new Map<string, Uint8Array>(),
  models: [] as CoverModel[],
  problems: [] as string[],
  fail: false as boolean,
}));
vi.mock("@/lib/admin-store", () => ({
  adminSession: async () => (h.admin ? { userId: "00000000-0000-4000-8000-0000000000ad", email: "admin@example.com" } : null),
}));
vi.mock("@/lib/admin-workbook-cover", () => ({
  workbookCoverRow: async (_admin: unknown, id: string) => (h.row && h.row.id === id ? h.row : null),
  workbookFile: async (_admin: unknown, path: string) => h.files.get(path) ?? null,
}));
// Any computer runs these tests, also one with no pinned Typst: the renderer below never reads the assets.
vi.mock("@/lib/workbook-v2/render/typst", async (original) => ({
  ...(await original<typeof import("@/lib/workbook-v2/render/typst")>()),
  projectAssets: () => ({ program: "typst", target: "test", fontsDir: "fonts", template: "page.typ" }),
}));
vi.mock("@/lib/workbook-v2/render/cover", async (original) => ({
  ...(await original<typeof import("@/lib/workbook-v2/render/cover")>()),
  openCoverRenderer: async () => {
    if (h.fail) throw new Error("no Typst here");
    return {
      render: async (model: CoverModel) => {
        h.models.push(model);
        const doc = await PDFDocument.create({ updateMetadata: false });
        for (let i = 0; i < 4; i++) doc.addPage([100 + i, 792]);
        return { pdf: await doc.save(), fits: [], problems: h.problems };
      },
      images: async () => [],
    };
  },
}));

import { sha256 } from "@/lib/workbook-v2/hash";
import { allocationOf } from "@/lib/workbook-v2-publish/input";
import { PARENT, fullRequest } from "@/lib/workbook-v2-publish/publish.fixtures";
import { nativeApprovedInput, nativeSavedInput, withFirstFront } from "@/lib/workbook-v2/testing/native-saved-input";
import { GET } from "./route";

const BOOK = "77777777-7777-4777-8777-777777777777";
let input: Uint8Array = new Uint8Array();
let interior: Uint8Array = new Uint8Array();
let row: WorkbookCoverRow;

beforeAll(async () => {
  const request = fullRequest();
  const qrTokens = Array.from({ length: 2 * request.sheets.length }, (_, i) => `cover${String(i).padStart(19, "0")}`);
  const made = allocationOf(request, { workbookId: BOOK, qrTokens, allocatedAt: "2026-12-01T00:00:00Z", parentId: PARENT });
  if (!made.ok) throw new Error(made.problems.join("\n"));
  input = made.input;
  const doc = await PDFDocument.create({ updateMetadata: false });
  for (let i = 0; i < 8; i++) doc.addPage([200 + i, 792]);
  interior = await doc.save();
  const { allocation, inputHash, inputPath } = made.candidate;
  row = {
    id: BOOK, generator: "v2", number: 1, childName: "Ava", levels: [3], levelName: null, pdfPath: `${PARENT}/${BOOK}/book.pdf`, pdfSha256: sha256(interior),
    inputPath, inputHash, snapshotId: allocation.snapshotId, snapshotHash: allocation.snapshotHash, pagesPerDay: allocation.pagesPerDay,
  };
});

beforeEach(() => {
  h.admin = true; h.models = []; h.problems = []; h.fail = false;
  h.row = { ...row };
  h.files = new Map([[row.inputPath!, input], [row.pdfPath!, interior]]);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const get = (o: { id?: string; print?: boolean } = {}) => GET(new Request(`https://unicalearning.com/api/admin/workbooks/${o.id ?? BOOK}/cover${o.print ? "?print=1" : ""}`),
  { params: Promise.resolve({ id: o.id ?? BOOK }) } as never);
const widths = async (res: Response) => (await PDFDocument.load(new Uint8Array(await res.arrayBuffer()))).getPages().map((p) => p.getWidth());

it("gives an admin the 4 cover pages of a v2 book, made from its saved input", async () => {
  const res = await get();
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("application/pdf");
  expect(res.headers.get("content-disposition")).toBe('inline; filename="unica-ava-workbook-1-cover.pdf"');
  expect(await widths(res)).toEqual([100, 101, 102, 103]);
  expect(h.models).toHaveLength(1);
  expect(h.models[0].front).toMatchObject({ headline: { lead: "Level ", mark: "3" }, book: "Book 1", label: "Made from Ava's placement test" });
  expect(h.models[0].plan.rows).toHaveLength(9);
});

it("gives the whole book with its cover in reading order with ?print=1", async () => {
  const res = await get({ print: true });
  expect(res.status).toBe(200);
  expect(res.headers.get("content-disposition")).toBe('attachment; filename="unica-ava-workbook-1-print.pdf"');
  expect(await widths(res)).toEqual([100, 101, 200, 201, 202, 203, 204, 205, 206, 207, 102, 103]);
});

it("refuses to print with the cover when the stored PDF is not the approved file", async () => {
  h.row = { ...row, pdfSha256: "0".repeat(64) };
  const res = await get({ print: true });
  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({ ok: false, reason: expect.stringMatching(/not the approved file/) });
});

it("is a 404 for anyone who is not an admin, for a bad id and for an unknown book", async () => {
  h.admin = false;
  expect((await get()).status).toBe(404);
  h.admin = true;
  expect((await get({ id: "not-a-book" })).status).toBe(404);
  expect((await get({ id: "88888888-8888-4888-8888-888888888888" })).status).toBe(404);
  expect(h.models).toEqual([]);
});

it("answers 409 with a plain reason for a v1 book, a book with no PDF and a book with no saved input", async () => {
  const cases: [Partial<WorkbookCoverRow>, RegExp][] = [
    [{ generator: "v1" }, /v1 workbook/],
    [{ pdfPath: null }, /no PDF yet/],
    [{ inputPath: null }, /no saved input/],
  ];
  for (const [change, reason] of cases) {
    h.row = { ...row, ...change };
    const res = await get();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ ok: false, reason: expect.stringMatching(reason) });
  }
  h.row = { ...row };
  h.files.delete(row.inputPath!);
  expect(await (await get()).json()).toEqual({ ok: false, reason: expect.stringMatching(/could not be read from storage/) });
  expect(h.models).toEqual([]);
});

it("answers 409 when the saved input is not the book's, or a text does not fit", async () => {
  h.row = { ...row, inputHash: "0".repeat(64) };
  expect(await (await get()).json()).toEqual({ ok: false, reason: expect.stringMatching(/not the input the book was made from/) });
  h.row = { ...row };
  h.problems = ["The cover does not fit: the plan page (its bottom) needs 800 and has room for 756."];
  const res = await get();
  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({ ok: false, reason: h.problems[0] });
});

it("answers 503 when the cover cannot be drawn", async () => {
  h.fail = true;
  expect((await get()).status).toBe(503);
});

describe("a Level 5 book the native publisher saved, with proof-only sides and sealed recipe IDs", () => {
  const NATIVE = "55555555-5555-4555-8555-555555555555";
  const native = nativeSavedInput();
  const nativePath = `${PARENT}/${NATIVE}/input.json`;
  const nativePdf = `${PARENT}/${NATIVE}/book.pdf`;
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const nativeRow = (): WorkbookCoverRow => ({
    id: NATIVE, generator: "v2", number: 1, childName: "Ava", levels: [5], levelName: "5", pdfPath: nativePdf, pdfSha256: sha256(interior),
    inputPath: nativePath, inputHash: native.inputHash, snapshotId: native.snapshotId, snapshotHash: native.snapshotHash, pagesPerDay: native.pagesPerDay,
  });
  const serveNative = (saved: unknown = native.saved, change: Partial<WorkbookCoverRow> = {}) => {
    h.row = { ...nativeRow(), ...change };
    h.files = new Map([[nativePath, encode(saved)], [nativePdf, interior]]);
  };
  const reason = async (res: Response) => { expect(res.status).toBe(409); return ((await res.json()) as { reason: string }).reason; };

  it("gives its 4 cover pages with Fractions under the book number, and its days from the saved day plan", async () => {
    serveNative();
    const res = await get({ id: NATIVE });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe('inline; filename="unica-ava-workbook-1-cover.pdf"');
    expect(await widths(res)).toEqual([100, 101, 102, 103]);
    expect(h.models).toHaveLength(1);
    expect(h.models[0].front).toMatchObject({ headline: { lead: "Level ", mark: "5" }, book: "Book 1", topic: "Fractions" });
    expect(h.models[0].plan.rows.map(({ day, pages }) => ({ day, pages }))).toEqual([{ day: "Day 1", pages: "121–124" }, { day: "Day 2", pages: "125–130" }]);
  });

  it("gives the whole book with its cover in reading order with ?print=1", async () => {
    serveNative();
    const res = await get({ id: NATIVE, print: true });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="unica-ava-workbook-1-print.pdf"');
    expect(await widths(res)).toEqual([100, 101, 200, 201, 202, 203, 204, 205, 206, 207, 102, 103]);
  });

  it("refuses to print it with the cover when its stored PDF is not the approved file", async () => {
    serveNative(native.saved, { pdfSha256: "0".repeat(64) });
    expect(await reason(await get({ id: NATIVE, print: true }))).toMatch(/not the approved file/);
  });

  it("refuses a book row whose input hash or snapshot hash is not the saved input's", async () => {
    for (const print of [false, true]) {
      serveNative(native.saved, { inputHash: "0".repeat(64) });
      expect(await reason(await get({ id: NATIVE, print }))).toMatch(/not the input the book was made from/);
      serveNative(native.saved, { snapshotHash: "0".repeat(64) });
      expect(await reason(await get({ id: NATIVE, print }))).toMatch(/names another snapshot/);
    }
    expect(h.models).toEqual([]);
  });

  it("refuses a saved input with a recipe ID off a proof-only side, another unknown field, a malformed recipe ID, proofOnly false or no exact pins", async () => {
    const unpinned = structuredClone(native.saved);
    delete unpinned.book.sheets[0].pins;
    const cases: [unknown, RegExp][] = [
      [withFirstFront(native.saved, (front) => { const rest = { ...front }; delete rest.proofOnly; return rest; }), /presentation recipe ID/],
      [withFirstFront(native.saved, (front) => ({ ...front, proofNote: "invented" })), /unknown field "proofNote"/],
      [withFirstFront(native.saved, (front) => ({ ...front, presentationRecipeId: "not-a-sha-256" })), /presentation recipe ID/],
      [withFirstFront(native.saved, (front) => ({ ...front, proofOnly: false })), /proofOnly must be true/],
      [unpinned, /needs the approved pins/],
    ];
    for (const [saved, why] of cases) {
      serveNative(saved);
      expect(await reason(await get({ id: NATIVE, print: true }))).toMatch(why);
    }
    expect(h.models).toEqual([]);
  });

  it("refuses a native book whose row names another level than its saved input", async () => {
    serveNative(native.saved, { levels: [3], levelName: "3" });
    expect(await reason(await get({ id: NATIVE }))).toMatch(/another level than the book row/);
  });
});

describe("an issued Level 5 book the native publisher sealed, with an instruction of two lines and a template only it has", () => {
  const SEALED = "66666666-6666-4666-8666-666666666666";
  const sealed = nativeApprovedInput();
  const sealedPath = `${PARENT}/${SEALED}/input.json`;
  const sealedPdf = `${PARENT}/${SEALED}/book.pdf`;
  const serve = (saved: unknown = sealed.saved, change: Partial<WorkbookCoverRow> = {}) => {
    h.row = {
      id: SEALED, generator: "v2", number: 1, childName: "Ava", levels: [5], levelName: "5", pdfPath: sealedPdf, pdfSha256: sha256(interior),
      inputPath: sealedPath, inputHash: sealed.inputHash, snapshotId: sealed.snapshotId, snapshotHash: sealed.snapshotHash, pagesPerDay: sealed.pagesPerDay, ...change,
    };
    h.files = new Map([[sealedPath, new TextEncoder().encode(JSON.stringify(saved))], [sealedPdf, interior]]);
  };
  const reason = async (res: Response) => { expect(res.status).toBe(409); return ((await res.json()) as { reason: string }).reason; };

  it("gives its cover and its whole book as sealed, with no print rule run again, when its hashes and approval match its row", async () => {
    serve();
    const cover = await get({ id: SEALED });
    expect(cover.status).toBe(200);
    expect(await widths(cover)).toEqual([100, 101, 102, 103]);
    expect(h.models[0].front).toMatchObject({ headline: { lead: "Level ", mark: "5" }, book: "Book 1", topic: "Fractions" });
    expect(h.models[0].plan.rows.map(({ day, pages }) => ({ day, pages }))).toEqual([{ day: "Day 1", pages: "121–124" }, { day: "Day 2", pages: "125–130" }]);
    const print = await get({ id: SEALED, print: true });
    expect(print.status).toBe(200);
    expect(await widths(print)).toEqual([100, 101, 200, 201, 202, 203, 204, 205, 206, 207, 102, 103]);
  });

  it("refuses to print it when the stored PDF is not the approved file", async () => {
    serve(sealed.saved, { pdfSha256: "0".repeat(64) });
    expect(await reason(await get({ id: SEALED, print: true }))).toMatch(/not the approved file/);
  });

  it("refuses it when the input hash, the snapshot or the approval does not match", async () => {
    const otherApproval = structuredClone(sealed.saved);
    (otherApproval.approval.composition as { pairs: unknown[] }).pairs.reverse();
    const cases: [unknown, Partial<WorkbookCoverRow>, RegExp][] = [
      [sealed.saved, { inputHash: "0".repeat(64) }, /not the input the book was made from/],
      [sealed.saved, { snapshotHash: "0".repeat(64) }, /names another snapshot/],
      [otherApproval, {}, /approval in the saved input of this book does not match/],
      [withFirstFront(sealed.saved, (front) => ({ ...front, proofNote: "invented" })), {}, /names another snapshot/],
    ];
    for (const print of [false, true]) {
      for (const [saved, change, why] of cases) {
        serve(saved, change);
        expect(await reason(await get({ id: SEALED, print }))).toMatch(why);
      }
    }
    expect(h.models).toEqual([]);
  });
});
