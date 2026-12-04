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
  const attemptId = params.get("attempt")?.trim() ?? "";
  const token = params.get("token")?.trim() ?? "";
  return isAttemptId(attemptId) && TOKEN.test(token) ? { attemptId: attemptId.toLowerCase(), token } : null;
}

export type NameStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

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
