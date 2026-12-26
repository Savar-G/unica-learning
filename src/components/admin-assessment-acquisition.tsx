import type { Database } from "@/lib/database";
import Link from "next/link";
import { landingPaths } from "@/lib/assessment-acquisition";
import { assistantSource } from "@/lib/visit-source";
import { Pills, SectionHead, Tiles } from "@/components/admin-blocks";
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

type View = { lastMonth: boolean; demo: boolean; aiOnly: boolean };

function reportPath({ lastMonth, aiOnly, demo }: View) {
  const params = new URLSearchParams();
  if (aiOnly) params.set("source", "ai");
  if (lastMonth) params.set("period", "last-month");
  if (demo) params.set("demo", "1");
  return "/admin/acquisition" + (params.size ? "?" + params : "");
}

function AssistantTotals({ rows, revenue, lastMonth }: { rows: AcquisitionRows; revenue: RevenueRows; lastMonth: boolean }) {
  const sources = new Set([...rows, ...revenue].map(row => row.channel));
  if (!sources.size) return <p>No assessment starts or payments attributed to AI assistants in these periods.</p>;
  return (
    <section className="adm-acquisition" aria-labelledby="ai-sources">
      <SectionHead id="ai-sources" title="AI assistants" line="By first recorded source" />
      <p>Assessments started in the last 60 days. Payments collected {lastMonth ? "last month" : "in the last 60 days"} can come from earlier assessments.</p>
      <div className="adm-scroll" role="region" aria-label="AI assistant outcomes" tabIndex={0}>
        <table className="adm-table">
          <thead><tr><th scope="col">Assistant</th><th scope="col">Starts</th><th scope="col">Finished</th>
            <th scope="col">Saved</th><th scope="col">Paying families</th><th scope="col">First payments</th><th scope="col">Net CAD</th></tr></thead>
          <tbody>{[...sources].sort().map(source => {
            const visits = rows.filter(row => row.channel === source);
            const payments = revenue.filter(row => row.channel === source);
            const attempts = (key: "attempts" | "completions" | "saves") => visits.reduce((n, row) => n + row[key], 0);
            const total = (key: "paying_families" | "first_payments" | "net_cents") => payments.reduce((n, row) => n + row[key], 0);
            return <tr key={source}>
              <th scope="row">{channels[source]}</th>
              <td><span>Starts</span>{attempts("attempts")}</td>
              <td><span>Finished</span>{attempts("completions")}</td>
              <td><span>Saved</span>{attempts("saves")}</td>
              <td><span>Paying families</span>{total("paying_families")}</td>
              <td><span>First payments</span>{total("first_payments")}</td>
              <td><span>Net CAD</span><strong>{money(total("net_cents"))}</strong></td>
            </tr>;
          })}</tbody>
        </table>
      </div>
    </section>
  );
}

function Revenue({ rows, view }: { rows: RevenueRows | null; view: View }) {
  const { lastMonth } = view;
  const period = lastMonth ? "Last month" : "Last 60 days";
  const sum = (field: "paying_families" | "first_payments" | "net_cents") =>
    rows?.reduce((total, row) => total + row[field], 0) ?? 0;
  return (
    <section className="adm-acquisition" aria-labelledby="acquisition-revenue">
      <SectionHead id="acquisition-revenue" title="Payments by first visit" line={period + ", by payment date, in Canadian dollars"}
        actions={<span className="acq-period">{[false, true].map(previous =>
          <Link key={String(previous)} aria-current={previous === lastMonth ? "page" : undefined}
            href={reportPath({ ...view, lastMonth: previous })} scroll={false}>
            {previous ? "Last month" : "Last 60 days"}
          </Link>)}</span>} />
      {rows === null ? <p role="status">Payment totals are unavailable.</p> : <>
        <Tiles label="Recorded payments" tiles={[
          { key: "revenue", label: "Net collected", value: money(sum("net_cents")), sub: "CAD after refunds. US payments are converted.", tone: "ok" },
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

export function AssessmentAcquisition({ rows: allRows, revenue: allRevenue, ...view }: View & {
  rows: AcquisitionRows | null; revenue: RevenueRows | null;
}) {
  const include = (row: { channel: string }) => !view.aiOnly || assistantSource(row.channel) !== null;
  const rows = allRows?.filter(include) ?? null;
  const revenue = allRevenue?.filter(include) ?? null;
  return <>
    {view.demo && <p className="acq-demo">Sample data for review only</p>}
    <Pills label="Acquisition sources" pills={[false, true].map(aiOnly => ({
      key: aiOnly ? "ai" : "all", label: aiOnly ? "AI assistants" : "All sources",
      current: aiOnly === view.aiOnly, href: reportPath({ ...view, aiOnly }),
    }))} />
    {view.aiOnly && rows && revenue && <AssistantTotals rows={rows} revenue={revenue} lastMonth={view.lastMonth} />}
    <Revenue rows={revenue} view={view} />
    <section className="adm-acquisition" aria-labelledby="assessment-sources">
      <SectionHead id="assessment-sources" title="Free assessment sources" line="Starts in the last 60 days, one count per assessment" />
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
