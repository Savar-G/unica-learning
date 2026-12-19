export type ConsentChoice = "granted" | "denied";
export type ConsentState = ConsentChoice | "unset";

export const ACTIVITY_CONSENT_COOKIE = "unica_activity_consent";
export const CONSENT_KEY = "unica.consent.v1";
export const CONSENT_CHANGE_EVENT = "unica:consent";
export const CONSENT_OPEN_EVENT = "unica:consent-open";

// External (Next.js / bundlers): store singleton on globalThis because chunking can load duplicate module copies in one runtime.
type Fallback = { memory: ConsentChoice | null; persisted: boolean };
const holder = globalThis as typeof globalThis & { __unicaConsent?: Fallback };
const fallback = (holder.__unicaConsent ??= { memory: null, persisted: true });

function parse(raw: string | null): ConsentChoice | null {
  if (!raw) return null;
  try {
    const value = (JSON.parse(raw) as { v?: unknown; analytics?: unknown } | null) ?? {};
    if (value.v === 1 && (value.analytics === "granted" || value.analytics === "denied")) return value.analytics;
  } catch {}
  return null;
}

export function getConsent(): ConsentState {
  if (typeof window === "undefined") return "unset";
  if (!fallback.persisted && fallback.memory) return fallback.memory;
  try {
    const raw = window.localStorage.getItem(CONSENT_KEY);
    const stored = parse(raw);
    if (stored) return stored;
    if (raw === null && !fallback.persisted && fallback.memory) return fallback.memory;
    return "unset";
  } catch {
    return fallback.memory ?? "unset";
  }
}

export function isConsentPersisted(): boolean {
  return fallback.persisted;
}

export function syncActivityCookie(choice: ConsentChoice): void {
  document.cookie = `${ACTIVITY_CONSENT_COOKIE}=${choice}; Path=/; SameSite=Strict${window.location.protocol === "https:" ? "; Secure" : ""}`;
}

export function setConsent(choice: ConsentChoice): void {
  if (typeof window === "undefined") return;
  fallback.memory = choice;
  try { syncActivityCookie(choice); } catch { }
  try {
    window.localStorage.setItem(CONSENT_KEY, JSON.stringify({ v: 1, analytics: choice, at: Date.now() }));
    fallback.persisted = true;
  } catch {
    fallback.persisted = false;
  }
  window.dispatchEvent(new Event(CONSENT_CHANGE_EVENT));
}

export function subscribeConsent(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === CONSENT_KEY) onChange();
  };
  window.addEventListener(CONSENT_CHANGE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CONSENT_CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function openConsentSettings(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(CONSENT_OPEN_EVENT));
}
