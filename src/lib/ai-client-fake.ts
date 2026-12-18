import type { AiClient, AiJsonRequest } from "@/lib/ai-client";

export function fakeAiClient({
  model = "fake",
  answer,
}: {
  model?: string;
  answer: (request: AiJsonRequest) => unknown;
}): AiClient & { requests: AiJsonRequest[] } {
  const requests: AiJsonRequest[] = [];
  return {
    model,
    requests,
    json: async (request) => {
      requests.push(request);
      return answer(request);
    },
  };
}
