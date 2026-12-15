import { describe, expect, it } from "vitest";
import { composeWorkbookFaces } from "../assemble/compose-faces";
import { planBook } from "../build/build-book";
import bookFacts from "../fixtures/book-facts.json";
import snapshotFacts from "../fixtures/snapshot-facts.json";
import { canonicalJson, sha256 } from "../hash";
import { NATIVE_ONLY_TEMPLATE, TWO_LINE_INSTRUCTION } from "../testing/native-saved-input";
import { readSealedSnapshot } from "./sealed-snapshot";
import { validateSnapshot } from "./snapshot";

// The sealed read of a stored book's snapshot (workbook-v2-publish/stored-book.test.ts tests it with a native book), and
// the rules that a new book keeps: the bank, planning and composing still refuse what only a sealed book may have.

describe("a sealed snapshot", () => {
  it("is the snapshot as written: the hash and the sheets and topics of a bank snapshot read with every rule", () => {
    const sealed = readSealedSnapshot(snapshotFacts);
    const checked = validateSnapshot(snapshotFacts);
    if (!sealed.ok || !checked.ok) throw new Error("the facts snapshot reads");
    expect(sealed.hash).toBe(checked.hash);
    expect([...sealed.snapshot.sheets.values()].map(({ id, topic, firstPage }) => ({ id, topic, firstPage })))
      .toEqual([...checked.snapshot.sheets.values()].map(({ id, topic, firstPage }) => ({ id, topic, firstPage })));
  });
});

describe("a supplemental face of a sealed snapshot", () => {
  const withFace = (change: (face: Record<string, unknown>) => void) => {
    const snapshot = structuredClone(snapshotFacts) as unknown as { sheets: { front: Record<string, unknown> }[] };
    const { front } = snapshot.sheets[0];
    const face: Record<string, unknown> = { id: "extra-face", ...structuredClone(front) };
    change(face);
    front.supplementalFaces = [face];
    return snapshot;
  };
  const problems = (snapshot: unknown) => {
    const read = readSealedSnapshot(snapshot);
    return read.ok ? [] : read.problems;
  };

  it("is read with the fields of a side", () => {
    expect(problems(withFace(() => {}))).toEqual([]);
    expect(problems(withFace((f) => { f.proofOnly = true; f.presentationRecipeId = "a".repeat(64); }))).toEqual([]);
  });

  it.each([
    ["proofOnly false", (f: Record<string, unknown>) => { f.proofOnly = false; }, /proofOnly must be true/],
    ["a malformed recipe ID", (f: Record<string, unknown>) => { f.proofOnly = true; f.presentationRecipeId = "A".repeat(64); }, /presentation recipe ID/],
    ["an unknown field on a row", (f: Record<string, unknown>) => { (f.rows as Record<string, unknown>[])[0].invented = 1; }, /unknown field "invented"/],
    ["an unknown field on the face", (f: Record<string, unknown>) => { f.invented = 1; }, /unknown field "invented"/],
    ["no id", (f: Record<string, unknown>) => { delete f.id; }, /id is missing/],
  ])("refuses %s", (_, change, reason) => {
    expect(problems(withFace(change)).join("\n")).toMatch(new RegExp(`supplemental face 1[,:].*${reason.source}`));
  });
});

describe("a new book keeps every print rule", () => {
  const place = 'Sheet "times-facts", front side';
  const withFront = (change: (front: Record<string, unknown>) => void) => {
    const snapshot = structuredClone(snapshotFacts) as unknown as { sheets: { front: Record<string, unknown> }[] };
    change(snapshot.sheets[0].front);
    return snapshot;
  };

  it("refuses an instruction of more than 80 characters, of two lines too, and a template this code does not have", () => {
    for (const snapshot of [withFront((f) => { f.instruction = TWO_LINE_INSTRUCTION; }), withFront((f) => { f.template = NATIVE_ONLY_TEMPLATE; })]) {
      const bank = validateSnapshot(snapshot);
      expect(bank.ok).toBe(false);
      const plan = planBook({ snapshot, book: structuredClone(bookFacts) });
      expect(!plan.ok && plan.problems.join("\n")).toMatch(new RegExp(`${place}: (instruction has ${TWO_LINE_INSTRUCTION.length} characters and the limit is 80|there is no template)`));
    }
  });

  it("refuses them when faces are composed into a book, and refuses a sealed side there", () => {
    const face = (sheetId: string, side: "front" | "back") => ({ sheetId, side, questions: [] });
    const compose = (snapshot: unknown) => {
      const topic = (snapshot as { topics: { id: string; sheets: string[] }[] }).topics[0];
      const result = composeWorkbookFaces(snapshot, {
        sourceHash: sha256(canonicalJson(snapshot)), requestHash: sha256("invented-request"), snapshotId: "invented-composed-v1",
        topics: [{ id: topic.id, pairs: topic.sheets.map((id) => ({ id, front: face(id, "front"), back: face(id, "back") })), continuationSheets: [] }],
      });
      return result.ok ? [] : result.problems;
    };
    expect(compose(withFront((f) => { f.instruction = TWO_LINE_INSTRUCTION; }))).toContain(`${place}: instruction has ${TWO_LINE_INSTRUCTION.length} characters and the limit is 80.`);
    expect(compose(withFront((f) => { f.template = NATIVE_ONLY_TEMPLATE; }))).toContain(`${place}: there is no template "${NATIVE_ONLY_TEMPLATE}".`);
    expect(compose(withFront((f) => { f.proofOnly = true; }))).toContain(`${place}: unknown field "proofOnly".`);
  });
});
