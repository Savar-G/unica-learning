// The opaque attempt token: the browser keeps it, the database keeps only its SHA-256 hash.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const generateAttemptToken = (): string => randomBytes(32).toString("base64url");

export const hashAttemptToken = (token: string): string => createHash("sha256").update(token, "utf8").digest("hex");

/** Constant-time check of a token against a stored hash; false for an empty token or a malformed hash. */
export function verifyAttemptToken(token: string, hash: string): boolean {
  if (!token || !/^[0-9a-f]{64}$/.test(hash)) return false;
  return timingSafeEqual(Buffer.from(hashAttemptToken(token), "hex"), Buffer.from(hash, "hex"));
}
