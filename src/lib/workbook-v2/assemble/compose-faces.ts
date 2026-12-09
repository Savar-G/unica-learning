// Materialize an approved front/back plan using only the authored faces of a snapshot candidate.
// The native planner builds the result as ordinary sheets, with fresh page IDs and QR joins in physical order.
import { FieldReader, isId } from "../bank/fields";
import { plainCopy } from "../bank/plain";
import { validateSnapshot } from "../bank/snapshot";
import { readPinnedQuestions, type PinnedQuestion } from "../build/pinned-questions";
import { canonicalJson, sha256 } from "../hash";
import type { Side } from "../contract";
import { isRecord } from "../shapes/shape";

interface SourceFace { sheetId: string; side: Side }
interface FaceSource extends SourceFace { questions: PinnedQuestion[] }
interface Pair { id: string; front: FaceSource; back: FaceSource }
interface TopicPlan { id: string; pairs: Pair[]; continuationSheets: string[] }
interface ComposedPair extends Pair { topicId: string; composedSheetId: string }

export type FaceComposition =
  | { ok: true; snapshot: Record<string, unknown>; sourceHash: string; requestHash: string; pairs: ComposedPair[] }
  | { ok: false; problems: string[] };

const SIDES = ["front", "back"] as const;
const faceKey = ({ sheetId, side }: SourceFace) => `${sheetId}/${side}`;

function readFace(r: FieldReader, raw: unknown, place: string): FaceSource | null {
  const face = r.object(place, raw, ["sheetId", "side"], ["questions"]);
  if (!face) return null;
  const { sheetId, side } = face;
  if (!isId(sheetId) || (side !== "front" && side !== "back")) {
    r.problem(place, "give the source sheet ID and its front or back");
    return null;
  }
  if (!Object.hasOwn(face, "questions")) {
    r.problem(place, `source face ${faceKey({ sheetId, side })} needs its approved question pins`);
    return null;
  }
  return { sheetId, side, questions: readPinnedQuestions(r, place, face, "questions") };
}

function readPair(r: FieldReader, raw: unknown, place: string): Pair | null {
  const fields = r.object(place, raw, ["id", "front", "back"]);
  if (!fields) return null;
  const id = r.id(place, fields);
  const front = readFace(r, fields.front, `${place}, front`);
  const back = readFace(r, fields.back, `${place}, back`);
  return id && front && back ? { id, front, back } : null;
}

function readTopicPlan(r: FieldReader, raw: unknown, index: number): TopicPlan | null {
  const place = `The face plan, topic ${index + 1}`;
  const fields = r.object(place, raw, ["id", "pairs"], ["continuationSheets"]);
  if (!fields) return null;
  const id = r.id(place, fields);
  const pairs = r.list(place, fields, "pairs").map((pair, i) => readPair(r, pair, `${place}, pair ${i + 1}`)).filter((pair) => pair !== null);
  r.unique("target sheet", pairs.map((pair) => pair.id), place);
  const continuationSheets = Object.hasOwn(fields, "continuationSheets") ? r.list(place, fields, "continuationSheets").filter((sheet): sheet is string => {
    if (isId(sheet)) return true;
    r.problem(place, "each continuation sheet needs a sheet ID");
    return false;
  }) : [];
  r.unique("continuation sheet", continuationSheets, place);
  return id ? { id, pairs, continuationSheets } : null;
}

interface SourceTopic { id: string; sheets: string[] }
interface SourceSheet { id: string; firstPage: number; front: Record<string, unknown>; back: Record<string, unknown> }

function faceRows(sheet: SourceSheet, side: Side): string[] {
  const face = sheet[side] as { rows: { id: string }[] };
  return face.rows.map((row) => row.id);
}

