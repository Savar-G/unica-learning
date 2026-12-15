import type { ReactNode } from "react";
import type { ReportSection } from "@/lib/report-reading";

export function ReportCardSection({ id, name, title, tone, children }: {
  id: string;
  name: ReportSection;
  title: string | null;
  tone: "findings" | "road" | "action" | "quiet";
  children: ReactNode;
}) {
  return <section className="report-v2-section" data-report-section={name} data-tone={tone} aria-labelledby={id}>
    <h2 id={id}>{title}</h2>
    <div className="report-v2-section-body">{children}</div>
  </section>;
}
