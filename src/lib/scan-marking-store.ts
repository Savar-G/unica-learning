import "server-only";
import sharp from "sharp";
import type { SupabaseClient } from "@supabase/supabase-js";
import { toJson, type Database } from "@/lib/database";
import { storedQuestion } from "@/lib/workbook-content";
import { printContractForPhoto, storedScanPrintContract, type PagePrintContract } from "@/lib/workbook-print-contract";
import { printedPixels } from "@/lib/workbook-print-layout";
import { SCAN_LAYOUTS } from "@/lib/workbook-v2/contract";
import type { MarkingReachCrop } from "@/lib/scan-marking-request";
import { scanGreyRaster, zoomScanAnswerReach } from "@/lib/scan-photo-image";
import { limitReachToPhoto } from "@/lib/scan-answer-crops";
import { placedRegions, scanContentBounds } from "@/lib/scan-answer-reach";
import { calibrationForPhoto, cropInPhoto } from "@/lib/scan-calibration";
import { scanPartPath } from "@/lib/scan-crops";
import type { Observation } from "@/lib/scan-observation";
import { learningEvents } from "@/lib/learning-events";
import { learningEventStore } from "@/lib/learning-events-store";
import { currentSheetCheck, initialMarkingObservation, MARKING_PROMPT_VERSION, MARKING_V2_PROMPT_VERSION, type EffectiveMark, type MarkingFrame, type MarkingRef, type MarkingStore } from "@/lib/scan-marking";
import { markingCommand, scanMarkingReader, mark, observation, type MarkingCommand } from "@/lib/scan-marking-reader";
export { markingCommand, type MarkingCommand } from "@/lib/scan-marking-reader";
import { timeLogFields, type TimeLogFields } from "@/lib/scan-marking-time-log";
import { v2MarkingQuestions } from "@/lib/scan-marking-v2";
import { digestOf } from "@/lib/workbook-digest";

const record = (v: unknown): Record<string, unknown> => {
  if (v === null || typeof v !== "object" || Array.isArray(v)) throw new Error("marking_shape");
  return v as Record<string, unknown>;
};
const list = (v: unknown): unknown[] => { if (!Array.isArray(v)) throw new Error("marking_shape"); return v; };
const str = (v: unknown): string => { if (typeof v !== "string") throw new Error("marking_shape"); return v; };
const num = (v: unknown): number => { if (typeof v !== "number" || !Number.isFinite(v)) throw new Error("marking_shape"); return v; };
/** Permit only the two printed field rectangles on the lease's straightened v2 page. */
function timeBoxCrop(contract: PagePrintContract, fields: TimeLogFields): MarkingReachCrop | undefined {
  if (contract.layout?.side !== "front") return;
  const { paper, timeLog } = SCAN_LAYOUTS[contract.layout.version].front;
  if (!timeLog) return;
  const size = contract.coordinates.image;
  const matchesPrint = timeLog.fields.every((field, i) => {
    const printed = printedPixels(field.box, paper, size), { box } = fields[i];
    return printed.x === box.x && printed.y === box.y && printed.width === box.width && printed.height === box.height;
  });
  if (matchesPrint) return (image, box) => zoomScanAnswerReach(image, box, size);
}

