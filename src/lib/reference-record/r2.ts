import { createHash, createHmac } from "node:crypto";
import { REFERENCE_BUCKET, type ReferenceStore } from "./import";
import { sha256Hex } from "./read-file";

export type ReferencePhotoStore = Pick<ReferenceStore, "objectSha256" | "uploadObject">;

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  endpoint: string;
}

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

export function readR2Config(env: Record<string, string | undefined>): R2Config | null {
  const accountId = env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = env.R2_SECRET_ACCESS_KEY?.trim();
  if (!accountId || !accessKeyId || !secretAccessKey) return null;
  const bucket = env.R2_BUCKET?.trim() || REFERENCE_BUCKET;
  const endpoint = (env.R2_ENDPOINT?.trim() || `https://${accountId}.r2.cloudflarestorage.com`).replace(/\/+$/, "");
  return { accountId, accessKeyId, secretAccessKey, bucket, endpoint };
}

function hmac(key: string | Buffer, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

function sha256Text(data: string): string {
  return createHash("sha256").update(data, "utf8").digest("hex");
}

function encodeRfc3986(segment: string): string {
  return encodeURIComponent(segment).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function encodeObjectPath(bucket: string, key: string): string {
  const parts = key.replace(/^\/+/, "").split("/").map(encodeRfc3986);
  return `/${encodeRfc3986(bucket)}/${parts.join("/")}`;
}

function amzDateStrings(date: Date): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return { amzDate: iso, dateStamp: iso.slice(0, 8) };
}

function signR2Request(args: {
  method: "HEAD" | "GET" | "PUT";
  url: URL;
  headers: Record<string, string>;
  payloadHash: string;
  config: R2Config;
  now: Date;
}): Record<string, string> {
  const { amzDate, dateStamp } = amzDateStrings(args.now);
  const region = "auto";
  const service = "s3";
  const allHeaders: Record<string, string> = {
    host: args.url.host,
    "x-amz-content-sha256": args.payloadHash,
    "x-amz-date": amzDate,
  };
  for (const [k, v] of Object.entries(args.headers)) {
    allHeaders[k.toLowerCase()] = v.trim();
  }
  const signedKeys = Object.keys(allHeaders).sort();
  const canonicalHeaders = signedKeys.map((k) => `${k}:${allHeaders[k]}\n`).join("");
  const signedHeaders = signedKeys.join(";");
  const canonicalRequest = [
    args.method,
    args.url.pathname,
    args.url.searchParams.toString(),
    canonicalHeaders,
    signedHeaders,
    args.payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, credentialScope, sha256Text(canonicalRequest)].join("\n");
  const kDate = hmac(`AWS4${args.config.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, "aws4_request");
  const signature = hmac(kSigning, stringToSign).toString("hex");

  const out: Record<string, string> = {
    "x-amz-content-sha256": args.payloadHash,
    "x-amz-date": amzDate,
    Authorization: `AWS4-HMAC-SHA256 Credential=${args.config.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
  for (const [k, v] of Object.entries(args.headers)) {
    out[k] = v;
  }
  return out;
}

/** The longest a photo link made for the admin tool stays valid (UNI-271): five minutes. */
export const PHOTO_LINK_SECONDS = 300;

/**
 * A short-lived GET link to one private photo (UNI-271): a SigV4 query-string signature that signs only the host, so a
 * browser can open it with no header. The admin tool makes it on the server, after the admin check, for the photos a
 * sheet cites; it never leaves R2 open and it expires after `seconds` (at most PHOTO_LINK_SECONDS).
 */
export function presignR2Get(config: R2Config, path: string, opts: { now?: Date; seconds?: number } = {}): string {
  const seconds = Math.min(PHOTO_LINK_SECONDS, Math.max(1, Math.floor(opts.seconds ?? PHOTO_LINK_SECONDS)));
  const url = new URL(`${config.endpoint}${encodeObjectPath(config.bucket, path)}`);
  const { amzDate, dateStamp } = amzDateStrings(opts.now ?? new Date());
  const credentialScope = `${dateStamp}/auto/s3/aws4_request`;
  const query: [string, string][] = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", `${config.accessKeyId}/${credentialScope}`],
    ["X-Amz-Date", amzDate],
    ["X-Amz-Expires", String(seconds)],
    ["X-Amz-SignedHeaders", "host"],
  ];
  const canonicalQuery = query
    .map(([k, v]) => [encodeRfc3986(k), encodeRfc3986(v)] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  const canonicalRequest = ["GET", url.pathname, canonicalQuery, `host:${url.host}\n`, "host", "UNSIGNED-PAYLOAD"].join("\n");
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, credentialScope, sha256Text(canonicalRequest)].join("\n");
  const kSigning = hmac(hmac(hmac(hmac(`AWS4${config.secretAccessKey}`, dateStamp), "auto"), "s3"), "aws4_request");
  const signature = hmac(kSigning, stringToSign).toString("hex");
  return `${url.origin}${url.pathname}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

/**
 * Cloudflare R2 (S3-compatible) photo storage for curriculum reference pages.
 * Stores each photo's SHA-256 in `x-amz-meta-sha256` on upload so existence and
 * integrity checks use a zero-body HEAD request instead of re-downloading bytes.
 * Never overwrites an existing object (`If-None-Match: *`).
 */
export function createR2PhotoStore(
  config: R2Config,
  opts: { fetch?: typeof fetch; now?: () => Date } = {},
): ReferencePhotoStore {
  const fetchImpl = opts.fetch ?? fetch;
  const now = opts.now ?? (() => new Date());

  const objectUrl = (path: string): URL => new URL(`${config.endpoint}${encodeObjectPath(config.bucket, path)}`);

  return {
    async objectSha256(path: string): Promise<string | null> {
      const url = objectUrl(path);
      const headRes = await fetchImpl(url, {
        method: "HEAD",
        headers: signR2Request({ method: "HEAD", url, headers: {}, payloadHash: EMPTY_SHA256, config, now: now() }),
      });
      if (headRes.status === 404) return null;
      if (!headRes.ok) {
        throw new Error(`Failed checking R2 object at ${path}: HTTP ${headRes.status}`);
      }
      const metaSha = headRes.headers.get("x-amz-meta-sha256")?.trim().toLowerCase() ?? "";
      if (SHA256_HEX_RE.test(metaSha)) return metaSha;

      // Fallback for objects uploaded without x-amz-meta-sha256 metadata.
      const getRes = await fetchImpl(url, {
        method: "GET",
        headers: signR2Request({ method: "GET", url, headers: {}, payloadHash: EMPTY_SHA256, config, now: now() }),
      });
      if (getRes.status === 404) return null;
      if (!getRes.ok) {
        throw new Error(`Failed downloading R2 object ${path}: HTTP ${getRes.status}`);
      }
      const bytes = new Uint8Array(await getRes.arrayBuffer());
      return sha256Hex(bytes);
    },

    async uploadObject(path: string, bytes: Uint8Array, contentType: string): Promise<void> {
      const url = objectUrl(path);
      const digest = sha256Hex(bytes);
      const headers = signR2Request({
        method: "PUT",
        url,
        headers: {
          "content-type": contentType,
          "if-none-match": "*",
          "x-amz-meta-sha256": digest,
        },
        payloadHash: digest,
        config,
        now: now(),
      });
      const res = await fetchImpl(url, {
        method: "PUT",
        headers,
        body: Buffer.from(bytes),
      });
      if (res.status === 412) {
        throw new Error(`Failed uploading ${path}: object already exists in R2`);
      }
      if (!res.ok) {
        const detail = (await res.text().catch(() => "")).slice(0, 200);
        throw new Error(`Failed uploading ${path} to R2: HTTP ${res.status}${detail ? ` ${detail}` : ""}`);
      }
    },
  };
}

export function createDisabledPhotoStore(reason: string): ReferencePhotoStore {
  return {
    async objectSha256(): Promise<string | null> {
      throw new Error(reason);
    },
    async uploadObject(): Promise<void> {
      throw new Error(reason);
    },
  };
}
