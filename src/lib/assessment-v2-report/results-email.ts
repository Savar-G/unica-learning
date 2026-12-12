import { emailDocument, emailFooterText, emailSignatureText, type EmailFooter } from "@/lib/email-brand";
import { emailActions, fillWording as fill, fixedWording as word, wordingShows, type EmailFacts, type ReportState, type TopicName, type WordingKey } from "@/lib/report-wording";
import type { ReportCardView } from "./card-view";
import { keepLevelNumber } from "./headline";

interface ResultsEmailInput {
  childName: string | null;
  parentName: string | null;
  state: ReportState;
  facts: EmailFacts;
  card: Pick<ReportCardView, "placement" | "found" | "reach" | "emailHeadline" | "emailComparison" | "emailPlacementDetails"> | null;
  strength: TopicName | null;
  waitlist?: { href: string; label: string } | null;
  links: { report: string; retake: string; dashboard: string; call: string };
}

const ENTITY: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ENTITY[c]);
const textLines = (lines: readonly (string | null | undefined)[]) => lines.filter((line): line is string => Boolean(line));

/** Both formats use the same lines and actions, in the approved order. */
export function renderResultsEmail({ childName, parentName, state, facts, card, strength, links, waitlist }: ResultsEmailInput) {
  const actions = emailActions(state, facts);
  if (!actions) return null;

  const child = childName ?? "your child";
  const rushed = state.rush === "rushed";
  const clear = state.status === "clear";
  const subject = fill(rushed ? "email.subjectRushed" : "email.subject", { child });
  if (!subject) return null;
  const lines = textLines(rushed
    ? [fill(facts.retakeAvailable ? "rushed.body" : "rushed.bodyNoRetake", { child })]
    : clear ? [card?.emailHeadline, card?.emailComparison, ...(card?.emailPlacementDetails ?? [])]
    : [card?.emailHeadline, card?.emailComparison, ...(card?.emailPlacementDetails ?? []), strength && fill("email.strength", { strength }),
      card?.found.cause, card?.reach?.start, card?.placement.foundations]);
  if (!lines.length) return null;

  const action = (key: WordingKey) => {
    switch (key) {
      case "rushed.retake": return { label: word(key), href: links.retake };
      case "next.clearButton": return { label: word(key), href: links.call };
      case "email.dashboard": return { label: fill(key, { child }), href: links.dashboard };
      case "email.button": return { label: fill(key, { child }), href: links.report };
      case "email.buttonPlain": return { label: word(key), href: links.report };
      default: return null;
    }
  };
  const buttons = [actions.button, ...actions.links].flatMap((key) => {
    const item = action(key);
    return item && item.href && item.label ? [{ href: item.href, label: item.label }] : [];
  });
  if (waitlist) buttons.push(waitlist);
  const greeting = fill("email.greeting", { parent: parentName }, { onMissing: () => {} }) ?? word("email.greetingNoName");
  const call = links.call && wordingShows("email.callLine", state, "email") ? fill("email.callLine", { callLink: links.call }) : null;
  const footer: EmailFooter = { why: fill("email.reason", { child }) ?? "", signer: "results-founders" };
  const text = textLines([greeting, ...lines, ...buttons.map(({ label, href }) => `${label}: ${href}`), call,
    emailSignatureText(undefined, footer.signer), emailFooterText(footer)]).join("\n\n");
  const link = (label: string, href: string, primary = false) => `<a href="${esc(href)}" style="${primary
    ? "display:inline-block;background:#2b2622;color:white;text-decoration:none;padding:14px 22px;border-radius:6px;font-weight:600"
    : "color:#252525;overflow-wrap:anywhere;word-break:break-word"}">${esc(label)}</a>`;
  const callHtml = call ? esc(call).replace(esc(links.call), () => link(links.call, links.call)) : "";
  const htmlLines = lines.map((line, index) =>
    esc(!rushed && index === 0 && line === card?.emailHeadline ? keepLevelNumber(line) : line));
  const body = `<tr><td style="padding:0 24px">${[
    ...(greeting ? [esc(greeting)] : []),
    ...htmlLines,
    ...buttons.map(({ label, href }, index) => link(label, href, index === 0)),
    callHtml,
  ].filter(Boolean).map((content) => `<p style="margin:0 0 14px">${content}</p>`).join("")}</td></tr>`;
  // The floor placement can be a heading fragment. Reuse the approved subject for the inbox preview.
  const preview = !rushed && !clear && card?.emailHeadline === null ? subject : lines[0];
  return { subject, text, html: emailDocument({ title: subject, preview, body, footer }) };
}
