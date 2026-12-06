// The parent's report of a v2 placement test (UNI-323), in the same report card as the v1 report (report.css): the
// header table, the grainy band with the starting point, then rows with the title on the left. A server component.
// Its words come from src/lib/assessment-v2-report/view.ts; it never shows the team-only flags. `next` is the purchase
// step (UNI-324), which the page passes only when the report offers Workbook 1: never for a "Clear" child. A child with no
// region gets the region form there instead (UNI-346).
import type { ReportEmailState } from "@/lib/assessment-v2-attempt/test-client";
import type { ReactNode } from "react";
import type { V2LevelFact, V2ReportView } from "@/lib/assessment-v2-report/view";
import { NEXT_STEP_ANCHOR } from "@/lib/report-view";
import { BRAND } from "@/lib/site";
import "./report.css";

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

export function V2ReportCard({ view, next }: { view: V2ReportView; next?: ReactNode }) {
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
        <p className="eyebrow">Overall</p>
        <h2 id="rpt-level">{view.headline}</h2>
        <p className="rpt-verdict">{view.subline}</p>
        {view.earlySignNote && <p className="rpt-def"><b>An early sign.</b> {view.earlySignNote}</p>}
        {view.reportOnlyNote && <p className="rpt-note">{view.reportOnlyNote}</p>}
      </section>
      <Row id="rpt-where" title="Where to start">
        {view.workingLevelLabel && view.startTopicLabel && (
          <p className="rpt-topic-t">{view.workingLevelLabel}: {view.startTopicLabel}</p>
        )}
        <p className="rpt-help-text">{view.whereText}</p>
      </Row>
      <Row id="rpt-gaps" title="Skills to strengthen first" note={view.gaps.length > 0 ? view.gapsNote : undefined}>
        {view.gaps.length > 0 ? (
          <ul className="rpt-struggles">
            {view.gaps.map((gap) => (
              <li key={`${gap.levelLabel} ${gap.title}`} className="rpt-struggle">
                <p className="rpt-topic-t">{gap.title}</p>
                <p className="rpt-topic-m"><span>{gap.levelLabel}</span></p>
                <p className="rpt-v2-why">{gap.reason}</p>
              </li>
            ))}
          </ul>
        ) : <p className="rpt-help-text">{view.gapsNote}</p>}
      </Row>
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
      {next && <Row id={NEXT_STEP_ANCHOR} title="Next step">{next}</Row>}
      <p className="rpt-meta">{view.factsLine} · {view.dateLabel}</p>
    </article>
  );
}

/**
 * What the banner's second line adds about the report email (UNI-345): only a send that answered `sent` says it went out.
 * `sending` means the transport is still working at the time of the response.
 */
const INBOX_LINE: Readonly<Record<ReportEmailState, string>> = {
  sent: "We sent a copy by email.",
  sending: "We are sending a copy by email.",
  failed: "We could not send the email.",
  rate_limited: "We could not send the email right now. Try again in a few minutes.",
  send_limit: "We reached the email limit for this report.",
  refused: "We could not send the email right now.",
  none: "",
};

export const reportEmailLine = (inbox: ReportEmailState) => INBOX_LINE[inbox];

/**
 * UNI-345: the banner over the report when the parent's last step after the test opens it. Outside the report card, so
 * the report itself is unchanged. `inbox`: the report email's outcome; none adds no line about email.
 */
export function V2ReportReady({ childName, inbox = null }: { childName: string | null; inbox?: ReportEmailState | null }) {
  return (
    <div className="rpt-ready" role="status" data-part="report-ready">
      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="11" fill="currentColor" />
        <path d="M7 12.5L10.5 16L17 9" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <p>
        <strong>Placement report ready</strong>
        <span>{childName ? `${childName}'s` : "Your child's"} report is below.{inbox && reportEmailLine(inbox) && ` ${reportEmailLine(inbox)}`}</span>
      </p>
    </div>
  );
}
