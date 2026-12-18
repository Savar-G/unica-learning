import { REPORT_TEXT_NAME, type ReportModel, type ReviewResult } from "@/lib/assessment";
import type { ReviewInput, WorkReviewer } from "@/lib/work-review";

const name = REPORT_TEXT_NAME;

function defaultReview(input: ReviewInput, score: number): ReviewResult {
  if (input.correct) return { errorType: "none", kind: "none", comment: "Wrote each step in order, and the steps lead to the answer.", score };
  if (input.misconception) {
    const mistake = input.misconception.split(", so ")[0];
    return { errorType: "known mistake", kind: "misunderstanding", comment: `The work matches a common mistake: ${mistake.charAt(0).toLowerCase()}${mistake.slice(1)}.`, score };
  }
  return { errorType: "method", kind: "slip", comment: "Started with the right method, then made a small mistake in a later step.", score };
}

function defaultText(m: ReportModel): string {
  const best = [...m.strands].sort((a, b) => b.correct / Math.max(1, b.total) - a.correct / Math.max(1, a.total))[0];
  const practice = m.strands.filter((s) => s.status !== "secure").map((s) => s.name);
  const sure = (m.work ?? []).find((w) => w.comment && !w.correct);
  return [
    best ? `${best.name} is the strongest area for ${name}, with ${best.correct} of ${best.total} right.` : "",
    practice.length > 0 ? `${practice.join(" and ")} ${practice.length === 1 ? "is the area" : "are the areas"} to practise next.` : "Every area is secure.",
    sure ? `On the whiteboard, ${name}'s work on ${sure.prompt.replace(/\s*=\s*\?\s*$/, "")} shows where a step went wrong.` : "",
  ].filter(Boolean).join(" ");
}

export function fakeReviewer({
  mode = "sure",
  review,
  reportText,
}: {
  mode?: "sure" | "unsure";
  review?: (input: ReviewInput) => ReviewResult | Promise<ReviewResult>;
  reportText?: (model: ReportModel) => string | Promise<string>;
} = {}): WorkReviewer {
  const score = mode === "sure" ? 0.92 : 0.4;
  return {
    model: "fake",
    review: async (input) => (review ? review(input) : defaultReview(input, score)),
    reportText: async (model) => {
      if (reportText) return reportText(model);
      return mode === "sure" ? defaultText(model) : `${defaultText(model)} Overall, ${name} got 97% right.`;
    },
  };
}
