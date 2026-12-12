// What Maya's Braintrust traces may hold (docs/maya-braintrust.md). Pure TypeScript with no framework import, so the
// voice worker can bundle it. Every value is cleaned before it is queued: secrets (configured values, API keys, bearer
// values, signed addresses, QR tokens), a parent's email, phone number and street address, raw audio and base64
// blobs, and the child's name (written as {name}). Child and parent ids are hidden too. Each string is cut to a byte
// limit after it is cleaned, so a cut never leaves part of a key, and each event has a total size cap.
import { hideName } from "@/lib/child-name-redaction";
import { scrubText, scrubUrl } from "@/lib/sentry-scrub";

export interface ScrubOptions {
  /** The child's name (and earlier names): each word becomes {name}. */
  childName?: string | readonly string[] | null;
  /** Configured secret values (the API keys this process holds), replaced whatever their shape. */
  secrets?: readonly string[];
  /** The most UTF-8 bytes of one string. */
  maxFieldBytes?: number;
}

export const MAX_FIELD_BYTES = 4_096;
/** The most UTF-8 bytes of one event, as JSON. */
export const MAX_EVENT_BYTES = 64_000;
const MAX_DEPTH = 6;
const MAX_ITEMS = 50;
const MAX_KEYS = 50;
const CUT = "[cut]";

