import Link from "next/link";
import type { ReactNode } from "react";

export function DeskShell({ back, title, children }: { back: { href: string; label: string }; title: string; children: ReactNode }) {
  return (
    <div className="look-root support-root" data-look="warm">
      <header className="nav"><div className="in">
        <span className="logo">Unica Learning<b /></span>
        <Link className="support-back" href={back.href}>{back.label}</Link>
      </div></header>
      <main id="main" className="support-page">
        <h1>{title}</h1>
        {children}
      </main>
    </div>
  );
}
