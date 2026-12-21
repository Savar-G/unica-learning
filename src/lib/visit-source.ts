export const SOURCE_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "ref", "gclid", "fbclid"] as const;
export const SOURCE_STORAGE_KEY = "unica:source";
export const VISIT_STORAGE_KEY = "unica:visit";
const FLYER_SOURCE = "flyer";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function sourceTags(search: string): Record<string, string> {
  const qs = new URLSearchParams(search);
  const tags: Record<string, string> = {};
  for (const k of SOURCE_KEYS) {
    const v = qs.get(k);
    if (v) tags[k] = v;
  }
  return tags;
}

export function storedTags(raw: string | null): Record<string, string> {
  if (!raw) return {};
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return {}; }
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const tags: Record<string, string> = {};
  for (const k of SOURCE_KEYS) {
    const t = (v as Record<string, unknown>)[k];
    if (typeof t === "string" && t) tags[k] = t;
  }
  return tags;
}

export function visitSource({ search, referrer, stored, visitId = null }: { search: string; referrer: string; stored: string | null; visitId?: string | null }): Record<string, string> {
  const here = sourceTags(search);
  const tags = Object.keys(here).length ? here : storedTags(stored);
  return { ...(referrer ? { referrer } : {}), ...tags, ...(visitId && UUID.test(visitId) ? { visit_id: visitId.toLowerCase() } : {}) };
}

export function signupSourceLabel(source: Record<string, string> | null): string | null {
  if (source?.utm_source) return source.utm_source;
  if (!source?.referrer) return null;
  try {
    return new URL(source.referrer).hostname.replace(/^www\./, "");
  } catch {
    return source.referrer;
  }
}

export function assistantSource(source: string) {
  switch (source) {
    case "chatgpt.com": case "chat.openai.com": case "chatgpt": return "chatgpt";
    case "perplexity.ai": case "perplexity": return "perplexity";
    case "claude.ai": case "claude": return "claude";
    case "gemini.google.com": case "gemini": return "gemini";
    case "copilot.microsoft.com": case "copilot": return "copilot";
    default: return null;
  }
}

export function isAdVisit(tags: Record<string, string>): boolean {
  const source = tags.utm_source?.trim().toLowerCase();
  return Boolean((source && source !== FLYER_SOURCE && !assistantSource(source)) || tags.gclid || tags.fbclid);
}

export interface AdVisitPost {
  visitId: string;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  has_gclid: boolean;
  has_fbclid: boolean;
}

export interface TabStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function keepVisit({ search, store, newId, send }: { search: string; store: TabStore; newId: () => string | null; send: (visit: AdVisitPost) => void }): void {
  const here = sourceTags(search);
  if (!Object.keys(here).length) return;
  try {
    if (Object.keys(storedTags(store.getItem(SOURCE_STORAGE_KEY))).length) return;
    store.setItem(SOURCE_STORAGE_KEY, JSON.stringify(here));
  } catch {
    return;
  }
  if (!isAdVisit(here)) return;
  let visitId: string | null;
  try {
    if (store.getItem(VISIT_STORAGE_KEY)) return;
    visitId = newId();
    if (!visitId || !UUID.test(visitId)) return;
    store.setItem(VISIT_STORAGE_KEY, visitId);
    if (store.getItem(VISIT_STORAGE_KEY) !== visitId) return;
  } catch {
    return;
  }
  const utm = Object.fromEntries((["utm_source", "utm_medium", "utm_campaign", "utm_content"] as const).flatMap((k) => (here[k] ? [[k, here[k]]] : [])));
  send({ visitId, ...utm, has_gclid: Boolean(here.gclid), has_fbclid: Boolean(here.fbclid) });
}

export function startHref(search: URLSearchParams | string): string {
  const query = new URLSearchParams(sourceTags(new URLSearchParams(search).toString())).toString();
  return query ? `/start?${query}` : "/start";
}