// A data: address, or a long run of base64 (audio, images): never sent.
const DATA_URI = /data:[\w/+.-]+;base64,[A-Za-z0-9+/=]+/gi;
const BASE64_RUN = /[A-Za-z0-9+/]{200,}={0,2}/g;
const ADDRESS_URL = /https?:\/\/[^\s"'<>)]+/g;
// Phone numbers: international (+44 7700 900123), national with a leading 0 (07700 900123, (020) 7946 0958), and the
// North American ten digits ((555) 123-4567, 555-123-4567, 555 123 4567, 5551234567). A shorter run of digits stays:
// a child's answer is a number.
const PHONE = /\+\d[\d\s().-]{7,}\d|\(?\b0\d{2,4}\)?[\s.-]?\d{3,4}[\s.-]?\d{3,4}\b|\(\d{3}\)\s?\d{3}[\s.-]?\d{4}\b|\b\d{3}[\s.-]\d{3}[\s.-]\d{4}\b|\b\d{10}\b/g;
// A street address: a number, one to three name words, and a street word, in any case ("12 oak tree road"). A word
// problem stays ("5 cars on the road", "5 cars in the park"): a name word is never a small word such as "the" or "on".
// Street words that are also everyday words (way, close, place, drive) count only when written with a capital.
const NAME_WORD = "(?!(?:the|a|an|on|in|at|to|of|by|up|down|along|across|from|into|onto|over|near|and|or|is|are|was|were|has|have|had|her|his|their|my|your)\\b)[a-z][a-z'-]*";
const STREET = new RegExp(`\\b\\d{1,5}[a-z]?\\s+(?:${NAME_WORD}\\s+){1,3}(?:street|road|avenue|lane|boulevard|crescent|terrace|rd|ave|blvd)\\b\\.?`, "gi");
const STREET_NAMED = /\b\d{1,5}[a-z]?\s+(?:[A-Z][A-Za-z'-]*\s+){1,3}(?:Street|St|Road|Rd|Avenue|Ave|Lane|Ln|Drive|Dr|Close|Way|Court|Ct|Place|Pl|Boulevard|Blvd|Crescent|Terrace|Gardens|Grove|Square|Sq)\b\.?/g;
const POSTCODE = /\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/g;
const QUERY_SECRET = /\b(?:api[_-]?key|access[_-]?token|token|secret|signature|sig|x-amz-signature|password)=[^\s&"'<>]+/gi;

// Keys whose value never goes, whatever it holds (a string, a number, a flag). Under an object or array the walk goes on.
const SECRET_KEY = /api[_-]?key|secret|password|authorization|cookie|bearer|signature|^token$|_token$|qr[_-]?token|credential/i;
const AUDIO_KEY = /audio|pcm|wav|mp3|opus|base64|blob|image|photo/i;
const PII_KEY = /email|phone|street|postcode|zip[_-]?code|^address$|home[_-]?address|parent[_-]?name|(child|parent)[_-]?id$/i;

const encoder = new TextEncoder();
const byteLength = (s: string) => encoder.encode(s).length;

/** The text cut to at most `max` UTF-8 bytes (on a whole character), with a marker when cut. */
export function cutBytes(text: string, max: number): string {
  if (byteLength(text) <= max) return text;
  let out = "";
  let used = byteLength(CUT);
  for (const ch of text) {
    const size = byteLength(ch);
    if (used + size > max) break;
    out += ch;
    used += size;
  }
  return out + CUT;
}

/** One free text with every private value replaced. Does not cut. */
export function scrubTraceText(text: string, options: ScrubOptions = {}): string {
  let out = (options.secrets ?? []).reduce((t, v) => (v.trim().length >= 8 ? t.split(v.trim()).join("[secret]") : t), text);
  out = out.replace(DATA_URI, "[binary]").replace(BASE64_RUN, "[binary]");
  out = out.replace(QUERY_SECRET, (m) => `${m.slice(0, m.indexOf("="))}=[secret]`);
  // An address loses its query and hash (signed URLs), and a QR or sign-in token in its path (src/lib/url-tokens.ts).
  out = out.replace(ADDRESS_URL, (url) => scrubUrl(url));
  out = scrubText(out);
  out = out.replace(STREET_NAMED, "[address]").replace(STREET, "[address]").replace(POSTCODE, "[address]").replace(PHONE, "[phone]");
  const name = options.childName;
  if (name && (typeof name === "string" ? name.trim() : name.some((n) => n.trim()))) out = hideName(out, name, "{name}");
  return out;
}

/** Any JSON-like value with every string cleaned and cut, private keys emptied, and the depth and width capped. */
export function scrubTraceValue(value: unknown, options: ScrubOptions = {}, key = "", depth = 0): unknown {
  const max = options.maxFieldBytes ?? MAX_FIELD_BYTES;
  if (value === null || value === undefined) return value ?? null;
  const hidden = SECRET_KEY.test(key) ? "[secret]" : AUDIO_KEY.test(key) ? "[binary]" : PII_KEY.test(key) ? "[hidden]" : null;
  if (hidden && typeof value !== "object") return hidden;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value;
  if (typeof value === "string") return cutBytes(scrubTraceText(value, options), max);
  if (typeof value === "bigint") return Number(value);
  if (typeof value !== "object") return null;
  if (value instanceof Uint8Array || value instanceof ArrayBuffer) return "[binary]";
  if (depth >= MAX_DEPTH) return "[deep]";
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_ITEMS).map((v) => scrubTraceValue(v, options, key, depth + 1));
    return value.length > MAX_ITEMS ? [...items, `[${value.length - MAX_ITEMS} more]`] : items;
  }
  if (value instanceof Error) return cutBytes(scrubTraceText(value.message, options), max);
  const out: Record<string, unknown> = {};
  const entries = Object.entries(value as Record<string, unknown>);
  for (const [k, v] of entries.slice(0, MAX_KEYS)) out[k] = scrubTraceValue(v, options, k, depth + 1);
  if (entries.length > MAX_KEYS) out["[more]"] = entries.length - MAX_KEYS;
  return out;
}

/** The parts of an event that may be emptied to keep it under its cap, the largest content first. */
const SHEDDABLE = ["input", "output", "expected", "metadata", "error"] as const;

/**
 * The event under `maxBytes` as JSON: the content fields are replaced, one by one, by a short marker until it fits.
 * Ids, names, metrics, scores and tags stay. Returns a new object.
 */
export function capEvent<T extends Record<string, unknown>>(event: T, maxBytes = MAX_EVENT_BYTES): T {
  const out: Record<string, unknown> = { ...event };
  for (const field of SHEDDABLE) {
    if (byteLength(JSON.stringify(out)) <= maxBytes) break;
    if (out[field] !== undefined && out[field] !== null) out[field] = "[dropped: too large]";
  }
  return out as T;
}
