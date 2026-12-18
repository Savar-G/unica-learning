export function decodedRoute(value: string): string {
  let out = value.replace(/\\\//g, "/").replace(/\\/g, "/");
  for (let i = 0; i < 8; i++) { try { const next = decodeURIComponent(out); if (next === out) return out; out = next; } catch { return "/admin"; } }
  return /%[0-9a-f]{2}/i.test(out) ? "/admin" : out;
}
export function scanRoute(value: string): boolean { return /\/(?:account\/+scan|api\/+account\/+scans)(?=\/|[?#\s"']|$)/i.test(decodedRoute(value)); }
export function adminRoute(value: string): boolean { return /\/(?:api\/+)?admin(?=\/|[?#\s"']|$)/i.test(decodedRoute(value)); }
const QR_PAGE = /^(\/+tutor\/p\/)[^/]+/i;

export const CHILD_PAGES = /^\/+(?:account\/+(?:start|test|scan)|tutor|start\/+(?:test|resume))(?:\/|$)/i;

export function redactPathTokens(path: string): string {
  const decoded = decodedRoute(path);
  if (scanRoute(decoded)) return "/account/scan";
  if (adminRoute(decoded)) return "/admin";
  return QR_PAGE.test(decoded) ? decoded.replace(QR_PAGE, "$1token") : path;
}

export const CREDENTIAL_QUERY_KEYS: readonly string[] = ["token", "t"];
export const REDACTED = "redacted";

export function redactUrlTokens(url: string): string {
  try {
    const parsed = new URL(url);
    if (scanRoute(url) || adminRoute(url)) return parsed.origin + redactPathTokens(decodedRoute(url).replace(parsed.origin, ""));
    let changed = false;
    if (parsed.searchParams.has("referral")) { parsed.searchParams.delete("referral"); changed = true; }
    for (const key of [...new Set(parsed.searchParams.keys())]) {
      if (!CREDENTIAL_QUERY_KEYS.includes(key.toLowerCase()) || parsed.searchParams.getAll(key).every((v) => v === REDACTED)) continue;
      parsed.searchParams.set(key, REDACTED);
      changed = true;
    }
    const path = redactPathTokens(parsed.pathname);
    if (path !== parsed.pathname) { parsed.pathname = path; changed = true; }
    for (const [key, value] of [...parsed.searchParams.entries()]) {
      const clean = redactPathTokens(value);
      if (clean !== value) { parsed.searchParams.set(key, clean); changed = true; }
    }
    return changed ? parsed.toString() : url;
  } catch {
    return redactPathTokens(bareCredential(url) ? url.replace(/[?#].*$/, "") : url);
  }
}

function bareCredential(url: string): boolean {
  if (new RegExp(`[?&](?:${CREDENTIAL_QUERY_KEYS.join("|")})=`, "i").test(url)) return true;
  try {
    const parsed = new URL(url, "https://unicalearning.com");
    const keys = [...parsed.searchParams.keys(), ...new URLSearchParams(parsed.hash.replace(/^#[^?]*\??/, "")).keys()];
    return keys.some((key) => CREDENTIAL_QUERY_KEYS.includes(key.toLowerCase()));
  } catch {
    return /[?#]/.test(url);
  }
}

export function mayCarryQrToken(url: string): boolean {
  if (scanRoute(url) || adminRoute(url)) return true;
  let parsed: URL;
  try { parsed = new URL(url, "https://unicalearning.com"); } catch { return true; }
  const decode = (v: string) => { let d = v; for (let i = 0; i < 3; i += 1) { try { const n = decodeURIComponent(d); if (n === d) break; d = n; } catch { break; } } return d; };
  if (/^\/+tutor(\/|$)/i.test(decode(parsed.pathname)) || /^\/(?:account\/scan|api\/account\/scans)(\/|$)/i.test(decode(parsed.pathname))) return true;
  for (const value of parsed.searchParams.values()) if (/\/+tutor\/+p\//i.test(decode(value))) return true;
  return /\/+tutor\/+p\//i.test(decode(parsed.hash));
}
