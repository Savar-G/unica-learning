import { inference } from "@livekit/agents";
import type { GPTLiveModel } from "@livekit/agents/llm/openai_realtime/gpt_live_model";
import { LIVE_MODEL } from "@/lib/maya-live";
import { liveClient, liveMathClient, type LiveKeys } from "@/lib/maya-live-ai";

type Checks = ReturnType<typeof liveClient>;

export interface LiveService {
  voice(name: string): GPTLiveModel;
  checks: Checks;
  math: Checks;
}

export const livekitService = (keys: LiveKeys & { baseURL?: string }): LiveService => ({
  voice: (name) => new inference.DuplexModel({ ...keys, model: LIVE_MODEL, voice: name, modelOptions: { delegation: "client" } }),
  checks: liveClient(keys),
  math: liveMathClient(keys),
});
