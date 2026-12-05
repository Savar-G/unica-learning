// Workbooks > Bank check (UNI-270): the frozen versions of a level, and what changed between two of them. A plain GET
// form picks the versions; the page reads both manifests and compareSnapshots lists each item whose hash differs, in the
// direction picked. A pick that cannot compare (one version twice, say) shows why and keeps the versions selected. The
// form is keyed by the level, so its picks never carry into another level.
import { CHANGE_TEXT, KIND_TEXT, type CompareView } from "@/lib/admin-bank-check";
import { when } from "@/lib/admin-view";
import { AdminBankCompareForm } from "./admin-bank-compare-form";
import { SNAPSHOT_ITEM_KINDS, type SnapshotMeta } from "@/lib/workbook-v2-bank/types";

function Changes({ view }: { view: CompareView }) {
  const { from, to, changes } = view;
  return <section aria-label="Compare result">
    <h3>Changes from version {from.version} to version {to.version}</h3>
    {changes.length === 0 ? <p role="status">Version {to.version} holds the same content as version {from.version}.</p> : <>
    <p role="status">{changes.length} {changes.length === 1 ? "item differs" : "items differ"} from version {from.version} to version {to.version}. Review only these.</p>
    {SNAPSHOT_ITEM_KINDS.map((kind) => {
      const of = changes.filter((c) => c.kind === kind);
      return of.length === 0 ? null : <section key={kind} aria-label={KIND_TEXT[kind]}>
        <h4>{KIND_TEXT[kind]} ({of.length})</h4>
        {kind === "level" && <p className="rec-quiet">The level settings hold the version&apos;s own name, so they differ in every new version.</p>}
        <table className="adm-table"><tbody>{of.map((c) => <tr key={c.key}><th scope="row">{c.key}</th><td>{CHANGE_TEXT[c.change]}</td></tr>)}</tbody></table>
      </section>;
    })}
    <details className="adm-tech"><summary>Technical details</summary>
      <pre>{changes.map((c) => `${c.kind} ${c.key}: ${c.from ?? "none"} -> ${c.to ?? "none"}`).join("\n")}</pre>
    </details>
    </>}
  </section>;
}

interface Picked { from: number | null; to: number | null; problem: string | null }

export function AdminBankSnapshots({ levelId, snapshots, compare, picked }: { levelId: string; snapshots: readonly SnapshotMeta[]; compare: CompareView | null; picked: Picked }) {
  // An address that cannot compare shows why, whatever the number of frozen versions.
  const problem = picked.problem && <p role="alert" className="adm-note">{picked.problem}</p>;
  if (snapshots.length === 0) return <>{problem}<p className="adm-empty">No version of this level is frozen yet.</p></>;
  const newest = [...snapshots].sort((a, b) => b.version - a.version);
  return <>
    <table className="adm-table">
      <thead><tr><th scope="col">Version</th><th scope="col">Frozen by</th><th scope="col">When (Pacific)</th><th scope="col">Items</th></tr></thead>
      <tbody>{newest.map((s) => <tr key={s.id}><th scope="row">{s.version}</th><td>{s.frozen_by}</td><td>{when(s.frozen_at)}</td><td>{s.item_count}</td></tr>)}</tbody>
    </table>
    {snapshots.length < 2 ? <>{problem}<p className="adm-empty">Compare needs two frozen versions.</p></> : <>
      <AdminBankCompareForm key={levelId} levelId={levelId} newest={newest} from={picked.from} to={picked.to} />
      {problem}
      {compare && <Changes view={compare} />}
    </>}
  </>;
}
