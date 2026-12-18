import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const generateAttemptToken = (): string => randomBytes(32).toString("base64url");

export const hashAttemptToken = (token: string): string => createHash("sha256").update(token, "utf8").digest("hex");

export function verifyAttemptToken(token: string, hash: string): boolean {
  if (!token || !/^[0-9a-f]{64}$/.test(hash)) return false;
  return timingSafeEqual(Buffer.from(hashAttemptToken(token), "hex"), Buffer.from(hash, "hex"));
}
