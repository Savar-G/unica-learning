import { parentReportEmail } from "@/lib/founder-emails";

export function renderResultsEmail({ childName, parentName, reportUrl }: {
  childName: string | null; parentName: string | null; reportUrl: string;
}) {
  const name = childName?.replace(/\s+/g, " ").trim();
  const child = name || "your child";
  const sentenceChild = name || "Your child";
  const message = `${sentenceChild}'s math placement report is ready. It shows where ${child} should start, what ${child} is already strong at, and what to work on next.`;
  return parentReportEmail({
    subject: `${sentenceChild}'s math results are ready`, preview: message, parentName, message, reportUrl,
    label: `See ${child}'s report`,
    why: `You asked for ${child}'s free math placement report on Unica Learning.`,
  });
}