function topicProblems(r: FieldReader, plan: TopicPlan, topic: SourceTopic, sheets: ReadonlyMap<string, SourceSheet>): void {
  const place = `Topic "${topic.id}" face plan`;
  const owned = new Set(topic.sheets);
  const sources = plan.pairs.flatMap((pair) => SIDES.map((side) => pair[side]));
  const continuation = new Set(plan.continuationSheets);
  for (const id of continuation) if (!owned.has(id)) r.problem(place, `continuation sheet "${id}" is outside the topic`);
  if (continuation.has(topic.sheets[0])) r.problem(place, "the opening sheet cannot be a continuation");
  r.unique("source face", sources.map(faceKey), place);
  for (const source of sources) if (!owned.has(source.sheetId)) r.problem(place, `${faceKey(source)} is outside the topic`);
  for (const pair of plan.pairs) if (!owned.has(pair.id)) r.problem(place, `target pair "${pair.id}" is outside the topic`);
  if (plan.pairs.length !== topic.sheets.length || plan.pairs.some((pair, j) => pair.id !== topic.sheets[j])) {
    r.problem(place, "give each target pair in the source topic's sheet order");
  }
  const used = new Set(sources.map(faceKey));
  for (const sheetId of topic.sheets) for (const side of SIDES) {
    const key = faceKey({ sheetId, side });
    if (!used.has(key)) r.problem(place, `source face ${key} is missing`);
  }
  for (const isContinuation of [false, true]) {
    const actual = sources.filter((source) => continuation.has(source.sheetId) === isContinuation).map(faceKey);
    const expected = topic.sheets.filter((id) => continuation.has(id) === isContinuation)
      .flatMap((sheetId) => SIDES.map((side) => faceKey({ sheetId, side })));
    if (actual.length !== expected.length || actual.some((name, i) => name !== expected[i])) {
      r.problem(place, `keep the ${isContinuation ? "continuation" : "regular"} faces in their authored reading order`);
    }
  }
  const physicalOrder = new Map(sources.map((face, i) => [faceKey(face), i]));
  for (const id of continuation) {
    const at = topic.sheets.indexOf(id);
    const previous = topic.sheets[at - 1];
    const next = topic.sheets[at + 1];
    const start = physicalOrder.get(`${id}/front`);
    const before = physicalOrder.get(`${previous}/front`);
    const after = physicalOrder.get(`${next}/front`);
    if (start !== undefined && before !== undefined && start <= before) {
      r.problem(place, `continuation sheet "${id}" must follow the opening face of "${previous}"`);
    }
    if (start !== undefined && after !== undefined && start >= after) {
      r.problem(place, `continuation sheet "${id}" must open before "${next}"`);
    }
  }
  if (sources[0] && faceKey(sources[0]) !== `${topic.sheets[0]}/front`) r.problem(place, "the topic's opening face must print first");
  for (const pair of plan.pairs) {
    const a = sheets.get(pair.front.sheetId), b = sheets.get(pair.back.sheetId);
    if (!a || !b) continue;
    const backIds = new Set(faceRows(b, pair.back.side));
    for (const id of faceRows(a, pair.front.side)) {
      if (backIds.has(id)) r.problem(place, `row "${id}" belongs to both ${faceKey(pair.front)} and ${faceKey(pair.back)}`);
    }
  }
}

