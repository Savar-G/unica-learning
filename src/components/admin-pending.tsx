"use client";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

const GIVE_UP_MS = 15_000;

function startsNavigation(e: MouseEvent): boolean {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return false;
  const a = (e.target as Element | null)?.closest?.("a[href]");
  if (!(a instanceof HTMLAnchorElement) || a.target || a.hasAttribute("download")) return false;
  const to = new URL(a.href, location.href);
  if (to.origin !== location.origin || to.pathname.startsWith("/api/")) return false;
  return to.pathname !== location.pathname || to.search !== location.search;
}

export function AdminPending() {
  const here = `${usePathname()}?${useSearchParams()}`;
  const [from, setFrom] = useState<string | null>(null);
  const [seen, setSeen] = useState(here);
  if (seen !== here) {
    setSeen(here);
    setFrom(null);
  }
  const pending = from === here;

  useEffect(() => {
    // External (Next.js Link): capture phase is required because Next.js <Link> intercepts clicks during bubble before bubbling document listeners fire.
    const onClick = (e: MouseEvent) => {
      if (startsNavigation(e)) setFrom(here);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [here]);

  useEffect(() => {
    if (!pending) return;
    const stop = setTimeout(() => setFrom(null), GIVE_UP_MS);
    return () => clearTimeout(stop);
  }, [pending]);

  return <span className={`adm-pending${pending ? " is-on" : ""}`} role="progressbar" aria-label="Loading the page" aria-hidden={!pending} />;
}
