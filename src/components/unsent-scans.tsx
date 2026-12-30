import Link from "next/link";
import { scanChildPath } from "@/lib/scan-tab";
import { unsentText, type UnsentScans } from "@/lib/unsent-scans";
import "./parent-ui.css";

export function UnsentScansBanners({ scans }: { scans: readonly UnsentScans[] }) {
  return scans.map((s) => (
    <div key={s.childId} className="pd-banner" data-tone="attention" role="status">
      <i aria-hidden="true" />
      <span className="pd-banner-text"><b>Finish submitting {s.name}&apos;s pages.</b> {unsentText(s)}</span>
      <Link className="btn sm pd-banner-btn" href={scanChildPath(s.childId)} prefetch={false} aria-label={`Open scanner for ${s.name}`}>Open scanner</Link>
    </div>
  ));
}
