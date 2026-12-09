// Materialize an approved front/back plan using only the authored faces of a snapshot candidate.
// The native planner builds the result as ordinary sheets, with fresh page IDs and QR joins in physical order.
import { FieldReader, isId } from "../bank/fields";
import { plainCopy } from "../bank/plain";
import { validateSnapshot } from "../bank/snapshot";
import type { Side } from "../contract";
import { isRecord } from "../shapes/shape";

interface FaceSource { sheetId: string; side: Side }
interface Pair { id: string; front: FaceSource; back: FaceSource }
interface TopicPlan { id: string; pairs: Pair[] }

export type FaceComposition =
  | { ok: true; snapshot: Record<string, unknown>; sourceHash: string; pairs: Pair[] }
  | { ok: false; problems: string[] };

const SIDES = ["front", "back"] as const;
const faceKey = ({ sheetId, side }: FaceSource) => `${sheetId}/${side}`;

function readFace(r: FieldReader, raw: unknown, place: string): FaceSource | null {
  const face = r.object(place, raw, ["sheetId", "side"]);
  if (!face) return null;
  const { sheetId, side } = face;
  if (!isId(sheetId) || (side !== "front" && side !== "back")) {
    r.problem(place, "give the source sheet ID and its front or back");
    return null;
  }
  return { sheetId, side };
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
  const fields = r.object(place, raw, ["id", "pairs"]);
  if (!fields) return null;
  const id = r.id(place, fields);
  const pairs = r.list(place, fields, "pairs").map((pair, i) => readPair(r, pair, `${place}, pair ${i + 1}`)).filter((pair) => pair !== null);
  r.unique("target sheet", pairs.map((pair) => pair.id), place);
  return id ? { id, pairs } : null;
}

interface SourceTopic { id: string; sheets: string[] }
interface SourceSheet { id: string; firstPage: number; front: unknown; back: unknown }

function topicProblems(r: FieldReader, plan: TopicPlan, topic: SourceTopic): void {
  const place = `Topic "${topic.id}" face plan`;
  const owned = new Set(topic.sheets);
  const targets = new Set(plan.pairs.map((pair) => pair.id));
  const sources = plan.pairs.flatMap((pair) => SIDES.map((side) => pair[side]));
  r.unique("source face", sources.map(faceKey), place);
  for (const source of sources) if (!owned.has(source.sheetId)) r.problem(place, `${faceKey(source)} is outside the topic`);
  if (targets.size !== owned.size || !topic.sheets.every((id) => targets.has(id))) {
    r.problem(place, "give exactly one target pair for every sheet in this topic");
  }
  const used = new Set(sources.map(faceKey));
  for (const sheetId of topic.sheets) for (const side of SIDES) {
    const key = faceKey({ sheetId, side });
    if (!used.has(key)) r.problem(place, `source face ${key} is missing`);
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
  const fields = r.object(place, plan.value, ["sourceHash", "snapshotId", "topics"]);
  if (!fields) return { ok: false, problems: r.problems };

  if (fields.sourceHash !== bank.hash) r.problem(place, "the plan pins another source snapshot");
  const { snapshotId } = fields;
  if (!isId(snapshotId) || snapshotId === bank.snapshot.id) r.problem(place, "give the composed snapshot a new ID");
  const plans = r.list(place, fields, "topics").map((raw, i) => readTopicPlan(r, raw, i)).filter((topic) => topic !== null);
  r.unique("topic", plans.map((topic) => topic.id), place);

  // validateSnapshot has checked these exact plain objects. Keep the raw fields, including the topic's test rows.
  const snapshot = source.value as Record<string, unknown> & { topics: SourceTopic[]; sheets: SourceSheet[] };
  const topics = new Map(snapshot.topics.map((topic) => [topic.id, topic]));
  for (const topicPlan of plans) {
    const topic = topics.get(topicPlan.id);
    if (!topic) r.problem(place, `the source has no topic "${topicPlan.id}"`);
    else topicProblems(r, topicPlan, topic);
  }
  if (r.problems.length > 0) return { ok: false, problems: r.problems };

  const sheets = new Map(snapshot.sheets.map((sheet) => [sheet.id, sheet]));
  const pairsByTopic = new Map(plans.map(({ id, pairs }) => [id, pairs]));
  const nextTopics = snapshot.topics.map((topic) => {
    const pairs = pairsByTopic.get(topic.id);
    if (!pairs) return topic;
    return { ...topic, sheets: pairs.map((pair) => pair.id) };
  });
  const outputSheets = nextTopics.flatMap((topic, i) => {
    const pairs = pairsByTopic.get(topic.id);
    if (!pairs) return topic.sheets.map((id) => sheets.get(id)!);
    const from = snapshot.topics[i].sheets;
    return pairs.map(({ id, front, back }, j) => ({
      id, firstPage: sheets.get(from[j])!.firstPage,
      front: sheets.get(front.sheetId)![front.side],
      back: sheets.get(back.sheetId)![back.side],
    }));
  });
  const output = { ...snapshot, id: snapshotId, topics: nextTopics, sheets: outputSheets };
  const checked = validateSnapshot(output);
  return checked.ok
    ? { ok: true, snapshot: output, sourceHash: bank.hash, pairs: plans.flatMap((item) => item.pairs) }
    : checked;
}
