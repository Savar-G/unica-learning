// The sheet review page's body (UNI-268): both pages of each of the 3 seeds side by side, as a book prints them; the
// decision on the revision shown, with its history; the comments of every revision; and the edit form (UNI-269). The writes are the client
// controls of admin-sheet-review-controls.tsx.
import Image from "next/image";
import { Chip, type Tone } from "@/components/admin";
import { SheetEditForm } from "@/components/admin-sheet-edit";
import { CommentForm, DecisionForm, ResolveButton } from "@/components/admin-sheet-review-controls";
import { ENGINE_VERSION } from "@/lib/workbook-v2/contract";
import { DECISION_TEXT } from "@/lib/workbook-v2-review/decision-text";
import { allPagesShown, type DrawnReview } from "@/lib/workbook-v2-review/render-cache";
import { REVIEW_SEEDS, type SeedPlan } from "@/lib/workbook-v2-review/render-plan";
import type { SheetEditView } from "@/lib/workbook-v2-review/sheet-edit";
import type { SheetReviewView, SheetState } from "@/lib/workbook-v2-review/view";
import "./admin-sheet-review.css";

const STATE_TONE: Record<SheetState, Tone> = { approved: "ok", changes_requested: "warn", rejected: "bad", stale: "warn", "not-reviewed": "muted" };
export const stateText = (state: SheetState): string =>
  state === "not-reviewed" ? "Not reviewed" : state === "stale" ? "Needs a new review" : DECISION_TEXT[state].done;
export const StateChip = ({ state }: { state: SheetState }) => <Chip tone={STATE_TONE[state]}>{stateText(state)}</Chip>;

const when = (iso: string): string => new Date(iso).toLocaleString("en-CA", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Vancouver" });

function Pages({ seeds, drawn, firstPage }: { seeds: readonly SeedPlan[]; drawn: DrawnReview; firstPage: number }) {
  return (
    <section className="sr-pages" aria-label="Pages">
      {drawn.problem ? <p className="sr-error" role="status">{drawn.problem}</p> : null}
      <div className="sr-seeds">
        {REVIEW_SEEDS.map((seed) => {
          const plan = seeds.find((s) => s.seed === seed);
          const pages = drawn.pages.filter((p) => p.seed === seed);
          return (
            <figure key={seed} className="sr-seed">
              <figcaption>Seed {seed}{seed === 1 ? " (starts a day: time log on the front)" : ""}</figcaption>
              {plan && !plan.ok ? (
                <ul className="sr-problems">{plan.problems.map((p, i) => <li key={i}>{p}</li>)}</ul>
              ) : pages.length > 0 ? (
                <>
                  <div className="sr-pair">
                    {pages.filter((p) => !p.faceId).map((p) => (
                      <a key={p.side} href={p.url} target="_blank" rel="noreferrer">
                        <Image unoptimized src={p.url} alt={`Seed ${seed}, ${p.side}: page ${p.side === "front" ? firstPage : firstPage + 1}`} width={1275} height={1650} />
                      </a>
                    ))}
                  </div>
                  {plan?.ok ? plan.supplemental?.map(({ faceId }) => (
                    <section key={faceId} aria-label={`Supplemental face ${faceId}`}>
                      <h3>Supplemental face {faceId}</h3>
                      <div className="sr-pair">
                        {pages.filter((p) => p.faceId === faceId).map((p) => (
                          <a key={p.side} href={p.url} target="_blank" rel="noreferrer">
                            <Image unoptimized src={p.url} alt={`Supplemental face ${faceId}, seed ${seed}, ${p.side} margin`} width={1275} height={1650} />
                          </a>
                        ))}
                      </div>
                    </section>
                  )) : null}
                </>
              ) : <p className="adm-empty">No pages.</p>}
              {plan?.ok && plan.notices.length > 0 ? <ul className="sr-notices">{plan.notices.map((n, i) => <li key={i}>{n}</li>)}</ul> : null}
            </figure>
          );
        })}
      </div>
    </section>
  );
}

function Decision({ view, drawn }: { view: SheetReviewView; drawn: DrawnReview }) {
  const { header, history } = view;
  return (
    <section className="sr-panel" aria-labelledby="sr-decision">
      <h2 id="sr-decision">Decision on revision {header.revision} <StateChip state={view.state} /></h2>
      {view.state === "stale" ? <p className="adm-sub">It was approved on pages that have changed since (a word problem it draws, or its level or topic). Look at the pages again and decide.</p> : null}
      {header.retired ? <p className="adm-sub">This sheet is retired: it takes no new decision.</p>
        : header.inputsHash ? <DecisionForm sheetId={header.sheetId} revision={header.revision} inputs={header.inputsHash} engine={ENGINE_VERSION} canApprove={allPagesShown(drawn)} />
        : <p className="adm-sub">The level&apos;s working copy could not be read as a snapshot, so this sheet takes no decision until it can.</p>}
      <h3>History</h3>
      {history.length === 0 ? <p className="adm-empty">No decision yet.</p> : (
        <ol className="sr-history">
          {history.map((h) => (
            <li key={h.id} className={h.current ? "" : "is-older"}>
              <b>{DECISION_TEXT[h.decision].done}</b> revision {h.revision} by {h.reviewer}, {when(h.at)}{h.current ? "" : " (an earlier revision)"}
              {h.note ? <p>{h.note}</p> : null}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function Comments({ view, faceIds }: { view: SheetReviewView; faceIds: readonly string[] }) {
  const { header, comments } = view;
  return (
    <section className="sr-panel" aria-labelledby="sr-comments">
      <h2 id="sr-comments">Comments ({view.openComments} open)</h2>
      {header.retired ? null : <CommentForm sheetId={header.sheetId} revision={header.revision} faceIds={faceIds} />}
      {comments.length === 0 ? <p className="adm-empty">No comments yet.</p> : (
        <ul className="sr-comments">
          {comments.map((c) => (
            <li key={c.id} className={c.resolved ? "is-resolved" : ""}>
              <p className="sr-meta">
                {c.author}, {when(c.created_at)}, on revision {c.revision}{c.older ? " (earlier)" : ""}
                {c.seed ? `, seed ${c.seed}` : ""}{c.side ? `, ${c.side}` : ""}
              </p>
              <p className="sr-body">{c.body}</p>
              {c.resolved ? <p className="sr-meta">Resolved by {c.resolved.by}, {when(c.resolved.at)}</p> : <ResolveButton sheetId={header.sheetId} commentId={c.id} />}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function SheetReview({ view, edit, seeds, drawn }: { view: SheetReviewView; edit: SheetEditView | null; seeds: readonly SeedPlan[]; drawn: DrawnReview }) {
  return (
    <div className="sr-review">
      <Pages seeds={seeds} drawn={drawn} firstPage={view.header.firstPage} />
      <div className="sr-side">
        <Decision view={view} drawn={drawn} />
        <Comments view={view} faceIds={[...new Set(drawn.pages.flatMap((p) => p.faceId ? [p.faceId] : []))]} />
      </div>
      {edit ? <SheetEditForm view={edit} /> : null}
    </div>
  );
}
