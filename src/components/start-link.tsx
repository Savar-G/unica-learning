"use client";

import Link, { useLinkStatus } from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { startHref } from "@/lib/visit-source";
import { track } from "@/lib/track";

function StartLinkLabel({ children }: { children: ReactNode }) {
  const { pending } = useLinkStatus();
  return (
    <span style={{ display: "inline-grid", gap: "inherit", alignItems: "center" }}>
      <span style={{ gridArea: "1 / 1", display: "inline-flex", alignItems: "center", gap: "inherit", visibility: pending ? "hidden" : undefined }}>{children}</span>
      <span style={{ gridArea: "1 / 1", opacity: pending ? 1 : 0 }} role="status">
        {pending ? "Opening..." : null}
      </span>
    </span>
  );
}

function Anchor({ href, src, className, children }: { href: string; src: string; className: string; children: ReactNode }) {
  return (
    <Link className={className} href={href} onClick={() => track("cta_click", { src })}>
      <StartLinkLabel>{children}</StartLinkLabel>
    </Link>
  );
}

function TaggedStartLink(props: { src: string; className: string; children: ReactNode }) {
  return <Anchor {...props} href={startHref(useSearchParams())} />;
}

export function StartLink({ src, className = "btn", children }: { src: string; className?: string; children: ReactNode }) {
  return (
    <Suspense fallback={<Anchor href="/start" src={src} className={className}>{children}</Anchor>}>
      <TaggedStartLink src={src} className={className}>{children}</TaggedStartLink>
    </Suspense>
  );
}

export const START_NOTE = "Your child takes the test on a laptop or tablet.";

export function StartNote() {
  return <p className="start-note">{START_NOTE}</p>;
}
