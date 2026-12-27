import { isUuid } from "@/lib/workbook-content";
import { isId } from "@/lib/workbook-v2/bank/fields";
import { hasSetQuestions, pinsMatchSet } from "@/lib/workbook-v2/bank/set-questions";
import { validateSnapshot, type ExampleSource } from "@/lib/workbook-v2/bank/snapshot";
import type { Json } from "@/lib/database.types";
import type { AnswerPart, Side } from "@/lib/workbook-v2/contract";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { isRecord } from "@/lib/workbook-v2/shapes/shape";
import { requestProblem } from "./input";
import type { PublishRequest } from "./types";

export interface SupplementalOwnerApproval {
  sheetId: string;
  revision: number;
  decisionId: number;
  approvedBy: string;
  inputsHash: string;
  frozenSheetHash: string;
}

export interface ApprovedQuestion {
  rowId: string;
  question: Json;
  answers: AnswerPart[];
}

export interface ApprovedFace {
  sheetId: string;
  faceId: string;
  questions: ApprovedQuestion[];
}

interface ApprovedPair {
  id: string;
  front: ApprovedFace;
  back: ApprovedFace;
}

export interface ApprovedComposition {
  pairs: ApprovedPair[];
  owners: SupplementalOwnerApproval[];
}

export interface CompiledComposition {
  snapshotHash: string;
  pairs: ApprovedPair[];
  owners: SupplementalOwnerApproval[];
}

type RawSheet = { id: string } & Record<Side, Record<string, unknown>>;
type RawTopic = { id: string; sheets: string[] };
const SIDES = ["front", "back"] as const;
const SHA256 = /^[0-9a-f]{64}$/;
const isRegular = (id: string): id is Side => id === "front" || id === "back";
const hash = (value: unknown) => sha256(canonicalJson(value));
const refuse = (problem: string) => ({ ok: false as const, problem });

