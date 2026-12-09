import Link from "next/link";
import { AccountFeedbackLink } from "@/components/account-feedback-link";
import type { ReactNode } from "react";
import { BRAND } from "@/lib/site";
import { CookieSettingsButton } from "@/components/cookie-consent";
import { BUSINESS_NAME } from "@/lib/contact";

/**
 * `wide` uses the full nav width, for the assessment report (D-087); a page with no `label` shows no eyebrow.
 * `titleAction` makes the title the page's first line, the child's name on the Overview (#1024): the h1 on the left and the
 * action (the desk button, or null for none) on its right. On a laptop the frame's top bar shows the name and the desk, so
 * this row keeps the h1 for screen readers and hides the rest (parent-shell.css).
 */
export function SupportPage({ label, title, wide = false, titleAction, headerActions, children }: { label: string; title: string; wide?: boolean; titleAction?: ReactNode; headerActions?: ReactNode; children: ReactNode }) {
  return (
    <div className="look-root support-root" data-look="warm">
      <header className="nav"><div className="in">
        <Link className="logo" href="/" aria-label={`${BRAND} home`}>{BRAND}<b /></Link>
        {headerActions ?? <Link className="support-back" href="/">Back to home</Link>}
      </div></header>
      <main id="main" className={wide ? "support-page support-wide" : "support-page"}>
        {label && <p className="eyebrow">{label}</p>}
        {title && (titleAction === undefined ? <h1>{title}</h1> : <div className="pd-name-row"><h1>{title}</h1>{titleAction}</div>)}
        {children}
      </main>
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
