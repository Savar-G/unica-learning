export const ORIGIN_ONLY_PAGES: readonly string[] = ["/thank-you", "/account/:path*", "/auth/:path*", "/sign-in/:path*", "/unsubscribe"];

export const NO_REFERRER_PAGES: readonly string[] = ["/start/:path+"];

export function referrerHeaders(): { source: string; headers: { key: string; value: string }[] }[] {
  return [
    ...ORIGIN_ONLY_PAGES.map((source) => ({ source, headers: [{ key: "Referrer-Policy", value: "strict-origin" }] })),
    ...NO_REFERRER_PAGES.map((source) => ({ source, headers: [{ key: "Referrer-Policy", value: "no-referrer" }] })),
  ];
}

export function sourceMatches(source: string, path: string): boolean {
  const clean = path.replace(/[?#].*$/, "");
  const wild = /\/:path([*+])$/.exec(source);
  if (!wild) return clean === source;
  const base = source.slice(0, wild.index);
  if (clean === base) return wild[1] === "*";
  return clean.startsWith(`${base}/`) && clean.length > base.length + 1;
}

// External (Next.js): last matching source wins in headers() config precedence.
export function referrerPolicyFor(path: string): string | null {
  let policy: string | null = null;
  for (const { source, headers } of referrerHeaders()) if (sourceMatches(source, path)) policy = headers[0].value;
  return policy;
}
