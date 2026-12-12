// The browser side of resuming an unfinished test (UNI-317). The child's first name lives only in this device's
// storage: the server never gets it before a parent makes an account (D-348). A resume link opened on another device
// finds no name, so the page asks for it again. No server imports: safe for the browser and for tests.
import { isAttemptId } from "./http";

/** generateAttemptToken: 32 random bytes as base64url. */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const NAME_MAX = 40;

export interface ResumeParams { attemptId: string; token: string }

/** The attempt and token of a resume link, or null when either is missing or malformed. */
export function parseResumeParams(params: { get(key: string): string | null }): ResumeParams | null {
  const read = readResumeAddress(params);
  return read.kind === "link" ? { attemptId: read.attemptId, token: read.token } : null;
}

/**
 * What the /start/resume address holds: an attempt with a well-formed token, an attempt with no token at all (a reload,
 * or a signed-in parent's own attempt), or nothing that can open a test (no attempt, or a token that is supplied but malformed).
 */
export type ResumeAddress = { kind: "link"; attemptId: string; token: string } | { kind: "attempt"; attemptId: string } | { kind: "bad" };

export function readResumeAddress(params: { get(key: string): string | null }): ResumeAddress {
  const attemptId = params.get("attempt")?.trim() ?? "";
  const token = params.get("token");
  if (!isAttemptId(attemptId)) return { kind: "bad" };
  if (token === null) return { kind: "attempt", attemptId: attemptId.toLowerCase() };
  return TOKEN.test(token.trim()) ? { kind: "link", attemptId: attemptId.toLowerCase(), token: token.trim() } : { kind: "bad" };
}

export const tabTokenKey = (attemptId: string): string => `unica_v2_attempt_token:${attemptId}`;

/** Keeps the attempt token in this tab only (sessionStorage), so it can leave the address bar (S2). False when the storage refused. */
export function saveTabToken(attemptId: string, token: string, storage: NameStorage | null): boolean {
  try {
    storage?.setItem(tabTokenKey(attemptId), token);
    return !!storage;
  } catch {
    return false;
  }
}

/** The token this tab keeps for the attempt, or null when there is none (another tab, a closed tab, a refused storage). */
export function readTabToken(attemptId: string, storage: NameStorage | null): string | null {
  try {
    const token = storage?.getItem(tabTokenKey(attemptId)) ?? null;
    return token && TOKEN.test(token) ? token : null;
  } catch {
    return null;
  }
}

export type NameStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const factsContinuedKey = (attemptId: string) => `unica_v2_facts_continued:${attemptId}`;

/** Records the child's tap on Continue for reloads before the first placement answer. */
export function markFactsContinued(attemptId: string): void {
  try {
    window.sessionStorage.setItem(factsContinuedKey(attemptId), "1");
  } catch {
    // The child can still continue on this page.
  }
}

export function hasContinuedFacts(attemptId: string): boolean {
  try {
    return window.sessionStorage.getItem(factsContinuedKey(attemptId)) === "1";
  } catch {
    return false;
  }
}

export const localChildNameKey = (attemptId: string): string => `unica_v2_child_name:${attemptId}`;

const cleanName = (value: string | null | undefined): string | null => {
  const name = (value ?? "").trim().replace(/\s+/g, " ").slice(0, NAME_MAX);
  return name.length > 0 ? name : null;
};

/** The first name this device saved for the attempt; `needsFirstName` when there is none (another device). */
export function resolveResumeState(attemptId: string, storage: NameStorage | null): { childFirstName: string | null; needsFirstName: boolean } {
  let saved: string | null = null;
  try {
    saved = storage?.getItem(localChildNameKey(attemptId)) ?? null;
  } catch {
    saved = null;
  }
  const childFirstName = cleanName(saved);
  return { childFirstName, needsFirstName: !childFirstName };
}

/** Saves the first name on this device only; an empty name clears it. False when the storage refused. */
export function saveLocalChildName(attemptId: string, firstName: string, storage: NameStorage | null): boolean {
  const name = cleanName(firstName);
  if (!name) return clearLocalChildName(attemptId, storage);
  try {
    storage?.setItem(localChildNameKey(attemptId), name);
    return !!storage;
  } catch {
    return false;
  }
}

export function clearLocalChildName(attemptId: string, storage: NameStorage | null): boolean {
  try {
    storage?.removeItem(localChildNameKey(attemptId));
    return !!storage;
  } catch {
    return false;
  }
}

const localReportChildKey = (attemptId: string, parentId: string) => `unica_v2_report_child:${attemptId}:${parentId}`;

/** Keep the explicit choice on this device, scoped to the account that made it. */
export function readLocalReportChild(attemptId: string, parentId: string, storage: NameStorage | null): string | null {
  try {
    const selected = storage?.getItem(localReportChildKey(attemptId, parentId));
    return selected && (selected === "new" || isAttemptId(selected)) ? selected : null;
  } catch {
    return null;
  }
}

export function saveLocalReportChild(attemptId: string, parentId: string, selected: string, storage: NameStorage | null): void {
  try {
    storage?.setItem(localReportChildKey(attemptId, parentId), selected);
  } catch {
    // The current page still holds the choice.
  }
}
