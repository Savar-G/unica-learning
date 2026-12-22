export type PlanAction = "start" | "restart";

const LEAD: Record<PlanAction, string> = { start: "By starting the plan", restart: "By restarting the plan" };

export const noticeHref = (version: string) => `/account/maya-notice?version=${encodeURIComponent(version)}`;

export const planAgreement = (action: PlanAction, version: string) => ({
  lead: `${LEAD[action]}, you agree to our `,
  terms: { text: "terms", href: "/terms" },
  and: " and to ",
  notice: { text: "how Maya, our AI Teaching Assistant, works", href: noticeHref(version) },
  end: ".",
});

export function planAgreementMarkdown(action: PlanAction, origin: string, version: string): string {
  const { lead, terms, and, notice, end } = planAgreement(action, version);
  const link = ({ text, href }: { text: string; href: string }) => `[${text}](${origin}${href})`;
  return `${lead}${link(terms)}${and}${link(notice)}${end}`;
}
