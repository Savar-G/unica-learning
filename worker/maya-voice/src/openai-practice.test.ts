import { once } from "node:events";
import type { IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { initializeLogger, type tts } from "@livekit/agents";
import { describe, expect, it, vi } from "vitest";
import { WebSocketServer } from "ws";
import { liveReader } from "@/lib/maya-live-ai";
import { liveVoice } from "./live-mouth";
import { creditsLeft, openaiPractice, practiceOn } from "./openai-practice";

const answering = (body: unknown, status = 200) => vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status }));
const refusing = (code: string, status = 429) => creditsLeft("sk-test", answering({ error: { code, type: "insufficient_quota" } }, status));

describe("practice calls on the OpenAI credits", () => {
  it("opens the voice line straight to OpenAI with its own key and model name", async () => {
    initializeLogger({ pretty: false, level: "silent" });
    const server = new WebSocketServer({ port: 0 });
    await once(server, "listening");
    const opened = new Promise<{ request: IncomingMessage; start: { type: string; session: Record<string, unknown> } }>((done) => {
      server.on("connection", (ws, request) => ws.on("message", (raw) => {
        const event = JSON.parse(String(raw));
        if (event.type === "session.start") { done({ request, start: event }); ws.send(JSON.stringify({ type: "session.started", session: { id: "s1" } })); }
        if (event.type === "session.close") ws.send(JSON.stringify({ type: "session.closed" }));
      }));
    });
    const service = openaiPractice("sk-test", { baseURL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1` });
    const parts = liveVoice({ model: service.voice("marin"), instructions: "Listen.", tts: {} as tts.TTS });
    const duplex = (parts.model as unknown as { session(): { close(): Promise<void>; _configured: { set(): void } } }).session();
    duplex._configured.set();
    const { request, start } = await opened;
    expect(request.url).toBe("/v1/live/sessions");
    expect(request.headers.authorization).toBe("Bearer sk-test");
    expect(start.session).toMatchObject({ model: "gpt-live-1.1", speech_eagerness: "high", delegation: { type: "client" }, audio: { output: { voice: "marin" } } });
    await duplex.close();
    server.close();
  });

  it("sends the checks to OpenAI too", async () => {
    const send = answering({ choices: [{ message: { content: JSON.stringify({ safety: "none", unsafe_request: false, leaving: false, helped: false }) } }] });
    await liveReader(openaiPractice("sk-test", { send }).checks).read({ child: "I got 56", before: null, earlier: [] }, AbortSignal.timeout(1000));
    const [url, init] = send.mock.calls[0];
    expect(url).toBe("https://api.openai.com/v1/chat/completions");
    expect(new Headers(init!.headers).get("authorization")).toBe("Bearer sk-test");
    expect(JSON.parse(String(init!.body)).model).toBe("gpt-6-luna");
  });

  it("knows used-up credits from every other refusal", async () => {
    expect(await creditsLeft("sk-test", answering({}))).toBe(true);
    expect(await refusing("credit_balance_exhausted")).toBe(false);
    await expect(refusing("rate_limit_exceeded")).rejects.toThrow("429 (rate_limit_exceeded)");
    await expect(refusing("insufficient_quota")).rejects.toThrow("429 (insufficient_quota)");
    await expect(refusing("project_spend_limit_exceeded")).rejects.toThrow("project_spend_limit_exceeded");
    await expect(refusing("invalid_api_key", 401)).rejects.toThrow("401 (invalid_api_key)");
  });

  it("moves to LiveKit credits only when that was allowed", async () => {
    const left = (yes: boolean) => vi.fn(async () => yes);
    expect(await practiceOn({ openai: true, livekitCredits: true }, left(true))).toBe("openai");
    expect(await practiceOn({ openai: true, livekitCredits: true }, left(false))).toBe("livekit");
    await expect(practiceOn({ openai: true, livekitCredits: false }, left(false))).rejects.toThrow("used up");
    const unasked = left(true);
    expect(await practiceOn({ openai: false, livekitCredits: true }, unasked)).toBe("livekit");
    expect(unasked).not.toHaveBeenCalled();
    await expect(practiceOn({ openai: false, livekitCredits: false }, unasked)).rejects.toThrow("spends credits");
  });
});
