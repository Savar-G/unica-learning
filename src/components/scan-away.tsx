import Link from "next/link";
import type { ReactNode } from "react";
import { ParentCard } from "@/components/parent-ui";
import { ScanEmailLink } from "@/components/scan-email-link";
import "./scan-tab.css";

export function ScanAway({ qr, pages, childId, here, stack, dashboard }: { qr: string; pages: string; childId: string | null; here: string; stack: ReactNode; dashboard: boolean }) {
  const away = <div className="scan-away-text">
    <div className="scan-away-qr" role="img" aria-label="QR code that opens Scan pages on your phone" dangerouslySetInnerHTML={{ __html: qr }} />
    <div className="scan-away-copy">
      {!dashboard && <h2>Please take a picture with your phone</h2>}
      <p className="lead">Point your phone&apos;s camera at this code. It opens Scan pages on your phone, where you take a picture of {pages}. Your pages show here as you take them.</p>
      {childId && <ScanEmailLink childId={childId} />}
      <p className="small scan-away-here"><Link href={here}>Take the pictures on this device</Link></p>
    </div>
  </div>;
  if (dashboard) return <>
    {stack && <section className="scan-away-stack" aria-label="From your phone">{stack}</section>}
    <ParentCard title="Please take a picture with your phone" className="scan-away-card" labelledBy="scan-away-h">{away}</ParentCard>
  </>;
  return <div className="scan-away">
    {away}
    {stack && <section className="scan-away-stack" aria-label="From your phone">
      <h2>From your phone</h2>
      {stack}
    </section>}
  </div>;
}
