import { AccessToken } from "livekit-server-sdk";
import { baseURL } from "./endpoint";
import type { AiClient } from "@/lib/ai-client";

export type Keys = { apiKey: string; apiSecret: string };
type Model = "openai/gpt-6-luna" | "openai/gpt-6.3-astra" | "openai/gpt-6.2-sol";
export function typedSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(typedSchema);
  if (!schema || typeof schema !== "object") return schema;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === "const" || key === "enum") out[key] = value;
    else if (key === "properties" && value && typeof value === "object")
      out[key] = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, typedSchema(v)]));
    else out[key] = typedSchema(value);
  }
  if (out.type === undefined) {
    const values = "const" in out ? [out.const] : Array.isArray(out.enum) ? out.enum : [];
    const kinds = new Set(values.map((v) => (v === null ? "null" : Number.isInteger(v) ? "integer" : typeof v)));
    if (values.length > 0 && kinds.size === 1) {
      const kind = [...kinds][0];
      if (["string", "integer", "number", "boolean", "null"].includes(kind)) out.type = kind;
    }
  }
  return out;
}

export async function completions(
  keys: Keys,
  model: Model,
  messages: { role: string; content: string }[],
  signal: AbortSignal,
  onText: (text: string) => void,
  format?: { name: string; schema: unknown },
) {
  const token = new AccessToken(keys.apiKey, keys.apiSecret, { identity: "maya-lab", ttl: 300 });
  token.addInferenceGrant({ perform: true });
  const response = await fetch(baseURL + "/chat/completions", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(24000)]),
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + (await token.toJwt()) },
    body: JSON.stringify({
      model,
      messages,
      stream: true,
      reasoning_effort: "low",
      max_completion_tokens: model === "openai/gpt-6.2-sol" ? 320 : 1800,
      ...(format ? { response_format: { type: "json_schema", json_schema: { ...format, strict: true } } } : {}),
    }),
  });
  if (!response.ok || !response.body) throw Error("LiveKit model request failed (" + response.status + ")");
  let pending = "",
    text = "";
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    pending += chunk;
    const lines = pending.split("\n");
    pending = lines.pop()!;
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const value = line.slice(5).trim();
      if (value === "[DONE]") {
        if (!text.trim()) throw Error("Empty model reply");
        return text;
      }
      const part = JSON.parse(value);
      if (part.error) throw Error("LiveKit inference error");
      const delta = part.choices?.[0]?.delta?.content;
      if (typeof delta === "string") onText((text += delta));
    }
  }
  throw Error("Incomplete model reply");
}

export function checkedClient(keys: Keys, model: Model, lifetime: AbortSignal): AiClient {
  return {
    model,
    async json(request, signal) {
      const content = request.content
        .map((part) => {
          if (part.type !== "text") throw Error("Text only");
          return part.text;
        })
        .join("");
      const json = await completions(
        keys,
        model,
        [
          { role: "system", content: request.system },
          { role: "user", content },
        ],
        AbortSignal.any([lifetime, signal]),
        (text) => request.onText?.(text),
        { name: request.name, schema: typedSchema(request.schema) },
      );
      return JSON.parse(json);
    },
  };
}
