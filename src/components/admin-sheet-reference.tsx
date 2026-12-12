// The reference panel beside a sheet in review (UNI-271): the pages the sheet's basis cites, each with its photo (a
// five-minute link made on the server), its record as the readable view and its computed features, beside our rows'
// features. Advice only: it never blocks a decision or a freeze.
import Image from "next/image";
import type { ReferencePanel } from "@/lib/workbook-v2-review/reference-panel";
import "./admin-sheet-reference.css";

const STATUS_TEXT: Record<string, string> = {
  machine_read: "Read by machine", double_read: "Read by two readers", agreement_accepted: "Accepted at reader agreement", human_checked: "Checked by a person",
};

export function SheetReferencePanel({ panel }: { panel: ReferencePanel | null }) {
  return (
    <section className="sr-panel sr-ref" aria-labelledby="sr-ref">
      <h2 id="sr-ref">Reference pages</h2>
      <p className="sr-meta">Advice only: this never blocks a decision or a freeze. Photo links last five minutes; reload the page for new ones.</p>
      {panel === null ? <p className="adm-empty" role="status">The reference pages could not be loaded right now. Reload the page in a minute.</p> : <Body panel={panel} />}
    </section>
  );
}

function Body({ panel }: { panel: ReferencePanel }) {
  return (
    <>
      {panel.pages.length === 0 ? <p className="sr-ref-none">This sheet cites no reference page.</p> : null}
      {panel.unreadable.length > 0 ? <p className="sr-error">The basis cites {panel.unreadable.length === 1 ? "a page that is" : "pages that are"} not a source ref: {panel.unreadable.join(", ")}.</p> : null}
      {panel.cut ? <p className="sr-error">The basis cites more pages than the panel reads; only the first ones are shown.</p> : null}
      <div className="sr-ref-grid">
        <div className="sr-ref-ours">
          <h3>Our rows</h3>
          {panel.ours.length === 0 ? <p className="adm-empty">This sheet has no rows.</p> : panel.ours.map((side) => (
            <div key={side.side}>
              <p className="sr-meta">{side.side === "front" ? "Front" : "Back"}</p>
              <ul className="sr-ref-rows">
                {side.rows.map((row, i) => <li key={`${i}-${row.id}`}><code>{row.shape}</code>, {row.items ?? "?"} items{row.limits ? `: ${row.limits}` : ""}</li>)}
              </ul>
            </div>
          ))}
        </div>
        {panel.pages.map((page) => (
          <article key={page.sourceRef} className="sr-ref-page">
            <h3>{page.sourceRef}</h3>
            <p className="sr-meta">Cited by the {page.where.join(", ")}{page.status ? `. ${STATUS_TEXT[page.status] ?? page.status}` : ""}.</p>
            {page.problem ? <p className="sr-error">{page.problem}</p> : null}
            {page.photo
              ? <a href={page.photo} target="_blank" rel="noopener noreferrer"><Image unoptimized className="sr-ref-photo" src={page.photo} alt={`Reference page ${page.sourceRef}`} width={1275} height={1650} /></a>
              : page.noPhoto === "no-path" ? <p className="adm-empty">The bank has no photo of this page.</p>
              : page.noPhoto === "no-store" ? <p className="adm-empty">No photo link here: the photo store is not set up on this server.</p> : null}
            {page.features.length > 0 ? <ul className="sr-ref-features">{page.features.map((line) => <li key={line}>{line}</li>)}</ul> : null}
            {page.markdown ? <details><summary>The record</summary><pre className="sr-ref-record">{page.markdown}</pre></details> : null}
          </article>
        ))}
      </div>
    </>
  );
}
