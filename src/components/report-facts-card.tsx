// One number-facts measure of the parent report: accuracy or speed, with its mark (report.tsx, #70).
import type { FactsMeasure } from "@/lib/report-view";

/** Needs practice in sunflower, like Developing; never the tangerine of Needs attention. */
const factsChip = (label: string) => `rpt-chip ${label === "Needs practice" ? "is-developing" : "is-secure"}`;

export function FactsCard({ title, measure }: { title: string; measure: FactsMeasure }) {
  return (
    <div>
      <p className="rpt-k">{title}</p>
      <p className="rpt-nf-v">{measure.big}</p>
      <p className="rpt-nf-d">{measure.detail}</p>
      <span className={factsChip(measure.label)}>{measure.label}</span>
    </div>
  );
}
