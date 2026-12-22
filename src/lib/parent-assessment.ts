import { PLANS } from "@/lib/site";
import { familyPlanWords as w, firstPaymentWords, type FamilyPlanOffer } from "@/lib/family-plan-words";
import type { StartState } from "@/lib/assessment";
import type { ChildStage } from "@/lib/child-stage";
import type { ChildView } from "@/lib/parent-view";
import { reportPath } from "@/lib/report-view";

const CARRIED: Record<string, string> = { password: "1", pin: "1", existing: "1", desk: "error" };

export function openingPath(
  child: Pick<ChildView, "opensOn" | "reportIds"> & Partial<Pick<ChildView, "finishedTests">>,
  query: Readonly<Record<string, unknown>>,
  v2?: { state?: StartState; report?: { path: string; completedAt: number }; v1CompletedAt?: number },
): string | null {
  if (v2?.state?.kind === "resume" || v2?.state?.kind === "finish") return null;
  const opensOnReport = child.opensOn === "report_start_free_month" || child.opensOn === "report_waitlist";
  const v1Path = opensOnReport && child.reportIds[0] ? reportPath(child.reportIds[0]) : null;
  const v2Path = v2?.report && (opensOnReport || child.opensOn === "start_test") ? v2.report.path : null;
  const validAt = (n: number | undefined) => (typeof n === "number" && !Number.isNaN(n) ? n : undefined);
  const v1At = validAt(v2?.v1CompletedAt) ?? validAt(child.finishedTests?.[0]?.finishedAt);
  const target = v2Path && (!v1Path || !(v1At !== undefined && v1At >= v2!.report!.completedAt)) ? v2Path : v1Path;
  if (!target) return null;
  const carried = Object.entries(CARRIED).filter(([key, value]) => query[key] === value);
  const qs = new URLSearchParams(carried).toString();
  return `${target}${qs ? `?${qs}` : ""}`;
}

export function reportAction(stage: ChildStage, callToAction: "card" | "waitlist"): boolean {
  if (stage === "report_ready_bc") return callToAction === "card";
  if (stage === "report_ready_waitlist") return callToAction === "waitlist";
  return stage === "test_running";
}

export interface TestLink {
  href: string;
  date: string;
  current: boolean;
}

export function otherTests(child: Pick<ChildView, "finishedTests">, reportId: string, date: (at: number) => string): TestLink[] {
  if (child.finishedTests.length < 2) return [];
  return child.finishedTests.map((t) => ({ href: reportPath(t.reportId), date: date(t.finishedAt), current: t.reportId === reportId }));
}

export interface FreeMonthWords {
  title: string;
  button: string;
  note: string;
  bar: string;
  notSaved: string;
}

export const freeMonthWords = (name: string, offer: FamilyPlanOffer | null = { monthly: PLANS.one.price, window: "none" }): FreeMonthWords => ({
  title: w.reportHeading(name),
  button: w.reportButton,
  note: "You add your card and shipping address on a secure payment page. Nothing is charged today.",
  bar: `Nothing is charged today. ${firstPaymentWords(offer)}`,
  notSaved: `Your card is not saved yet, and nothing was charged. ${w.whenReady}`,
});

export interface Step {
  title: string;
  detail: string;
}

export const whatHappensNext = (name: string, offer: FamilyPlanOffer | null = { monthly: PLANS.one.price, window: "none" }): Step[] => [
  { title: "We make Workbook 1", detail: `From this report, for ${name} only.` },
  { title: "We mail it to your home", detail: "Delivery within Canada is included." },
  { title: w.arrivalHeading, detail: firstPaymentWords(offer) },
];

export interface TestWords {
  sub: string | null;
  title: string;
  text: string | null;
  info: { heading: string; steps: Step[]; text?: undefined } | { heading: string; text: string; steps?: undefined };
}

export const HOW_IT_WORKS = (name: string) => ({
  heading: "How it works",
  steps: [
    { title: `${name} takes the test`, detail: "On a laptop or tablet, alone, in one sitting." },
    { title: "You get the report", detail: `By email, within minutes. It shows ${name}'s math level and the gaps to work on.` },
    { title: "You choose what comes next", detail: "For the BC curriculum, start the plan from the report. You won't pay anything until the workbooks are ready to order." },
  ],
});

export function testWords(state: StartState, name: string, phone: boolean): TestWords {
  const place = phone && state.kind !== "wait" ? `A phone screen is too small for the test. We email you a sign-in link: open it on the laptop or tablet, and it opens ${name}'s start screen. The link works once and only for 24 hours.` : null;
  switch (state.kind) {
    case "wait":
      return {
        sub: null,
        title: `${name} finished the test`,
        text: null,
        info: { heading: "What the report shows", text: `The level ${name} works at, each area of math, the topics ${name} has secure and the ones to work on, with one of ${name}'s answers for each.` },
      };
    case "resume":
    case "finish":
      return {
        sub: null,
        title: state.kind === "resume" ? `${name}'s test is open` : `${name}'s answers are in`,
        text: place,
        info: {
          heading: "While the test is open",
          steps: [
            { title: "The answers are saved", detail: `${name} can stop and continue later.` },
            { title: "It closes after 24 hours", detail: "A test that is not finished by then closes. The new test has new questions." },
          ],
        },
      };
    case "expired":
      return { sub: null, title: `Start ${name}'s test again`, text: place, info: HOW_IT_WORKS(name) };
    case "start":
      return {
        sub: `Free. The report shows the level ${name} works at and the skills to work on next.`,
        title: `Start ${name}'s free math test`,
        text: place ?? `${name} takes the test alone, on this device, in one sitting. Start when ${name} is ready.`,
        info: HOW_IT_WORKS(name),
      };
  }
}
