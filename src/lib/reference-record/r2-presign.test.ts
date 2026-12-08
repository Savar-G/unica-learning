import { describe, expect, it } from "vitest";
import { PHOTO_LINK_SECONDS, presignR2Get, type R2Config } from "./r2";

// The short-lived photo links of the reference panel (UNI-271). Invented keys and paths only.

const config: R2Config = { accountId: "acct", accessKeyId: "INVENTEDKEY", secretAccessKey: "invented-secret", bucket: "curriculum-reference", endpoint: "https://acct.r2.cloudflarestorage.com" };
const now = new Date(Date.UTC(2026, 11, 8, 9, 30, 0));

describe("presignR2Get", () => {
  it("signs a GET of one object for five minutes at most, with the host as the only signed header", () => {
    const url = new URL(presignR2Get(config, "synth/Z/1a.jpg", { now }));
    expect(`${url.origin}${url.pathname}`).toBe("https://acct.r2.cloudflarestorage.com/curriculum-reference/synth/Z/1a.jpg");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      "X-Amz-Algorithm": "AWS4-HMAC-SHA256", "X-Amz-Credential": "INVENTEDKEY/20261208/auto/s3/aws4_request", "X-Amz-Date": "20261208T093000Z",
      "X-Amz-Expires": String(PHOTO_LINK_SECONDS), "X-Amz-SignedHeaders": "host", "X-Amz-Signature": expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(new URL(presignR2Get(config, "synth/Z/1a.jpg", { now, seconds: 86_400 })).searchParams.get("X-Amz-Expires")).toBe("300");
    expect(new URL(presignR2Get(config, "synth/Z/1a.jpg", { now, seconds: 60 })).searchParams.get("X-Amz-Expires")).toBe("60");
  });

  it("gives another signature for another object, time or secret, and never puts the secret in the link", () => {
    const signature = (link: string) => new URL(link).searchParams.get("X-Amz-Signature");
    const base = presignR2Get(config, "synth/Z/1a.jpg", { now });
    expect(signature(presignR2Get(config, "synth/Z/1a.jpg", { now }))).toBe(signature(base));
    expect(signature(presignR2Get(config, "synth/Z/2a.jpg", { now }))).not.toBe(signature(base));
    expect(signature(presignR2Get(config, "synth/Z/1a.jpg", { now: new Date(now.getTime() + 1000) }))).not.toBe(signature(base));
    expect(signature(presignR2Get({ ...config, secretAccessKey: "another" }, "synth/Z/1a.jpg", { now }))).not.toBe(signature(base));
    expect(base).not.toContain("invented-secret");
  });

  it("encodes each part of the path", () => {
    expect(new URL(presignR2Get(config, "synth/Z/page 1(a).jpg", { now })).pathname).toBe("/curriculum-reference/synth/Z/page%201%28a%29.jpg");
  });
});
