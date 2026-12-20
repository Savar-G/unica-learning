import type { Database } from "@/lib/database";
import Link from "next/link";
import { landingPaths } from "@/lib/assessment-acquisition";
import { SectionHead, Tiles } from "@/components/admin-blocks";
import "./admin-assessment-acquisition.css";

type AcquisitionRows = Database["public"]["Functions"]["assessment_acquisition_summary"]["Returns"];
const outcomes = [
  ["attempts", "Starts"], ["completions", "Finished"], ["saves", "Saved"], ["opens", "Opened in 7 days"],
  ["offers", "Plan offered"], ["joins", "Waitlist joins"], ["subscriptions", "Subscriptions"],
] as const;

const channels: Record<string, string> = {
  chatgpt: "ChatGPT", perplexity: "Perplexity", claude: "Claude", gemini: "Gemini", copilot: "Copilot",
  google: "Google", bing: "Bing", meta: "Meta", other: "Other", flyer: "Flyer", unknown: "Unknown",
};
const methods: Record<string, string> = { report: "Report form", link: "Email link", existing: "Existing account", unsaved: "Unsaved", unknown: "Unknown" };

type RevenueRows = Database["public"]["Functions"]["assessment_revenue_summary"]["Returns"];
const paths: Record<string, string> = { ...landingPaths, guide: "Guide (page unknown)", other: "Other page" };
const money = (cents: number) => new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" }).format(cents / 100);

function Revenue({ rows, lastMonth, demo }: { rows: RevenueRows | null; lastMonth: boolean; demo: boolean }) {
  const period = lastMonth ? "Last month" : "Last 60 days";
  const sum = (field: "paying_families" | "first_payments" | "net_cents") =>
    rows?.reduce((total, row) => total + row[field], 0) ?? 0;
  return (
    <section className="adm-acquisition" aria-labelledby="acquisition-revenue">
      {demo && <p className="acq-demo">Sample data for review only</p>}
      <SectionHead id="acquisition-revenue" title="Payments by first visit" line={period + " · By payment date · Canadian dollars"}
        actions={<span className="acq-period">{[false, true].map(previous =>
          <Link key={String(previous)} aria-current={previous === lastMonth ? "page" : undefined}
            href={`/admin/acquisition?period=${previous ? "last-month" : "60-days"}${demo ? "&demo=1" : ""}`} scroll={false}>
            {previous ? "Last month" : "Last 60 days"}
          </Link>)}</span>} />
      {rows === null ? <p role="status">Payment totals are unavailable.</p> : <>
        <Tiles label="Recorded payments" tiles={[
          { key: "revenue", label: "Net collected", value: money(sum("net_cents")), sub: "CAD after refunds", tone: "ok" },
          { key: "families", label: "Paying families", value: sum("paying_families"), sub: "Counted once per period" },
          { key: "first", label: "First payments", value: sum("first_payments"), sub: "First recorded per family" },
        ]} />
        {rows.length === 0 ? <p>No payments attributed in this period.</p> :
          <div className="adm-scroll" role="region" aria-label="Payments by source and landing page" tabIndex={0}>
            <table className="adm-table">
              <thead><tr><th scope="col">First source</th><th scope="col">Landing page</th>
                <th scope="col">Paying families</th><th scope="col">First payments</th><th scope="col">Net CAD</th></tr></thead>
              <tbody>{rows.map(row =>
                <tr key={[row.channel, row.evidence, row.landing].join(":")}>
                  <th scope="row">{channels[row.channel]}<span className="adm-sub">{row.evidence === "none" ? "No signal" : row.evidence}</span></th>
                  <td className="acq-path">{paths[row.landing] ?? row.landing}</td>
                  <td><span>Paying families</span>{row.paying_families}</td>
                  <td><span>First payments</span>{row.first_payments}</td>
                  <td><span>Net CAD</span><strong>{money(row.net_cents)}</strong></td>
                </tr>)}</tbody>
            </table>
          </div>}
        <p>We count a family under its first recorded payment in the period. Each payment goes to the page that led to that plan. Last month uses Vancouver time.</p>
      </>}
      <details><summary>What the totals include</summary>
        <p>These are recorded payments for plans started from an assessment report. We subtract refunds and exclude free trials, zero invoices and unresolved or lost disputes. Fees and program costs are not deducted.</p>
        <p>Payments and refunds update on account visits with analytics consent, at most once every six hours per plan. A family that hasn’t returned may be missing. Check Stripe for the full ledger.</p>
      </details>
    </section>
  );
}

export function AssessmentAcquisition({ rows, demo, revenue, lastMonth }: {
  rows: AcquisitionRows | null; demo: boolean; revenue: RevenueRows | null; lastMonth: boolean;
}) {
  return <>
    <Revenue rows={revenue} lastMonth={lastMonth} demo={demo} />
    <section className="adm-acquisition" aria-labelledby="assessment-sources">
      <SectionHead id="assessment-sources" title="Free assessment sources" line="Starts in the last 60 days · One count per assessment" />
      <p>Counts include only steps recorded with analytics consent. A failed recording can leave out a step or an entire assessment. A link tag can travel with a shared link. A referrer identifies the site that sent the visit.</p>
      {rows === null ? <p role="status">Assessment counts are unavailable.</p>
        : !rows.length ? <p>No consented assessments in this period.</p>
        : <div className="adm-scroll" role="region" aria-label="Assessment outcomes by first source" tabIndex={0}>
          <table className="adm-table">
            <thead><tr>
              <th scope="col">First source</th><th scope="col">Saved via</th>
              {outcomes.map(([key, label]) => <th scope="col" key={key}>{label}</th>)}
            </tr></thead>
            <tbody>{rows.map(r => (
              <tr key={[r.channel, r.evidence, r.landing, r.claim_method, r.market].join(":")}>
                <th scope="row">{channels[r.channel]}<span className="adm-sub">{r.evidence === "none" ? "No signal" : r.evidence}</span><span className="adm-sub acq-path">{paths[r.landing] ?? r.landing}</span></th>
                <td>{methods[r.claim_method]}<span className="adm-sub">{r.market === "unknown" ? "Country unknown" : r.market}</span></td>
                {outcomes.map(([key, label]) => <td key={key}><span>{label}</span>{r[key]}</td>)}
              </tr>
            ))}</tbody>
          </table>
        </div>}
      <p>Unsaved tests drop out when deleted after seven days. Opens count the first recorded report visit within seven days of completion. Subscriptions appear after a consented account visit and include free trials.</p>
    </section>
  </>;
}
