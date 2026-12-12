// The results email for a parent and the separate team alert for a completed legacy assessment.
import { PAUSE_WINDOW, TOO_FAST_MS, type Flag, type HelpAnswer } from "@/lib/assessment";
import { renderResultsEmail } from "@/lib/assessment-v2-report/results-email";
import { teamPlacementNotes } from "@/lib/report-level-copy";
import { resultsDeck } from "@/lib/results-deck";
import type { AiOutcome } from "@/lib/work-review";
import { STATUS_LABEL, comparisonView, factsView, levelName, questionsAndMinutes, type FactsView, type ReportView } from "@/lib/report-view";

/** The parent the report goes to. */
export interface ParentContact {
  name: string;
  email: string;
  phone?: string | null;
}

const ENTITY: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ENTITY[c]);

const factsLine = (f: FactsView) =>
  f.accuracy ? `${f.accuracy.value} (${f.accuracy.label})${f.speed ? `, ${f.speed.value} (${f.speed.label})` : ""}` : (f.note ?? "");

/** Legacy assessments send the same owned-report link as adaptive assessments. */
export function reportEmail({ view, parentName, url }: { view: ReportView; parentName: string; url: string }) {
  return renderResultsEmail({
    childName: view.childName,
    parentName,
    reportUrl: url,
    hasStartingRecommendation: view.model.level.working !== null,
  });
}

const COMPARISON_LABEL = { scale: "grade-level scale only", bands: "bands among Unica children", percentile: "percentile among Unica children" } as const;

const HELP_LABEL: Record<HelpAnswer, string> = { yes: "Yes", "a-little": "A little", no: "No" };

