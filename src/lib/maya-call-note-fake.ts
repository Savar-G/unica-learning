import type { AiClient, AiJsonRequest } from "@/lib/ai-client";
import { fakeAiClient } from "@/lib/ai-client-fake";

export const NOTE_FAKE_MODEL = "fake-note";

export function offeredIds(request: AiJsonRequest): string[] {
  const schema = request.schema as { properties?: { pick?: { enum?: unknown } } };
  const ids = schema.properties?.pick?.enum;
  return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : [];
}

function answer(request: AiJsonRequest, mode: "sure" | "unsure"): { pick: string } {
  if (mode === "unsure") return { pick: "{child} added 27 and 39 to get 66 all alone." };
  const ids = offeredIds(request);
  return { pick: ids[0] ?? "none" };
}

export function fakeNoteAi(mode: "sure" | "unsure" = "sure"): AiClient & { requests: AiJsonRequest[] } {
  return fakeAiClient({ model: NOTE_FAKE_MODEL, answer: (r) => answer(r, mode) });
}
