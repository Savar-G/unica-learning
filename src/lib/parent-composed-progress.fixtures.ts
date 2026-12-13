import { createClient } from "@supabase/supabase-js";
import type { Database } from "./database";
import { parentSheetProgress } from "./parent-sheet-progress";
import { readProgress } from "./parent-view";
import { memoryParentViewReaders } from "./parent-view-memory";
import { firstObservation, type ExpectedItem } from "./scan-observation";
import { manifestHash, snapshotItems } from "./workbook-v2-bank/snapshot-items";
import { approvedDeps, CHILD, memory, PARENT, rowsOf, SECOND_CHILD } from "./workbook-v2-publish/publish.fixtures";
import type { ApprovedComposition } from "./workbook-v2-publish/approved-composition";
import { exactApprovalDigest, type ApprovedBookSource } from "./workbook-v2-publish/approved-request";
import { publishApprovedV2Book } from "./workbook-v2-publish/job";
import { canonicalJson, sha256 } from "./workbook-v2/hash";
import { divFact } from "./workbook-v2/shapes/div-fact";

const hash = (value: unknown) => sha256(canonicalJson(value));
const page = (id: string) => ({
  instruction: "Divide.", template: "facts-2x10", rows: [{ id, shape: "div.fact", items: 1,
    limits: { divisors: [2], quotient: { min: 1, max: 9 }, order: "mixed", form: "line" } }],
});

const owner = {
  id: "source-sheet", firstPage: 1,
  front: { ...page("regular-front"), supplementalFaces: [
    { id: "extra-one", ...page("extra-front") }, { id: "extra-two", ...page("extra-back") },
  ] },
  back: page("regular-back"),
};
const next = Array.from({ length: 22 }, (_, i) => ({
  id: `next-sheet-${i + 1}`, firstPage: 2 * i + 3, front: page("next-front"), back: page("next-back"),
}));
const snapshot = {
  format: 1, id: "synthetic-level-5-release", level: { id: "level-5", name: "5" },
  topics: [
    { id: "intro", code: "5-1", title: "Dividing", sheets: [owner.id] },
    { id: "more", code: "5-2", title: "More dividing", sheets: next.map(sheet => sheet.id) },
  ],
  sheets: [owner, ...next],
};
const items = snapshotItems(snapshot);
const release = { id: "77777777-7777-4777-8777-777777777777", name: snapshot.id, contentHash: hash(snapshot), version: 1, manifestHash: manifestHash(items) };
const ownerApproval = { sheetId: owner.id, revision: 1, decisionId: 1, approvedBy: PARENT, inputsHash: sha256("approved inputs"), frozenSheetHash: hash(owner) };
const face = (faceId: string, rowId: string, dividend: number) => {
  const question = { dividend, divisor: 2, form: "line", parts: 1 } as const;
  return { sheetId: owner.id, faceId, questions: [{ rowId, question, answers: divFact.answer(question).parts }] };
};

type Row = Record<string, unknown>;