/** "4 min 10 s". */
const duration = (ms: number) => {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)} min ${s % 60} s`;
};

/** A help flag (#71) in plain words, for Savar only. */
function flagText(flag: Flag): string {
  switch (flag.kind) {
    case "helped":
      return `child answered "${HELP_LABEL[flag.answer]}" to "Did anyone help?"`;
    case "too-fast":
      return `${flag.questionIds.length} answer${flag.questionIds.length === 1 ? "" : "s"} under ${TOO_FAST_MS / 1000} seconds, ${flag.right} right (${flag.questionIds.join(", ")})`;
    case "pause-then-perfect":
      return `${duration(flag.pauseMs)} on ${flag.questionId}, then ${PAUSE_WINDOW} right in a row after ${flag.rightBefore} of ${PAUSE_WINDOW} right before`;
  }
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** What the AI step did (#68), in one line for Savar. */
function aiLine(ai: AiOutcome): string {
  if (!ai.on) return "AI review: off (no ASSESSMENT_OPENROUTER_API_KEY). The report has no AI comments and no AI text.";
  const parts = [`${plural(ai.pieces, "piece")} of work`, `${ai.reviewed} reviewed`, `${ai.sure} sure enough to show a comment`];
  if (ai.failed > 0) parts.push(`${ai.failed} failed or timed out`);
  if (ai.skipped > 0) parts.push(`${ai.skipped} over the limit not reviewed`);
  const reviews = ai.error ? `the work could not be loaded (${ai.error}), so nothing was reviewed` : parts.join(", ");
  const stored = ai.saved ? "" : " NOT STORED: the reviews are only in this report.";
  const t = ai.text;
  const text = t.kept
    ? "kept."
    : `${t.problem === "failed" ? `failed (${t.detail})` : `rejected (${t.problem}: ${t.detail})`}, so the report has only its plain sentences.`;
  return `AI review (${ai.model}): ${reviews}.${stored} Report text: ${text}`;
}

/** The alert to Savar for each finished test (D-085): grade, working level, flags and the link, as plain text. */
export function reportAlert({
  view: v,
  parent,
  url,
  flags,
  help = null,
  parentEmail,
  ai,
}: {
  view: ReportView;
  parent: ParentContact;
  url: string;
  /** The placement's help flags (#71). Placements stored before #71 have none. */
  flags: readonly Flag[];
  /** The child's answer to "Did anyone help?" (assessments.help); null when the test did not ask it. */
  help?: HelpAnswer | null;
  /** Legacy callers only. Ignored: the count must come from the stored comparison, not a second query. */
  completedInGrade?: number;
  parentEmail: { sent: true } | { sent: false; reason: string; uncertain?: boolean };
  /** What the AI step did (#68); absent when an earlier run built the report. */
  ai?: AiOutcome;
}) {
  const m = v.model;
  // Savar sees the speed at every grade; the parent's report shows it from grade 5 (D-120).
  const facts = factsView(v, { speed: true });
  const comparison = comparisonView(v);
  const measuredCount = m.comparison.stage === "scale" || comparison ? m.comparison.n : undefined;
  const result = m.level.working === null ? "retake requested" : `working at ${levelName(m.level.working)}`;
  const subject = `Test finished: ${v.childName}, ${levelName(m.level.grade)}, ${result}`;
  const deck = resultsDeck({ parentName: parent.name, month: "", children: [{ view: v }] }).children[0];
  const lines = [
    `Child: ${v.childName}`,
    ...teamPlacementNotes(m, v.province),
    `Did anyone help?: ${help ? `"${HELP_LABEL[help]}"` : "not asked"}`,
    `Flags: ${flags.length ? flags.map(flagText).join("; ") : "none"}`,
    m.helpWarning ? "Help likely: yes. The parent's report does not say so (D-305)." : "Help likely: no",
    `Areas: ${m.strands.map((s) => `${s.name} ${STATUS_LABEL[s.status]} ${s.correct}/${s.total}${s.certainty ? ` ${s.certainty}` : ""}`).join("; ")}`,
    // #189: the reliability note and the rushed wrong answers left out of the score.
    m.reliability ? `Reliability note: yes, ${m.reliability.veryFast} of ${m.reliability.answers} answers very fast. The report offers a new test; the start screen shows when it opens (at once at most once per 30 days, D-108).` : "Reliability note: no",
    ...(m.leftOut ? [`Left out of the score: ${plural(m.leftOut, "rushed wrong answer")}`] : []),
    `Facts: ${facts ? factsLine(facts) : "none"}`,
    ...(ai ? [aiLine(ai)] : []),
    `Questions: ${questionsAndMinutes(v)}`,
    `Comparison: ${COMPARISON_LABEL[m.comparison.stage]} (${measuredCount === undefined ? "no measured cohort stored" : `${measuredCount} eligible children in ${levelName(m.level.grade)}`})`,
    ...(comparison ? [`Comparison result: ${comparison.text}`] : []),
    `FSA line: ${m.fsa ? "shown" : "not shown"}`,
    `Next step: ${m.callToAction}`,
    `Parent: ${parent.name} <${parent.email}>`,
    `Phone: ${parent.phone ?? "Not provided"}`,
    `Call strategy: Start with ${deck.strong.join(", ") || "the child’s strengths"}. Discuss ${deck.fill.join(", ") || "the results and the family’s questions"}. ${deck.book ? `Explain ${deck.book.title}.` : "Discuss the next steps."}`,
    parentEmail.sent ? `Parent email: sent to ${parent.email}` : parentEmail.uncertain
      ? `Parent email: delivery UNKNOWN (${parentEmail.reason}). Check delivery before sending again.`
      : `Parent email: NOT SENT (${parentEmail.reason}). Send the report link by hand.`,
    `Report: ${url}`,
    `Report id: ${v.id}`,
  ];
  const text = lines.join("\n");
  const html = `<div style="white-space:pre-wrap;font-family:sans-serif">${esc(text).replace(parent.phone ? esc(parent.phone) : "\0", parent.phone ? `<a href="tel:${esc(parent.phone)}">${esc(parent.phone)}</a>` : "").replace(esc(url), `<a href="${esc(url)}">${esc(url)}</a>`)}</div>`;
  return { subject, text, html };
}
