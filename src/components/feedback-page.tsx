import type { ReactNode } from "react";
import { AccountFrame } from "@/components/account-frame";
import { QuietPanel } from "@/components/parent-ui";
import { SUPPORT_EMAIL, SUPPORT_HREF } from "@/lib/contact";

export function FeedbackLayout({ children }: { children: ReactNode }) {
  return (
    <AccountFrame title="Give feedback" phoneTitle={false} className="acct-pg fb-pg">
      <div className="fb-head">
        <p className="fb-title" aria-hidden="true">Give feedback</p>
        <p className="fb-sub">Tell us what worked well or what we can improve.</p>
      </div>
      <div className="fb-grid">
        <div className="fb-form">{children}</div>
        <QuietPanel className="fb-help">
          <h2>Need help with something?</h2>
          <p>Feedback is for ideas and opinions. For a problem with a workbook, a scan or your plan, email <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a>.</p>
        </QuietPanel>
      </div>
    </AccountFrame>
  );
}