/** Validate both sides before pairing and validate the native sheets again after pairing. */
export function composeWorkbookFaces(rawSnapshot: unknown, rawPlan: unknown): FaceComposition {
  const source = plainCopy("The source snapshot", rawSnapshot);
  if (!source.ok) return source;
  const bank = validateSnapshot(source.value);
  if (!bank.ok) return bank;
  const plan = plainCopy("The face plan", rawPlan);
  if (!plan.ok) return plan;
  const r = new FieldReader();
  const place = "The face plan";
  const fields = r.object(place, plan.value, ["sourceHash", "requestHash", "snapshotId", "topics"]);
  if (!fields) return { ok: false, problems: r.problems };

  if (fields.sourceHash !== bank.hash) r.problem(place, "the plan pins another source snapshot");
  const { snapshotId, requestHash } = fields;
  if (typeof requestHash !== "string" || !/^[0-9a-f]{64}$/.test(requestHash)) {
    r.problem(place, "give the approved book request SHA-256");
    return { ok: false, problems: r.problems };
  }
  if (!isId(snapshotId) || snapshotId === bank.snapshot.id) r.problem(place, "give the composed snapshot a new ID");
  const plans = r.list(place, fields, "topics").map((raw, i) => readTopicPlan(r, raw, i)).filter((topic) => topic !== null);
  r.unique("topic", plans.map((topic) => topic.id), place);

  // validateSnapshot has checked these exact plain objects. Keep the raw fields, including the topic's test rows.
  const snapshot = source.value as Record<string, unknown> & { topics: SourceTopic[]; sheets: SourceSheet[] };
  const topics = new Map(snapshot.topics.map((topic) => [topic.id, topic]));
  const sheets = new Map(snapshot.sheets.map((sheet) => [sheet.id, sheet]));
  for (const topicPlan of plans) {
    const topic = topics.get(topicPlan.id);
    if (!topic) r.problem(place, `the source has no topic "${topicPlan.id}"`);
    else topicProblems(r, topicPlan, topic, sheets);
  }
  if (r.problems.length > 0) return { ok: false, problems: r.problems };

  const pairs = plans.flatMap(({ id: topicId, pairs }) => pairs.map((pair): ComposedPair => ({
    ...pair, topicId,
    composedSheetId: `composed-${sha256(canonicalJson({ source: bank.hash, snapshotId, pair })).slice(0, 24)}`,
  })));
  const pairsById = new Map(pairs.map((pair) => [pair.id, pair]));
  const nextTopics = snapshot.topics.map((topic) => ({ ...topic, sheets: topic.sheets.map((id) => pairsById.get(id)?.composedSheetId ?? id) }));
  const faceOf = ({ sheetId, side }: SourceFace) => {
    const { supplementalFaces: _supplementalFaces, ...regular } = sheets.get(sheetId)![side];
    return { ...regular, exampleSource: { sheetId, side } };
  };
  const outputSheets = snapshot.sheets.map((sheet) => {
    const pair = pairsById.get(sheet.id);
    if (!pair) return sheet;
    // Supplemental faces belong to the authored sheet, even when its regular front prints elsewhere.
    const { supplementalFaces } = sheet.front;
    return {
      ...sheet, id: pair.composedSheetId,
      front: { ...faceOf(pair.front), ...(supplementalFaces === undefined ? {} : { supplementalFaces }) },
      back: faceOf(pair.back),
    };
  });
  const output = { ...snapshot, id: snapshotId, topics: nextTopics, sheets: outputSheets };
  const checked = validateSnapshot(output);
  return checked.ok ? { ok: true, snapshot: output, sourceHash: bank.hash, requestHash, pairs } : checked;
}

/**
 * Bind the selected proofs to the exact approved request, including the child, book, ordered sheets and attempts.
 * The issuance caller must authorize that request against the frozen source and store the approver before binding it.
 */
export function bookForComposition(raw: unknown, composition: Extract<FaceComposition, { ok: true }>): unknown {
  if (!isRecord(raw) || !Array.isArray(raw.sheets) || sha256(canonicalJson(raw)) !== composition.requestHash) {
    throw new Error("The face proof belongs to another book request.");
  }
  const pairs = new Map(composition.pairs.map((pair) => [pair.id, pair]));
  const pages = new Map((composition.snapshot.sheets as SourceSheet[]).map((sheet) => [sheet.id, sheet.firstPage]));
  let previous = -1;
  const sheets = raw.sheets.map((request: unknown) => {
    if (!isRecord(request) || typeof request.sheetId !== "string") return request;
    const pair = pairs.get(request.sheetId);
    const id = pair?.composedSheetId ?? request.sheetId;
    const page = pages.get(id);
    if (page !== undefined) {
      if (page <= previous) throw new Error("The composed book must follow its physical sheet order, with each sheet used once.");
      previous = page;
    }
    if (!pair) return request;
    return { ...request, sheetId: id, pins: { front: pair.front.questions, back: pair.back.questions } };
  });
  const request = { ...raw, sheets };
  return sheets.some((sheet: unknown) => isRecord(sheet) && Object.hasOwn(sheet, "pins"))
    ? { ...request, compositionHash: sha256(canonicalJson(request)) } : request;
}
