// The parent's report of a v2 placement test (UNI-323), in the same report card as the v1 report (report.css): the
// header table, the grainy band with the starting point, then rows with the title on the left. A server component.
// Its words come from src/lib/assessment-v2-report/view.ts; it never shows the team-only flags. `next` is the purchase
// step (UNI-324), which the page passes only when the report offers Workbook 1 or its waitlist (a "Clear" child gets it
// only after a verified top-level Clear from Level 8 onward). A child with no region gets the region form there instead (UNI-346).
import type { ReactNode } from "react";
import type { V2LevelFact, V2ReportView } from "@/lib/assessment-v2-report/view";
import { ReportPlanWaitlist, type ReportPlanWaitlistState } from "@/components/report-plan-waitlist";
import { BOOKING_URL, safeBookingUrl } from "@/lib/contact";
import { fillWording, fixedWording } from "@/lib/report-wording";
import { NEXT_STEP_ANCHOR } from "@/lib/report-anchors";
import { BRAND } from "@/lib/site";
import "./report.css";
import "./report-v2-card.css";

/** The chip colour of each level state, from the report's status tints. */
const CHIP: Readonly<Record<V2LevelFact["state"], string>> = {
  mastered: "is-secure",
  checked: "is-secure",
  "not-passed": "is-needs-attention",
  "not-finished": "is-developing",
  "not-asked": "is-quiet",
  "not-assessed": "is-quiet",
  "not-reached": "is-quiet",
};

function Row({ id, title, note, children }: { id: string; title: string; note?: string; children: ReactNode }) {
  return (
    <section className="rpt-row" aria-labelledby={id}>
      <div className="rpt-row-h">
        <h2 id={id}>{title}</h2>
        {note && <p>{note}</p>}
      </div>
      <div className="rpt-row-c">{children}</div>
    </section>
  );
}

function BackupWaitlist({ state, child }: { state: ReportPlanWaitlistState; child: string }) {
  const booking = safeBookingUrl(BOOKING_URL);
  return <ReportPlanWaitlist key={state.reportId} state={state} id={NEXT_STEP_ANCHOR} title={fixedWording("next.band")}
    heading={fillWording("next.head", { child })} label={fillWording("next.start", { child })
      ?? fillWording("next.start", { child: "your child" })!}
    joinedTitle={fixedWording("next.waitlistJoined")}
    joinedMessage={fillWording("next.waitlistAvailability", { child })}>
    {booking && <p className="report-v2-call">{fixedWording("next.callAsk")} <a href={booking}>{fixedWording("next.callLink")}</a></p>}
  </ReportPlanWaitlist>;
}

export function V2ReportCard({ view, next, waitlist }: {
  view: V2ReportView;
  next?: ReactNode;
  waitlist?: ReportPlanWaitlistState & { childName: string };
}) {
  return (
    <article className="rpt" aria-labelledby="rpt-title">
      <header className="rpt-head">
        <div>
          <span className="rpt-word">{BRAND}</span>
          <h1 id="rpt-title">Math placement report{view.childName && <span className="sr-only"> for {view.childName}</span>}</h1>
        </div>
        <dl className="rpt-facts">
          {view.childName && <div><dt>Child</dt><dd>{view.childName}</dd></div>}
          <div><dt>School grade</dt><dd>{view.grade}</dd></div>
          <div><dt>Date</dt><dd>{view.dateLabel}</dd></div>
          {view.regionLabel && <div><dt>Region</dt><dd>{view.regionLabel}</dd></div>}
        </dl>
      </header>
      <section className={`rpt-overall rpt-v2-overall is-${view.verdict}`} aria-labelledby="rpt-level">
        <p className="eyebrow">{view.status === "clear" ? "Math placement" : "Overall"}</p>
        <h2 id="rpt-level">{view.headline}</h2>
        <p className="rpt-verdict">{view.subline}</p>
        {view.earlySignNote && <p className="rpt-def"><b>An early sign.</b> {view.earlySignNote}</p>}
        {view.reportOnlyNote && <p className="rpt-note">{view.reportOnlyNote}</p>}
      </section>
      {view.whereText && <Row id="rpt-where" title="Where to start">
        {view.workingLevelLabel && view.startTopicLabel && (
          <p className="rpt-topic-t">{view.workingLevelLabel}: {view.startTopicLabel}</p>
        )}
        <p className="rpt-help-text">{view.whereText}</p>
      </Row>}
      {(view.gaps.length > 0 || view.gapsNote) && <Row id="rpt-gaps" title="Skills to strengthen first" note={view.gaps.length > 0 ? view.gapsNote ?? undefined : undefined}>
        {view.gaps.length > 0 ? (
          <ul className="rpt-struggles">
            {view.gaps.map((gap) => (
              <li key={`${gap.levelLabel} ${gap.title}`} className="rpt-struggle">
                <p className="rpt-topic-t">{gap.title}</p>
                <p className="rpt-topic-m"><span>{gap.levelLabel}</span></p>
                {gap.reason && <p className="rpt-v2-why">{gap.reason}</p>}
              </li>
            ))}
          </ul>
        ) : <p className="rpt-help-text">{view.gapsNote}</p>}
      </Row>}
      <Row id="rpt-checked" title="What the test checked" note="Each level, lowest first.">
        <ul className="rpt-v2-levels">
          {view.levelFacts.map((fact) => (
            <li key={fact.label}>
              <div className="rpt-v2-level-top">
                <p className="rpt-topic-t">{fact.label}</p>
                <span className={`rpt-chip ${CHIP[fact.state]}`}>{fact.badge}</span>
              </div>
              {fact.bar && (
                <>
                  <span className={`rpt-v2-bar is-${fact.bar.tone}`} aria-hidden="true"><i style={{ width: `${fact.bar.percent}%` }} /></span>
                  <p className="rpt-v2-count">{fact.bar.caption}</p>
                </>
              )}
              <p className="rpt-v2-why">{fact.text}</p>
            </li>
          ))}
        </ul>
      </Row>
      {waitlist ? <div className="report-v2-card"><BackupWaitlist state={waitlist} child={waitlist.childName} /></div>
        : next && <Row id={NEXT_STEP_ANCHOR} title="Next step">{next}</Row>}
      <p className="rpt-meta">{view.factsLine} · {view.dateLabel}</p>
    </article>
  );
}

/**
 * The banner over the report after the parent's last step (UNI-345, `?ready=1`). It names the report only: the page
 * cannot know whether the report email went out, so it never mentions the email.
 */
export function V2ReportReady({ childName, visuallyHidden = false }: { childName: string | null; visuallyHidden?: boolean }) {
  return (
    <div className={visuallyHidden ? "sr-only" : "rpt-ready"} role="status" data-part="report-ready">
      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="11" fill="currentColor" />
        <path d="M7 12.5L10.5 16L17 9" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <p>
        <strong>Placement report ready</strong>
        <span>{childName ? `${childName}'s` : "Your child's"} report is below.</span>
      </p>
    </div>
  );
}
