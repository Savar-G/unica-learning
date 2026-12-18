// External (@sentry/nextjs): built-in tunnel forwards visitor IP and Referer headers, so this tunnel strips them and scrubs replay URLs.
import { scrubUrl } from "@/lib/sentry-scrub";

const KEEP = ["content-type", "user-agent"];
// External (Vercel): Serverless Functions enforce a 4.5 MB request body limit.
export const MAX_ENVELOPE_BYTES = 4_000_000;
const MAX_ITEMS = 100;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function indexOfNewline(bytes: Uint8Array, from: number): number {
  for (let i = from; i < bytes.length; i++) if (bytes[i] === 10) return i;
  return -1;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

function scrubAddress(value: string): string {
  if (!/^(https?:\/\/|\/(?!\/))/i.test(value) || /\s/.test(value)) return value;
  return scrubUrl(value);
}

function walk(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return scrubAddress(value);
  if (depth > 64 || !value || typeof value !== "object") return value;
  if (Array.isArray(value)) { for (let i = 0; i < value.length; i++) value[i] = walk(value[i], depth + 1); return value; }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) record[key] = walk(record[key], depth + 1);
  return record;
}

function scrubItem(type: string, payload: Uint8Array): Uint8Array | null {
  if (type === "replay_event") {
    try { return encoder.encode(JSON.stringify(walk(JSON.parse(decoder.decode(payload))))); } catch { return null; }
  }
  if (type === "replay_recording") {
    const cut = indexOfNewline(payload, 0);
    if (cut < 0) return null;
    try {
      const recording = walk(JSON.parse(decoder.decode(payload.subarray(cut + 1))));
      return concat([payload.subarray(0, cut + 1), encoder.encode(JSON.stringify(recording))]);
    } catch { return null; }
  }
  return payload;
}

export function scrubEnvelope(bytes: Uint8Array): Uint8Array | null {
  const headerEnd = indexOfNewline(bytes, 0);
  if (headerEnd < 0) return null;
  const parts: Uint8Array[] = [bytes.subarray(0, headerEnd + 1)];
  let at = headerEnd + 1;
  let count = 0;
  while (at < bytes.length) {
    if (++count > MAX_ITEMS) return null;
    const itemHeaderEnd = indexOfNewline(bytes, at);
    const headerBytes = bytes.subarray(at, itemHeaderEnd < 0 ? bytes.length : itemHeaderEnd);
    if (!headerBytes.length) { at += 1; continue; }
    let header: { type?: unknown; length?: unknown };
    try { header = JSON.parse(decoder.decode(headerBytes)); } catch { return null; }
    if (itemHeaderEnd < 0) return null;
    const start = itemHeaderEnd + 1;
    let end: number;
    if (header.length !== undefined) {
      if (typeof header.length !== "number" || !Number.isSafeInteger(header.length) || header.length < 0) return null;
      end = start + header.length;
      if (end > bytes.length) return null;
    } else {
      const newline = indexOfNewline(bytes, start);
      end = newline < 0 ? bytes.length : newline;
    }
    const payload = scrubItem(typeof header.type === "string" ? header.type : "", bytes.subarray(start, end));
    if (end + 1 <= at) return null;
    at = end + 1;
    if (payload === null) continue;
    const nextHeader = typeof header.length === "number" ? { ...header, length: payload.length } : header;
    parts.push(encoder.encode(JSON.stringify(nextHeader) + "\n"), payload, encoder.encode("\n"));
  }
  return concat(parts);
}

export async function bareRequest(request: Request): Promise<Request | null> {
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.length > MAX_ENVELOPE_BYTES) return null;
  const clean = scrubEnvelope(body);
  if (!clean) return null;
  const headers = new Headers();
  for (const name of KEEP) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  headers.set("content-length", String(clean.length));
  return new Request(request.url, { method: "POST", headers, body: clean as BodyInit });
}