export function scanMarkingStore(db: SupabaseClient<Database>): MarkingStore {
  const command = markingCommand(db), frames = new Map<string, { frame: MarkingFrame; path: string; hash: string }>();
  const refKey = (ref: MarkingRef) => `${ref.parent}:${ref.photo}`;
  const isV2 = (ref: MarkingRef) => frames.get(refKey(ref))?.frame.questions.some(q => q.v2) === true;
  const v2Args = (ref: MarkingRef) => isV2(ref) ? { v2: true as const } : {};
  const events = learningEvents(learningEventStore(db));
  const reader = scanMarkingReader(db);
  return {
    cropReach: zoomScanAnswerReach,
    greyRaster: scanGreyRaster,
    async frame(ref) {
      const raw = await command("frame", ref.parent, ref.photo, null, { v2: true });
      if (typeof raw === "string" || raw === null) return null;
      const r = record(raw), p = record(r.photo), pg = record(r.page), c = record(r.calibration), result = record(c.result);
      if (c.state !== "ready" || !currentSheetCheck(result)) return null;
      const workbookId = str(p.workbook_id), pageNumber = num(pg.page_number), printedRevision = str(p.printed_revision);
      const image = { width: num(pg.image_width), height: num(pg.image_height) };
      const generator = r.generator === "v2" || r.generator === "v1" ? r.generator : undefined;
      const contract = storedScanPrintContract(pg.print_contract, { workbookId, page: pageNumber, image }, generator);
      if (contract === "unsupported" || (contract?.layout && generator !== "v2")) return null;
      const usable = printContractForPhoto({ printedRevision: str(pg.printed_revision) }, { printContract: contract }, { printedRevision });
      const review = typeof result.review === "string";
      if (usable.status !== "available") return null;
      const calibration = result.calibration ? calibrationForPhoto(result.calibration as Parameters<typeof calibrationForPhoto>[0], { printedRevision }) : null;
      if (!review && !calibration) return null;
      const snaps = (Array.isArray(result.snaps) ? result.snaps : []).map((value: unknown) => {
        const s = record(value), box = record(s.box);
        return { number: num(s.number), regionId: str(s.regionId), box: { x: num(box.x), y: num(box.y), width: num(box.width), height: num(box.height) } };
      });
      if (!list(result.parts).includes("straight")) return null;
      const compatibility = list(r.questions).map((value) => {
        const q = record(value);
        const read = storedQuestion({ number: num(q.question_number), schemaVersion: num(q.schema_version), package: q.package,
          box: { x: num(q.box_x), y: num(q.box_y), width: num(q.box_width), height: num(q.box_height) },
          regions: q.regions, teaching: q.teaching }, { source: "workbook", workbookId, page: pageNumber, question: num(q.question_number) }, image);
        const regions = placedRegions(read, snaps);
        return { number: read.number, package: read.content.status === "found" ? read.content.package : null, regions, teaching: read.teaching, printedItemId: q.question_key,
          drawingInPhoto: (box: Parameters<typeof cropInPhoto>[2]) => !review && !!calibration && cropInPhoto(calibration, usable.contract, box, true),
          printed: { box: read.box, regions: read.regions } };
      });
      const childId = str(p.child_id), pageId = str(p.page_id);
      const v2 = generator === "v2";
      if (!generator && compatibility.some(q => typeof q.printedItemId === "string" && q.printedItemId.startsWith("v2:"))) return null;
      const questions = v2 ? await v2MarkingQuestions(db, { parent: ref.parent, child: childId, workbook: workbookId, page: pageId, revision: printedRevision, number: pageNumber }, compatibility)
        : compatibility.map(q => ({ number: q.number, package: q.package, regions: q.regions, teaching: q.teaching }));
      if (!questions) return null;
      // Questions the photo's edge cut off (#912): read as cut off, never from the photo.
      const cutOff = Array.isArray(result.cutOff) ? result.cutOff.map(num) : [];
      const held = new Map<number, "covered" | "alignment">();
      if (Array.isArray(result.held)) for (const value of result.held) {
        const { number, issue } = record(value);
        if (issue === "covered" || issue === "alignment") held.set(num(number), issue);
      }
      const capture = v2 && !review && calibration ? timeLogFields(usable.contract, box => cropInPhoto(calibration, usable.contract, box, true)) : undefined;
      const cropTimeBox = capture && capture !== "cut-off" ? timeBoxCrop(usable.contract, capture) : undefined;
      const frame: MarkingFrame = { parentId: ref.parent, childId, photo: ref.photo, workbookId, printedRevision, pageId, pageNumber, ready: true, questions, contentBounds: scanContentBounds(usable.contract), limitReach: calibration ? (box, reach) => limitReachToPhoto(calibration, usable.contract, box, reach) : undefined, ...(capture ? { timeLogFields: capture, cropTimeBox } : {}), ...(cutOff.length ? { cutOff } : {}), ...(held.size ? { held } : {}), ...(review ? { review: true } : {}) };
      frames.set(refKey(ref), { frame, path: scanPartPath(ref.parent, ref.photo, str(c.lease_token), "straight"), hash: digestOf(JSON.stringify({ contract, questions, ...(held.size ? { held: [...held] } : {}), ...(review ? { review } : {}) })) });
      return frame;
    },
    async claim(ref, token, frame, items) {
      const held = frames.get(refKey(ref));
      if (!held || held.frame !== frame) return "unavailable";
      const result = await command("claim", ref.parent, ref.photo, token, toJson({ hash: held.hash, ...v2Args(ref), items: items.map((e) => ({ expected: e, observation: initialMarkingObservation(frame, e) })) }));
      if (result === "busy" || result === "terminal" || result === "unavailable") return result;
      const r = record(result);
      return { token: str(r.token), items: list(r.items).map(mark), extraction: r.extraction === null ? null : list(r.extraction).map(observation) };
    },
    async image(ref) {
      const path = frames.get(refKey(ref))?.path;
      if (!path) throw new Error("marking_image");
      const got = await db.storage.from("scan-photos").download(path);
      if (got.error) throw new Error("marking_image");
      const bytes = new Uint8Array(await got.data.arrayBuffer());
      // Default sharp output drops EXIF, XMP and ICC metadata. Whole-page coordinates and orientation stay unchanged.
      return new Uint8Array(await sharp(bytes, { limitInputPixels: 48_000_000, failOn: "warning" }).jpeg({ quality: 85 }).toBuffer());
    },
    async admit(ref, token, model, role) {
      const r = await command("admit", ref.parent, ref.photo, token, { model, ...v2Args(ref), ...(role ? { role } : {}) });
      if (r === "terminal" || r === "budget" || r === "price-unverified" || r === "attempts") return r;
      return { dispatch: str(record(r).dispatch) };
    },
    async settle(dispatch, costMicros, failure) {
      // #868: a clean 429 goes with no cost only. The database checks its body again and answers "clean" only when it
      // recorded the dispatch as one (hold freed, not counted); `true` means it counts and keeps its hold.
      const clean = costMicros === null && failure?.kind === "rate-limit" ? { failure: failure.kind, status: failure.evidence.status, body: failure.evidence.body } : {};
      const r = await command("settle", null, null, dispatch, { cost: costMicros, ...clean });
      if (r === "clean") return true;
      if (r !== true) throw new Error("marking_cost_reconciliation");
      return false;
    },
    async defer(ref, token) {
      const r = await command("defer", ref.parent, ref.photo, token);
      if (r === "pending" || r === "attempts" || r === "terminal") return r;
      // Never read an unexpected answer as a deferral: the run pauses the job as pending instead. No ids are logged.
      console.error("[scan-marking] unexpected defer answer", JSON.stringify({ type: r === null ? "null" : typeof r }));
      throw new Error("marking_defer");
    },
    async extract(ref, token, observations, model, escalation, timeLog) {
      const basePrompt = isV2(ref) ? MARKING_V2_PROMPT_VERSION : MARKING_PROMPT_VERSION;
      const prompt = timeLog ? basePrompt + "+time-box-v1" : basePrompt;
      const capture = timeLog && { state: timeLog.state, start: timeLog.start, finish: timeLog.finish, minutes: timeLog.minutes };
      return await command("extract", ref.parent, ref.photo, token, toJson({ observations, model, prompt, ...v2Args(ref),
        ...(escalation ? { escalation } : {}), ...(capture ? { timeLog: capture } : {}) })) === true;
    },
    async apply(ref, token, _observations, pendingEvents, at) { return await command("apply", ref.parent, ref.photo, token, toJson({ events: pendingEvents, at, ...v2Args(ref) })) === true; },
    async pause(ref, token, status) { await command("pause", ref.parent, ref.photo, token, { status }); },
    async finish(ref, token) { return await command("finish", ref.parent, ref.photo, token) === true; },
    async publish(parent, child) {
      let published = 0;
      for (const row of await reader.rows(parent, child, "outbox")) {
        if (!row.mark.originalEvent) continue;
        const appended = await events.append(row.mark.originalEvent);
        if (!appended.ok) throw new Error("marking_publication");
        if (await command("ack", parent, null, null, { child, item: row.id, event: appended.event.id }) !== true) throw new Error("marking_publication_ack");
        published++;
      }
      return published;
    },
    effective: reader.effective,
  };
}

export interface ScanMarkChange {
  id: number; itemId: string; actor: string; at: string; from: number; to: number;
  previous: EffectiveMark; current: Observation;
}
/** Keyset pages contain every prior parent judgment, including after image cleanup. */
export async function scanMarkChanges(command: MarkingCommand, parent: string, photo: string, after = 0): Promise<ScanMarkChange[]> {
  return list(await command("changes", parent, photo, null, { after })).map((v) => {
    const r = record(v);
    return { id: num(r.id), itemId: str(r.item_id), actor: str(r.actor), at: str(r.changed_at),
      from: num(r.from_version), to: num(r.to_version), previous: mark(r.previous), current: observation(r.current) };
  });
}
