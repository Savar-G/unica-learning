import { isAttemptId } from "./http";

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const NAME_MAX = 40;

export interface ResumeParams { attemptId: string; token: string }

export function parseResumeParams(params: { get(key: string): string | null }): ResumeParams | null {
  const read = readResumeAddress(params);
  return read.kind === "link" ? { attemptId: read.attemptId, token: read.token } : null;
}

export type ResumeAddress = { kind: "link"; attemptId: string; token: string } | { kind: "attempt"; attemptId: string } | { kind: "bad" };

export function readResumeAddress(params: { get(key: string): string | null }): ResumeAddress {
  const attemptId = params.get("attempt")?.trim() ?? "";
  const token = params.get("token");
  if (!isAttemptId(attemptId)) return { kind: "bad" };
  if (token === null) return { kind: "attempt", attemptId: attemptId.toLowerCase() };
  return TOKEN.test(token.trim()) ? { kind: "link", attemptId: attemptId.toLowerCase(), token: token.trim() } : { kind: "bad" };
}

export const tabTokenKey = (attemptId: string): string => `unica_v2_attempt_token:${attemptId}`;

export function saveTabToken(attemptId: string, token: string, storage: NameStorage | null): boolean {
  try {
    storage?.setItem(tabTokenKey(attemptId), token);
    return !!storage;
  } catch {
    return false;
  }
}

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

export function markFactsContinued(attemptId: string): void {
  try {
    window.sessionStorage.setItem(factsContinuedKey(attemptId), "1");
  } catch {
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
