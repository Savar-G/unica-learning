import Link from "next/link";
import { AccountFeedbackLink } from "@/components/account-feedback-link";
import type { ReactNode } from "react";
import { BRAND } from "@/lib/site";
import { CookieSettingsButton } from "@/components/cookie-consent";
import { BUSINESS_NAME } from "@/lib/contact";

export function SupportPage({ title, note, wide = false, titleAction, headerActions, framed = false, children }: { title: string; note?: string; wide?: boolean; titleAction?: ReactNode; headerActions?: ReactNode; framed?: boolean; children: ReactNode }) {
  return (
    <div className="look-root support-root" data-look="warm">
      <header className="nav"><div className="in">
        <Link className="logo" href="/" aria-label={`${BRAND} home`}>{BRAND}<b /></Link>
        {headerActions ?? <Link className="support-back" href="/">Back to home</Link>}
      </div></header>
      {framed ? children : <main id="main" className={wide ? "support-page support-wide" : "support-page"}>
        {title && (titleAction === undefined ? <h1>{title}</h1> : <div className="pd-name-row"><h1>{title}</h1>{titleAction}</div>)}
        {note && <p className="support-note">{note}</p>}
        {children}
      </main>}
      <footer className="support-footer" aria-label="Site information">
        <AccountFeedbackLink />
        <Link href="/resources">Resources</Link>
        <Link href="/privacy">Privacy</Link>
        <Link href="/terms">Terms</Link>
        <Link href="/contact">Contact us</Link>
        <CookieSettingsButton />
        <span>© 2026 {BUSINESS_NAME}</span>
      </footer>
    </div>
  );
}
