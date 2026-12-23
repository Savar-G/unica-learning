// External (OpenAI API): a ChatGPT plan's free credits work only with a direct key, and that account keeps what it hears for up to 30 days, so it may only hear made-up children. packaging.test.ts keeps this file out of the worker that families reach. When the credits are used up OpenAI answers 429 with credit_balance_exhausted.
import { GPTLiveModel } from "@livekit/agents/llm/openai_realtime/gpt_live_model";
import { LIVE_MODEL } from "@/lib/maya-live";
import { chatClient, LIVE_CHECK_MODEL, type ChatService } from "@/lib/maya-live-ai";
import type { LiveService } from "./live-service";

const OPENAI = "https://api.openai.com/v1";
const USED_UP = new Set(["credit_balance_exhausted", "insufficient_quota"]);
const ownName = (model: string) => model.replace(/^openai\//, "");

export function openaiPractice(apiKey: string, options: { baseURL?: string; send?: typeof fetch } = {}): LiveService {
  const { baseURL = OPENAI, send = fetch } = options;
  const chat: ChatService = { url: `${baseURL}/chat/completions`, token: () => apiKey, modelName: ownName };
  return {
    voice: (name) => new GPTLiveModel({ apiKey, baseURL, model: ownName(LIVE_MODEL), voice: name, delegation: "client" }),
    checks: chatClient(chat, LIVE_CHECK_MODEL, send),
    math: chatClient(chat, LIVE_CHECK_MODEL, send, "medium"),
  };
}

export async function creditsLeft(apiKey: string, options: { baseURL?: string; send?: typeof fetch } = {}): Promise<boolean> {
  const { baseURL = OPENAI, send = fetch } = options;
  const response = await send(`${baseURL}/chat/completions`, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(20_000),
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model: ownName(LIVE_CHECK_MODEL), messages: [{ role: "user", content: "Say ok." }], reasoning_effort: "low", max_completion_tokens: 200 }),
  });
  if (response.ok) return true;
  const { error } = await response.json().catch(() => ({})) as { error?: { code?: string; type?: string } };
  if (response.status === 429 && USED_UP.has(error?.code ?? error?.type ?? "")) return false;
  throw new Error(`OpenAI answered ${response.status}${error?.code ? ` (${error.code})` : ""}.`);
}

export type PracticeOn = "openai" | "livekit";

export async function practiceOn(asked: { openai: boolean; livekitCredits: boolean }, left: () => Promise<boolean>): Promise<PracticeOn> {
  if (asked.openai && await left()) return "openai";
  if (asked.livekitCredits) return "livekit";
  throw new Error(asked.openai
    ? "The OpenAI credits are used up. To practise on LiveKit credits instead, check that balance and add --credits-checked."
    : "A rehearsal spends credits. Pass --openai for the OpenAI credits, or check the LiveKit balance and pass --credits-checked.");
}
