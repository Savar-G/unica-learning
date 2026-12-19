import type { Database } from "@/lib/database";
import { SectionHead } from "@/components/admin-blocks";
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

export function AssessmentAcquisition({ rows, demo }: { rows: AcquisitionRows | null; demo: boolean }) {
  return (
    <section className="adm-acquisition" aria-labelledby="assessment-sources">
      <SectionHead id="assessment-sources" title="Free assessment sources" line="Last 60 days · One count per assessment" />
      {demo && <p><strong>Sample counts for review only.</strong></p>}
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
                <th scope="row">{channels[r.channel]}<span className="adm-sub">{r.evidence === "none" ? "No signal" : r.evidence} · {r.landing}</span></th>
                <td>{methods[r.claim_method]}<span className="adm-sub">{r.market === "unknown" ? "Country unknown" : r.market}</span></td>
                {outcomes.map(([key, label]) => <td key={key}><span>{label}</span>{r[key]}</td>)}
              </tr>
            ))}</tbody>
          </table>
        </div>}
      <p>Unsaved tests drop out when deleted after seven days. Opens count the first recorded report visit within seven days of completion. Subscriptions appear after a consented account visit and include free trials. Check paid invoices for revenue.</p>
    </section>
  );
}
