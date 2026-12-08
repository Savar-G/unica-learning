// The shape checks of Maya's board protocol (src/lib/board-protocol.ts), split out of it: a request as it came off the
// wire, checked before the receiver reads it. The board core checks the commands themselves.
import type { BoardEvent, BoardRequest } from "@/lib/board-protocol";
import type { SpeechScope } from "@/lib/board-speech";

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isCount = (v: unknown, min = 0): v is number => Number.isSafeInteger(v) && (v as number) >= min;
const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 64;
const isPoint = (v: unknown) => Array.isArray(v) && v.length === 2 && v.every((n) => Number.isFinite(n));
const isStroke = (v: unknown) => isObject(v) && typeof v.erase === "boolean" && Number.isFinite(v.w) && Array.isArray(v.pts) && v.pts.every(isPoint);

export function isEvent(v: unknown): v is BoardEvent {
  if (!isObject(v) || (v.at !== undefined && (!Number.isFinite(v.at) || (v.at as number) < 0))) return false;
  switch (v.kind) {
    case "batch":
      return isId(v.batchId) && Array.isArray(v.commands);
    case "ink":
      return isCount(v.page, 1) && Number.isFinite(v.boardWidth) && isStroke(v.stroke);
    case "presented":
      return isId(v.batchId);
    case "cancelled":
      return Array.isArray(v.batchIds) && v.batchIds.every(isId) && (v.cancelId === undefined || isId(v.cancelId));
    default:
      return false;
  }
}

export const isScope = (v: unknown): v is SpeechScope => isObject(v) && isId(v.utteranceId) && isCount(v.generation, 1);
export const sameScope = (a: SpeechScope | null | undefined, b: SpeechScope) => a?.utteranceId === b.utteranceId && a.generation === b.generation;
export const scopeKey = (scope: SpeechScope) => JSON.stringify([scope.utteranceId, scope.generation]);

/** The request's shape, checked: the board core checks the commands themselves. */
export function parseRequest(v: unknown): BoardRequest | null {
  if (!isObject(v) || typeof v.sessionId !== "string") return null;
  switch (v.type) {
    case "apply":
      return isCount(v.epoch, 1) && isCount(v.sequence, 1) && isCount(v.baseRevision) && isId(v.batchId) && (v.utteranceId === undefined || isId(v.utteranceId)) && isScope(v.scope) && Array.isArray(v.commands)
        ? (v as BoardRequest)
        : null;
    case "stop":
      return isCount(v.epoch, 1) && isScope(v.scope) ? (v as BoardRequest) : null;
    case "release":
      return isCount(v.epoch, 1) && isId(v.batchId) && isScope(v.scope) ? (v as BoardRequest) : null;
    case "cancel":
      return isCount(v.epoch, 1) && isId(v.cancelId) && isCount(v.through) && isScope(v.scope) ? (v as BoardRequest) : null;
    case "status":
      return isCount(v.since) && (v.part === undefined || isCount(v.part)) ? (v as BoardRequest) : null;
    case "reset":
      return isId(v.senderId) && isCount(v.epoch, 1) && isCount(v.observedEpoch) && (v.scope === null || isScope(v.scope)) && isObject(v.snapshot) && Array.isArray(v.snapshot.events) && v.snapshot.events.every(isEvent)
        ? (v as BoardRequest)
        : null;
    default:
      return null;
  }
}
