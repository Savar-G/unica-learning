// The Braintrust REST transport for Maya's traces (docs/maya-braintrust.md). fetch only: no SDK, no framework import,
// so the voice worker can bundle it. Endpoints (Braintrust API reference, read 2026-12-08):
//   POST /v1/project                          {name}               get or create the project; the answer's `id`
//   POST /v1/project_logs/{project_id}/insert {events}             the call traces
//   POST /v1/experiment                       {project_id, name}   get or create an experiment; the answer's `id`
//   POST /v1/experiment/{experiment_id}/insert {events}            the practice records
// Every request carries `Authorization: Bearer <key>`. An error names the step and the HTTP status, never the key.
import type { BraintrustEvent, BraintrustTarget, BraintrustTransport } from "@/lib/maya-braintrust";

export const BRAINTRUST_API_URL = "https://api.braintrust.dev";

export interface HttpTransportOptions {
  apiKey: string;
  /** The project name; the project is created on the first insert when it does not exist. */
  project: string;
  apiUrl?: string;
  fetch?: typeof fetch;
}

/** The transport over Braintrust's REST API. Ids are looked up once and kept; a failed lookup is tried again later. */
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
