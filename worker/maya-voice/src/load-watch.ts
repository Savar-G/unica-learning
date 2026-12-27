import { liveReader } from "@/lib/maya-live-ai";
import type { LiveService } from "./live-service";

const NEW_WORDS_MS = 800;

export interface Open { from: number; to: number | null }
export interface Piece { at: number; text: string; apart: boolean }
export interface Check { child: string; at: number; done: number | null; ok: boolean }
export interface Seen { open: Open[]; pieces: Piece[]; checks: Check[]; errors: { at: number; retried: boolean }[] }

type Checks = LiveService["checks"];

function childOf(request: Parameters<Checks["json"]>[0]): string | null {
  const [first] = request.content;
  if (request.name !== "maya_live_read" || first?.type !== "text") return null;
  const { child } = JSON.parse(first.text) as { child?: unknown };
  return typeof child === "string" ? child : null;
}

async function answers(raw: unknown, model: string, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return false;
  return liveReader({ model, json: async () => raw }).read({ child: "", before: null, earlier: [] }, signal).then(() => true, () => false);
}

export function watched(service: LiveService, now: () => number = Date.now): { service: LiveService; seen: Seen } {
  const seen: Seen = { open: [], pieces: [], checks: [], errors: [] };
  const shut = () => { const last = seen.open.at(-1); if (last) last.to ??= now(); };
  const voice: LiveService["voice"] = (name) => {
    const model = service.voice(name);
    const openSession = model.session.bind(model);
    model.session = () => {
      const duplex = openSession();
      const line = duplex as unknown as { sessionStarted: boolean };
      let fresh = true;
      let heardTo: number | null = null;
      duplex.on("openai_server_event_received", (event) => {
        const { type, delta, start_ms, end_ms } = event as { type: string; delta?: string; start_ms?: number | null; end_ms?: number | null };
        if (type === "session.started") {
          shut();
          seen.open.push({ from: now(), to: null });
          fresh = true;
        }
        if (type === "session.closed") shut();
        if (type !== "session.input_transcript.delta" || !delta) return;
        const at = now();
        const paused = heardTo !== null && start_ms != null && start_ms - heardTo > NEW_WORDS_MS;
        seen.pieces.push({ at, text: delta, apart: fresh || paused || /^\p{Lu}/u.test(delta) || at - (seen.pieces.at(-1)?.at ?? at) > NEW_WORDS_MS });
        fresh = false;
        heardTo = end_ms ?? null;
      });
      duplex.on("error", (event) => {
        seen.errors.push({ at: now(), retried: event.recoverable === true });
        if (!line.sessionStarted) shut();
      });
      const close = duplex.close.bind(duplex);
      duplex.close = async () => { try { await close(); } finally { shut(); } };
      return duplex;
    };
    return model;
  };
  const checks: Checks = {
    ...service.checks,
    async json(request, signal) {
      const child = childOf(request);
      if (child === null) return service.checks.json(request, signal);
      const check: Check = { child, at: now(), done: null, ok: false };
      seen.checks.push(check);
      const raw = await service.checks.json(request, signal);
      const at = now();
      if (await answers(raw, service.checks.model, signal)) Object.assign(check, { done: at, ok: true });
      return raw;
    },
  };
  return { service: { ...service, voice, checks }, seen };
}
