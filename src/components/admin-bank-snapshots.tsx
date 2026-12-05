// Workbooks > Bank check (UNI-270): the frozen versions of a level, and what changed between two of them. A plain GET
// form picks the versions; the page reads both manifests and compareSnapshots lists each item whose hash differs. A pick
// that cannot compare (one version twice, say) shows why and keeps the versions selected.
import { CHANGE_TEXT, KIND_TEXT, type CompareView } from "@/lib/admin-bank-check";
import { when } from "@/lib/admin-view";
import { SNAPSHOT_ITEM_KINDS, type SnapshotMeta } from "@/lib/workbook-v2-bank/types";

function Changes({ view }: { view: CompareView }) {
  const { from, to, changes } = view;
  if (changes.length === 0) return <p role="status">Version {to.version} holds the same content as version {from.version}.</p>;
  return <>
    <p role="status">{changes.length} {changes.length === 1 ? "item differs" : "items differ"} from version {from.version} to version {to.version}. Review only these.</p>
    {SNAPSHOT_ITEM_KINDS.map((kind) => {
      const of = changes.filter((c) => c.kind === kind);
      return of.length === 0 ? null : <section key={kind} aria-label={KIND_TEXT[kind]}>
        <h3>{KIND_TEXT[kind]} ({of.length})</h3>
        {kind === "level" && <p className="rec-quiet">The level settings hold the version&apos;s own name, so they differ in every new version.</p>}
        <table className="adm-table"><tbody>{of.map((c) => <tr key={c.key}><th scope="row">{c.key}</th><td>{CHANGE_TEXT[c.change]}</td></tr>)}</tbody></table>
      </section>;
    })}
    <details className="adm-tech"><summary>Technical details</summary>
      <pre>{changes.map((c) => `${c.kind} ${c.key}: ${c.from ?? "none"} -> ${c.to ?? "none"}`).join("\n")}</pre>
    </details>
  </>;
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
      {/* The key resets the form when a refresh shows another pair, so the form always names the versions of the result. */}
      <form key={`${picked.from}-${picked.to}`} className="adm-filters" method="get" aria-label="Compare two versions">
        <input type="hidden" name="level" value={levelId} />
        <label>From<select name="from" defaultValue={picked.from ?? undefined}>{newest.map((s) => <option key={s.id} value={s.version}>Version {s.version}</option>)}</select></label>
        <label>To<select name="to" defaultValue={picked.to ?? undefined}>{newest.map((s) => <option key={s.id} value={s.version}>Version {s.version}</option>)}</select></label>
        <button type="submit" className="btn ghost adm-btn">Compare</button>
      </form>
      {problem}
      {compare && <Changes view={compare} />}
    </>}
  </>;
}
