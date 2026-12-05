// The Referrer-Policy of pages whose address can hold an id or a token (D-126), for next.config.ts headers(). Pure, so
// tests read the same list Next serves.

/** Pages that send only the origin as the referrer: a Stripe session, a report id, a sign-in or unsubscribe token. */
export const ORIGIN_ONLY_PAGES: readonly string[] = ["/thank-you", "/account/:path*", "/auth/:path*", "/sign-in/:path*", "/unsubscribe"];

/**
 * Pages that send no referrer at all: the v2 placement test, whose resume link holds the attempt token until the page
 * moves it out of the address (/start/resume?attempt=…&token=…, UNI-321). `/start` itself (the parent's sign-up) is not one.
 */
export const NO_REFERRER_PAGES: readonly string[] = ["/start/:path+"];

/**
 * Pages that post to an Origin-checked route and must keep a real `Origin`: under no-referrer a browser sends
 * `Origin: null` on every POST, even to its own site, while same-origin keeps the origin on a same-origin post and
 * sends no referrer to another site. /start/save's address holds no token (it rides in the fragment, UNI-345). Listed
 * after the no-referrer pages: the last matching source wins.
 */
export const SAME_ORIGIN_PAGES: readonly string[] = ["/start/save"];

export function referrerHeaders(): { source: string; headers: { key: string; value: string }[] }[] {
  return [
    ...ORIGIN_ONLY_PAGES.map((source) => ({ source, headers: [{ key: "Referrer-Policy", value: "strict-origin" }] })),
    ...NO_REFERRER_PAGES.map((source) => ({ source, headers: [{ key: "Referrer-Policy", value: "no-referrer" }] })),
    ...SAME_ORIGIN_PAGES.map((source) => ({ source, headers: [{ key: "Referrer-Policy", value: "same-origin" }] })),
  ];
}

/** Whether a path matches one of these sources: a fixed path, or a prefix with `:path*` (zero or more segments) or `:path+` (one or more). */
export function sourceMatches(source: string, path: string): boolean {
  const clean = path.replace(/[?#].*$/, "");
  const wild = /\/:path([*+])$/.exec(source);
  if (!wild) return clean === source;
  const base = source.slice(0, wild.index);
  if (clean === base) return wild[1] === "*";
  return clean.startsWith(`${base}/`) && clean.length > base.length + 1;
}

/** The Referrer-Policy a path gets, or null when it keeps the browser's default. The last matching source wins, as in Next. */
export function referrerPolicyFor(path: string): string | null {
  let policy: string | null = null;
  for (const { source, headers } of referrerHeaders()) if (sourceMatches(source, path)) policy = headers[0].value;
  return policy;
}