export async function composedProgressFixture(changeSource?: (source: typeof snapshot) => typeof snapshot) {
  const faces: ApprovedComposition = { owners: [ownerApproval], pairs: [
    { id: "pair-one", front: face("front", "regular-front", 4), back: face("extra-one", "extra-front", 6) },
    { id: "pair-two", front: face("back", "regular-back", 8), back: face("extra-two", "extra-back", 10) },
  ] };
  const plan = {
    childId: SECOND_CHILD, requestKey: "composed-progress-test", dayPlan: [1, 1], pagesPerDay: 2,
    sheets: faces.pairs.map(({ id }, i) => ({ sheetId: id, attempt: 1, startsDay: true, day: i + 1 })),
  };
  const approvalId = "synthetic-composition";
  const digest = exactApprovalDigest(plan, release, faces);
  const source: ApprovedBookSource = {
    approval: async () => ({ id: approvalId, approvedBy: PARENT, release, plan, exact: { faces, digest } }),
    issue: async (_keys, approvalDigest) => ({ id: "synthetic-issue", authorizedBy: PARENT, approvalDigest }),
    release: async () => ({ ...release, snapshot, scope: "full", ownerApprovals: [ownerApproval] }),
  };
  const world = memory();
  const result = await publishApprovedV2Book(approvedDeps(world.store, world.files), source, { childId: SECOND_CHILD, requestKey: plan.requestKey, approvalId });
  if (result.status !== "published") throw new Error(JSON.stringify(result));
  const [reserved] = world.store.tables.allocations;
  const [{ payload }] = world.store.tables.books;
  const { workbook: printed } = payload;
  const printedRows = rowsOf(payload, PARENT);
  const own = { workbook_id: printed.id, child_id: SECOND_CHILD, parent_id: PARENT };
  const book = { ...printedRows.workbooks[0], generator: "v2", status: "shipped", bank_snapshot_id: printed.bankSnapshotId,
    bank_snapshot_hash: printed.bankSnapshotHash, pages_per_day: printed.pagesPerDay };
  const reservation = { ...own, workbook_number: reserved.workbookNumber, input_hash: reserved.inputHash,
    input_path: reserved.inputPath, allocation: reserved.allocation };
  const frozenSource = changeSource?.(structuredClone(snapshot)) ?? snapshot;
  const frozenItems = snapshotItems(frozenSource);
  const frozen = { id: release.id, name: frozenSource.id, version: release.version, level_id: frozenSource.level.id,
    content_hash: hash(frozenSource), manifest_hash: manifestHash(frozenItems), item_count: frozenItems.length, scope: "full" };
  // Model a book printed by an engine that supported this source. The composed input
  // and its physical pairs came from the synthetic publisher above.
  const savedFile = world.files.files.get(reservation.input_path)!;
  if (changeSource) {
    const saved = JSON.parse(new TextDecoder().decode(savedFile.bytes));
    const pin = { ...release, name: frozen.name, contentHash: frozen.content_hash, manifestHash: frozen.manifest_hash };
    const approval = { ...reservation.allocation.approval!, release: pin };
    const sealed = new TextEncoder().encode(canonicalJson({ ...saved, approval: { ...saved.approval, release: pin } }));
    reservation.allocation = { ...reservation.allocation, approval, inputDigest: sha256(sealed) };
    savedFile.bytes = sealed;
  }
  const receipts: Row[] = [];
  const marks: Row[] = [];
  const rows: Record<string, Row[]> = {
    workbooks: [book], bank_snapshots: [frozen], bank_snapshot_items: frozenItems.map(item => ({ ...item, snapshot_id: release.id })),
    workbook_v2_allocations: [reservation], child_bank_state: [], child_sheet_results: [],
    scan_marking_revisions: [{ child_id: SECOND_CHILD, parent_id: PARENT, revision: 2, sheet_results_revision: 2 }],
    workbook_pages: printedRows.workbook_pages, workbook_scan_receipts: receipts,
    workbook_sheets: payload.sheets.map((s, i) => ({ ...own, id: String(i), sheet_id: s.sheetId, attempt: s.attempt,
      front_page_number: s.frontPageNumber, back_page_number: s.backPageNumber, queue_reason: "new" })),
    workbook_item_answers: payload.itemAnswers.map((a, i) => ({ ...own, id: String(i), printed_revision: printed.printedRevision,
      item_id: a.itemId, sheet_id: a.sheetId, page_id: printedRows.workbook_pages[a.pageNumber - 1].id, attempt: a.attempt, shape: a.shape })),
  };
  function filePage(pageNumber: number) {
    const pageId = String(printedRows.workbook_pages[pageNumber - 1].id);
    receipts.push({ ...own, id: String(receipts.length), page_id: pageId, status: "accepted", printed_revision: printed.printedRevision });
    for (const key of payload.itemAnswers.filter(answer => answer.pageNumber === pageNumber)) {
      const expected: ExpectedItem = {
        identity: { workbookId: printed.id, printedRevision: printed.printedRevision, pageId, itemId: `v2:${key.itemId}` },
        method: "code", number: key.questionNumber, teaching: null, scoredRegions: [], mastery: { eligible: false, reason: "no-teaching-context" },
      };
      const value = String(Number((key.params as { dividend: number }).dividend) / 2);
      marks.push({ id: String(marks.length), expected, original_event: null, event_id: null, evidence_at: "2026-01-01", model: null, prompt: null,
        observation: { ...firstObservation(expected, "synthetic-photo"), state: "scored", certainty: "certain", result: "right",
          readAnswerText: value, regions: [{ regionId: "answer", text: value, value, certainty: "certain" }] } });
    }
  }
  const calls: string[] = [];
  let storageFailures = 0;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const path = decodeURIComponent(url.pathname);
    calls.push(path);
    if (path.startsWith("/storage/")) {
      if (storageFailures > 0) {
        storageFailures--;
        return Response.json({ message: "Temporary Storage failure" }, { status: 503 });
      }
      const saved = await world.files.get(path.split("/workbook-pages/")[1]);
      return saved ? new Response(new Uint8Array(saved)) : Response.json({ message: "not found" }, { status: 404 });
    }
    const table = path.replace("/rest/v1/", "");
    if (table === "rpc/scan_marking_command") {
      const body = JSON.parse(String(init?.body));
      if (body.p_action !== "effective" || body.p_parent !== PARENT || body.p_data.child !== SECOND_CHILD) throw new Error("Unexpected marks scope");
      return Response.json(body.p_data.after ? [] : marks);
    }
    const data = rows[table];
    if (!data) throw new Error(`Unexpected read of ${table}`);
    const matched = data.filter(row => [...url.searchParams].every(([column, filter]) => {
      if (filter.startsWith("eq.")) return String(row[column]) === filter.slice(3);
      if (filter.startsWith("lte.")) return Number(row[column]) <= Number(filter.slice(4));
      if (filter.startsWith("in.(")) return filter.slice(4, -1).split(",").includes(String(row[column]));
      return ["select", "order", "offset", "limit"].includes(column);
    }));
    const result = matched.slice(0, Number(url.searchParams.get("limit") ?? 1000));
    if (new Headers(init?.headers).get("accept") === "application/vnd.pgrst.object+json") {
      return result.length === 1 ? Response.json(result[0]) : Response.json({ code: "PGRST116", message: "no rows" }, { status: 406 });
    }
    return Response.json(result, { headers: { "Content-Range": `*/${matched.length}` } });
  };
  const db = createClient<Database>("https://fixture.invalid", "synthetic", { global: { fetch }, auth: { persistSession: false } });
  const children = [SECOND_CHILD, CHILD].map((id, i) => ({
    id, parentId: PARENT, firstName: i === 0 ? "Alex" : "Sam", grade: 5, createdAt: "2026-01-01",
  }));
  const reader = memoryParentViewReaders({
    children, deliveries: children.map(c => ({ parentId: PARENT, childId: c.id, number: 1 })),
    switches: { progress: true, scanPages: true, maya: false },
  }).parent(PARENT);
  const progress = (child = SECOND_CHILD) => readProgress({
    ...reader, sheetProgress: (id) => parentSheetProgress(db, PARENT, id),
  }, child, Date.parse("2026-12-12T00:00:00Z"));
  const tamperSavedInput = () => { savedFile.bytes = new TextEncoder().encode("{}"); };
  const removeSavedInput = () => { world.files.files.delete(reservation.input_path); };
  const failStorage = (count: number) => { storageFailures = count; };
  const useFullApproval = () => {
    reservation.allocation.approval = JSON.parse(new TextDecoder().decode(savedFile.bytes)).approval;
  };
  return { db, filePage, book, reservation, frozen, snapshot, rows, calls, progress, tamperSavedInput, removeSavedInput, failStorage, useFullApproval };
}
