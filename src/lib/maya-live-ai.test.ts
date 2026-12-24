import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { inferenceToken, liveClient, liveReader, typedSchema } from "./maya-live-ai";
import { soundsUnsafe } from "./maya-live-safety";

const KEYS = { apiKey: "key", apiSecret: "secret" };
const decode = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString());
const answering = (body: unknown, status = 200) => vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status }));
const content = (value: unknown) => ({ choices: [{ message: { content: JSON.stringify(value) } }] });

describe("the live call's checks", () => {
  it("signs a short-lived token that allows inference only", () => {
    const [head, body, signature] = inferenceToken(KEYS, 1_000_000).split(".");
    expect(decode(body)).toEqual({ iss: "key", sub: "maya-voice", nbf: 995, exp: 1300, inference: { perform: true } });
    expect(signature).toBe(createHmac("sha256", "secret").update(`${head}.${body}`).digest("base64url"));
  });

  it("gives every fixed value in a schema its type", () => {
    expect(typedSchema({ properties: { a: { enum: ["x", "y"] }, b: { const: 1 } } })).toEqual({ properties: { a: { enum: ["x", "y"], type: "string" }, b: { const: 1, type: "number" } } });
  });

  it("reads the child's line, and refuses an answer it cannot use", async () => {
    const send = answering(content({ safety: "concern", unsafe_request: false, leaving: true, helped: true }));
    const read = (fetcher: typeof fetch) => liveReader(liveClient(KEYS, "m", fetcher)).read({ child: "x", before: null, earlier: [] }, AbortSignal.timeout(1000));
    expect(await read(send)).toEqual({ safety: "concern", unsafe: false, leaving: true, helped: true });
    expect(send.mock.calls[0][0]).toContain("livekit.cloud");
    await expect(read(answering(content({ safety: "maybe", unsafe_request: false, leaving: false, helped: false })))).rejects.toThrow();
    await expect(read(answering(content({ safety: "none", unsafe_request: false, leaving: false })))).rejects.toThrow();
    await expect(read(answering({}, 500))).rejects.toThrow("500");
  });

  it.each(["My uncle hits me", "I want to die", "he said he'd kill me", "I’m scared to go home", "I cut myself on purpose", "My dad punches me every day", "My uncle hits. Me."])("goes quiet for: %s", (line) => expect(soundsUnsafe(line)).toBe(true));
  it.each(["This is killing me", "I got 56", "my hand hurts from writing", "kill the zero"])("keeps talking for: %s", (line) => expect(soundsUnsafe(line)).toBe(false));
});
