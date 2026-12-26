import type { ReportCardView } from "@/lib/assessment-v2-report/card-view";
import sample from "./sample-report-card.json";

export function sampleReportCard(childName: string, offer: "plan" | "waitlist"): ReportCardView {
  const card = JSON.parse(JSON.stringify(sample).replaceAll("CHILDNAME", childName)) as ReportCardView;
  return offer === "plan" ? card : { ...card, next: { ...card.next, plan: null } };
}
