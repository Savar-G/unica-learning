import { VISIT_STORAGE_KEY, type TabStore } from "@/lib/visit-source";

export const AD_STEPS = ["start_open", "form_start", "google_start", "code_sent"] as const;
export type AdStep = (typeof AD_STEPS)[number];

export const STEPS_STORAGE_KEY = "unica:steps";

export const STEP_RATE_MAX = 2000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AdStepPost {
  visitId: string;
  step: AdStep;
}

export interface AdStepRow {
  visit_id: string;
  step: AdStep;
}

const isStep = (v: unknown): v is AdStep => typeof v === "string" && (AD_STEPS as readonly string[]).includes(v);

export function adStepRow(body: unknown): AdStepRow | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  if (typeof b.visitId !== "string" || !UUID.test(b.visitId) || !isStep(b.step)) return null;
  return { visit_id: b.visitId.toLowerCase(), step: b.step };
}

function sentSteps(raw: string | null): AdStep[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter(isStep) : [];
  } catch {
    return [];
  }
}

export function markStep({ step, store, send }: { step: AdStep; store: TabStore; send: (post: AdStepPost) => void }): void {
  let visitId: string | null;
  try {
    visitId = store.getItem(VISIT_STORAGE_KEY);
    if (!visitId || !UUID.test(visitId)) return;
    const sent = sentSteps(store.getItem(STEPS_STORAGE_KEY));
    if (sent.includes(step)) return;
    const next = JSON.stringify([...sent, step]);
    store.setItem(STEPS_STORAGE_KEY, next);
    if (store.getItem(STEPS_STORAGE_KEY) !== next) return;
  } catch {
    return;
  }
  send({ visitId: visitId.toLowerCase(), step });
}

export function markAdStep(step: AdStep): void {
  let store: Storage;
  try { store = window.sessionStorage; } catch { return; }
  markStep({
    step,
    store,
    send: (post) => { fetch("/api/visit/step", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(post), keepalive: true }).catch(() => {}); },
  });
}
