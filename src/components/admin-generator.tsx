import type { AdminSession, AuditEntry } from "@/lib/admin-store";

export type Generator = "v1" | "v2";
export const SCAN_COVERAGE_ACTION = "next-book-scan-coverage";

export const generatorOf = (value: string | null | undefined): Generator => value === "v2" ? "v2" : "v1";
export const GENERATOR_TEXT: Readonly<Record<Generator, string>> = { v1: "v1 generator", v2: "v2 book job" };

export async function loadWorkbookGenerator(a: AdminSession, workbookId: string): Promise<Generator> {
  const { data, error } = await a.db.from("workbooks").select("generator").eq("id", workbookId).maybeSingle();
  if (error) throw new Error("workbook generator read");
  return generatorOf(data?.generator);
}

export function scanCoverageNotices(audit: readonly AuditEntry[]): string[] {
  const notices = audit.find((e) => e.action === SCAN_COVERAGE_ACTION)?.detail.notices;
  return Array.isArray(notices) ? notices.filter((n): n is string => typeof n === "string") : [];
}

export function ScanCoverageNotice({ audit }: { audit: readonly AuditEntry[] }) {
  const notices = scanCoverageNotices(audit);
  if (notices.length === 0) return null;
  return (
    <section className="adm-note" role="status" aria-label="Scan coverage notice">
      <b>Check before you approve: the book before this one had less than half of its pages scanned.</b> The plan repeats the sheets below one time.
      <ul>{notices.map((n, i) => <li key={i}>{n}</li>)}</ul>
    </section>
  );
}
