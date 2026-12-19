import { createHash, randomBytes } from "node:crypto";
import { founderEmail } from "@/lib/email-brand";

export const LINK_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_LINKS_PER_HOUR = 5;

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export function newToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: createHash("sha256").update(token).digest("hex") };
}

export function hashToken(token: unknown): string | null {
  return typeof token === "string" && TOKEN.test(token) ? createHash("sha256").update(token).digest("hex") : null;
}

export const RESEND_WINDOW_MS = 7 * LINK_TTL_MS;

export const canResend = (createdAt: string, now = Date.now()) => now - Date.parse(createdAt) < RESEND_WINDOW_MS;

export type LinkState = "valid" | "used" | "expired" | "unknown";

export function linkState(row: { expires_at: string; used_at: string | null } | null, now = Date.now()): LinkState {
  if (!row) return "unknown";
  if (row.used_at) return "used";
  return Date.parse(row.expires_at) > now ? "valid" : "expired";
}

const HERE = "https://here.invalid";

// External (WHATWG URL): URL parsing strips tabs and newlines (turning '/\t/evil.example' into '//evil.example'), so validate via URL rather than prefix checks.
export function safeNext(next: string | null | undefined): string {
  if (!next?.startsWith("/")) return "/account";
  const url = new URL(next, HERE);
  return url.origin === HERE ? `${url.pathname}${url.search}${url.hash}` : "/account";
}

export const startPath = (childId: string) => `/account/start/${childId}`;

export function linkEmail({ parentName, childName, url }: { parentName: string; childName: string; url: string }) {
  return founderEmail({
    subject: `Open this on a laptop or tablet so ${childName} can start`,
    preview: `Open this email on the laptop or tablet ${childName} will use.`,
    parentName,
    paragraphs: [
      `Open this email on the laptop or tablet ${childName} will use for the math test. The button signs you in and opens ${childName}'s start screen.`,
      `The link works once, for ${LINK_TTL_MS / (60 * 60 * 1000)} hours. If it doesn't work, the page lets you send a new one. If you didn't ask for this email, you can ignore it.`,
    ],
    action: { label: "Sign in and start", url },
    why: "You get this email because you asked for a sign-in link.",
  });
}
