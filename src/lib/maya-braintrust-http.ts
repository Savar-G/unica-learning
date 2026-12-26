import type { BraintrustEvent, BraintrustTarget, BraintrustTransport } from "@/lib/maya-braintrust";

export const BRAINTRUST_API_URL = "https://api.braintrust.dev";

export interface HttpTransportOptions {
  apiKey: string;
  project: string;
  apiUrl?: string;
  fetch?: typeof fetch;
}

export function braintrustHttpTransport(options: HttpTransportOptions): BraintrustTransport {
  const base = (options.apiUrl ?? BRAINTRUST_API_URL).replace(/\/+$/, "");
  const send = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  let projectId: Promise<string> | null = null;
  const experiments = new Map<string, Promise<string>>();

  async function post(step: string, path: string, body: unknown, signal: AbortSignal): Promise<unknown> {
    const response = await send(`${base}${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${options.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    if (!response.ok) throw new Error(`braintrust ${step}: HTTP ${response.status}`);
    return response.json();
  }

  async function idOf(step: string, path: string, body: unknown, signal: AbortSignal): Promise<string> {
    const answer = await post(step, path, body, signal);
    const id = answer && typeof answer === "object" ? (answer as { id?: unknown }).id : undefined;
    if (typeof id !== "string" || !id) throw new Error(`braintrust ${step}: no id`);
    return id;
  }

  function project(signal: AbortSignal): Promise<string> {
    projectId ??= idOf("project", "/v1/project", { name: options.project }, signal);
    projectId.catch(() => { projectId = null; });
    return projectId;
  }

  function experiment(name: string, signal: AbortSignal): Promise<string> {
    let id = experiments.get(name);
    if (!id) {
      id = project(signal).then((p) => idOf("experiment", "/v1/experiment", { project_id: p, name }, signal));
      experiments.set(name, id);
      id.catch(() => { experiments.delete(name); });
    }
    return id;
  }

  return {
    async insert(target: BraintrustTarget, events: readonly BraintrustEvent[], signal: AbortSignal): Promise<void> {
      if (target.kind === "project_logs") {
        const id = await project(signal);
        await post("insert", `/v1/project_logs/${encodeURIComponent(id)}/insert`, { events }, signal);
      } else {
        const id = await experiment(target.name, signal);
        await post("insert", `/v1/experiment/${encodeURIComponent(id)}/insert`, { events }, signal);
      }
    },
  };
}