export function compileApprovedComposition(
  request: PublishRequest,
  sourceHash: string,
  composition: ApprovedComposition,
  frozenApprovals: readonly SupplementalOwnerApproval[],
  legacySnapshotHash?: string,
): { ok: true; request: PublishRequest; composition: CompiledComposition } | { ok: false; problem: string } {
  const bank = validateSnapshot(request.snapshot);
  if (!bank.ok) return refuse(bank.problems.join("\n"));
  if (bank.hash !== sourceHash) return refuse("the composition pins another frozen release");
  if (!Array.isArray(composition.pairs) || !Array.isArray(composition.owners) || !Array.isArray(request.sheets)
    || composition.pairs.length === 0 || composition.pairs.length !== request.sheets.length) {
    return refuse("the approved composition does not match the scheduled physical pairs");
  }
  const setLevel = [...bank.snapshot.sheets.values()].some(hasSetQuestions);
  const raw = request.snapshot as Record<string, unknown> & { topics: RawTopic[]; sheets: RawSheet[] };
  const sheets = new Map(raw.sheets.map(sheet => [sheet.id, sheet]));
  const rank = new Map([...bank.snapshot.sheets.keys()].map((id, index) => [id, index]));
  const approvals = new Map<string, SupplementalOwnerApproval>();
  for (const owner of composition.owners) {
    if (!isId(owner?.sheetId) || approvals.has(owner.sheetId) || !Number.isSafeInteger(owner.revision)
      || owner.revision < 1 || !Number.isSafeInteger(owner.decisionId) || owner.decisionId < 1
      || !isUuid(owner.approvedBy) || !SHA256.test(owner.inputsHash) || !SHA256.test(owner.frozenSheetHash)) {
      return refuse("each supplemental owner needs one exact approval");
    }
    const sheet = sheets.get(owner.sheetId);
    const recorded = frozenApprovals.filter(candidate => candidate.sheetId === owner.sheetId);
    if (!sheet || hash(sheet) !== owner.frozenSheetHash || recorded.length !== 1 || canonicalJson(recorded[0]) !== canonicalJson(owner)) {
      return refuse("a supplemental face has a stale or missing frozen-owner approval");
    }
    approvals.set(owner.sheetId, owner);
  }
  const used = new Set<string>();
  const extraOwners = new Set<string>();
  const regularOwners = new Set<string>();
  const pairs: ApprovedPair[] = [];
  const compiledSheets = [];
  const topicSheets = new Map<string, string[]>();
  const pairIds = new Set<string>();
  let lastRegular = -1;
  let priorTopic: string | undefined;

  for (const [index, pair] of composition.pairs.entries()) {
    const scheduled = request.sheets[index];
    if (!isId(pair?.id) || pairIds.has(pair.id) || pair.id !== scheduled?.sheetId || scheduled.attempt !== 1) {
      return refuse("the approved physical pairs must match the ordered first-book schedule");
    }
    pairIds.add(pair.id);
    const faces: Partial<Record<Side, Record<string, unknown> & { exampleSource: ExampleSource }>> = {};
    let topicId: string | undefined;
    for (const side of SIDES) {
      const ref = pair[side];
      if (!isId(ref?.sheetId) || !isId(ref.faceId) || !Array.isArray(ref.questions) || ref.questions.length === 0) {
        return refuse("each physical face needs an exact source and ordered question pins");
      }
      const sheet = sheets.get(ref.sheetId);
      const owner = bank.snapshot.sheets.get(ref.sheetId);
      const key = `${ref.sheetId}/${ref.faceId}`;
      if (!sheet || !owner || used.has(key)) return refuse("a source face is missing or used twice");
      used.add(key);
      if (topicId && topicId !== owner.topic.id) return refuse("a physical pair crosses frozen topics");
      topicId = owner.topic.id;
      let body: Record<string, unknown>;
      if (isRegular(ref.faceId)) {
        if (!pinsMatchSet(owner[ref.faceId], ref.questions)) return refuse(`${key} pins do not match the frozen questions`);
        const at = rank.get(ref.sheetId)! * 2 + (ref.faceId === "back" ? 1 : 0);
        if (at <= lastRegular) return refuse("keep regular faces in frozen reading order");
        lastRegular = at;
        regularOwners.add(ref.sheetId);
        body = { ...sheet[ref.faceId] };
        delete body.supplementalFaces;
      } else {
        if (!approvals.has(ref.sheetId)) return refuse("the supplemental face has no frozen-owner approval");
        extraOwners.add(ref.sheetId);
        const extras = sheet.front.supplementalFaces;
        const selected = Array.isArray(extras) ? extras.find(extra => isRecord(extra) && extra.id === ref.faceId) : undefined;
        if (!isRecord(selected)) return refuse("the approved supplemental face is absent from its frozen owner");
        body = { ...selected };
        delete body.id;
        if (setLevel) body.setQuestions = ref.questions.map(({ rowId, question }) => ({ rowId, question }));
      }
      const exampleSource = isRegular(ref.faceId)
        ? { sheetId: ref.sheetId, side: ref.faceId }
        : { sheetId: ref.sheetId, side, supplementalFaceId: ref.faceId };
      faces[side] = { ...body, exampleSource };
    }
    if (!topicId) return refuse("a physical pair needs a frozen topic");
    if (topicId !== priorTopic && !isRegular(pair.front.faceId)) return refuse("a topic's first selected face must be regular");
    if (topicId !== priorTopic && topicSheets.has(topicId)) return refuse("keep frozen topics in contiguous physical order");
    priorTopic = topicId;
    const id = `composed-${hash({ sourceHash, pair }).slice(0, 24)}`;
    pairs.push({ ...pair, id });
    topicSheets.set(topicId, [...(topicSheets.get(topicId) ?? []), id]);
    compiledSheets.push({ ...faces, id, firstPage: index * 2 + 1 });
  }
  if ([...regularOwners].some(id => !used.has(`${id}/front`) || !used.has(`${id}/back`))
    || [...extraOwners].some(id => !regularOwners.has(id)) || approvals.size !== extraOwners.size) {
    return refuse("include both regular faces of every selected owner and only the supplemental approvals used");
  }
  const scheduleProblem = requestProblem(request, false, lastRegular === rank.size * 2 - 1);
  if (scheduleProblem) return refuse(scheduleProblem);
  const topics = raw.topics.flatMap(topic => {
    const selected = topicSheets.get(topic.id);
    return selected ? [{ ...topic, sheets: selected }] : [];
  });
  const snapshot = { ...raw, id: `composed-${hash({ sourceHash, composition }).slice(0, 24)}`, topics, sheets: compiledSheets };
  if (bank.snapshot.level.contentRules && (!legacySnapshotHash || hash(snapshot) !== legacySnapshotHash)) {
    snapshot.sheets = compiledSheets.map((sheet, i) => {
      const originOf = (side: Side) => {
        const face = sheet[side]!;
        const owner = bank.snapshot.sheets.get(pairs[i][side].sheetId)!;
        return { ...face, exampleSource: { ...face.exampleSource, firstPage: owner.firstPage } };
      };
      return { ...sheet, front: originOf("front"), back: originOf("back") };
    });
  }
  const compiled = validateSnapshot(snapshot);
  if (!compiled.ok) return refuse(compiled.problems.join("\n"));
  return {
    ok: true,
    request: { ...request, snapshot, sheets: request.sheets.map((sheet, i) => ({ ...sheet, sheetId: pairs[i].id })) },
    composition: { snapshotHash: compiled.hash, pairs, owners: composition.owners },
  };
}
