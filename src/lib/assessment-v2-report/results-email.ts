import { parentReportEmail } from "@/lib/founder-emails";

export function renderResultsEmail({ childName, parentName, reportUrl, hasStartingRecommendation = true }: {
  childName: string | null; parentName: string | null; reportUrl: string; hasStartingRecommendation?: boolean;
}) {
  const name = childName?.replace(/\s+/g, " ").trim();
  const child = name || "your child";
  const sentenceChild = name || "Your child";
  const ready = `${sentenceChild}'s math placement report is ready.`;
  const message = hasStartingRecommendation
    ? `${ready} It shows where ${child} should start, what ${child} is already strong at, and what to work on next.`
    : ready;
  return parentReportEmail({
    subject: `${sentenceChild}'s math results are ready`, preview: message, parentName, message, reportUrl,
    label: `See ${child}'s report`,
    why: `You asked for ${child}'s free math placement report on Unica Learning.`,
  });
}
