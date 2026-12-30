import type { StripGap } from "@/lib/scan-day-strip";
import { listed } from "@/lib/scan-stack";

export function ScanGaps({ gaps, unplaced, onOpen }: { gaps: readonly StripGap[]; unplaced: boolean; onOpen: (gap: StripGap) => void }) {
  if (!gaps.length) return null;
  const total = gaps.reduce((n, gap) => n + gap.pages.length, 0);
  return <section className="scan-today scan-gaps" aria-label="Earlier pages still to scan">
    <div className="scan-group-h"><h2>Earlier pages still to scan</h2><span className="scan-count">{total === 1 ? "1 page" : `${total} pages`}</span></div>
    {unplaced && <p className="scan-gaps-note" role="status">Some photos are not matched to a page yet. They may be on this list.</p>}
    <ul className="scan-results">{gaps.map((gap) => <li key={gap.day}>
      <button type="button" onClick={() => onOpen(gap)}>
        <span><b>{gap.day}</b><span>{gap.pages.length === 1 ? "Page" : "Pages"} {listed(gap.pages)}</span></span><span aria-hidden="true">›</span>
      </button>
    </li>)}</ul>
  </section>;
}
