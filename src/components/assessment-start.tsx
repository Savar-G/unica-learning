"use client";

import { useId, useState, useSyncExternalStore, type ReactNode, type Ref } from "react";
import { flushSync } from "react-dom";
import { PlanAgreement } from "@/components/plan-agreement";
import { ReferralCard, type ReferralEntryHandle } from "@/components/referral-card";
import { useReportNext, type NextStepStart, type ReportNextFlow } from "@/components/report-next";
import type { Province } from "@/lib/assessment";
import type { StartCopy } from "@/lib/assessment-summary";
import { SUPPORT_EMAIL, SUPPORT_HREF } from "@/lib/contact";
import { ADDING_CHARGES_NOTHING, familyPlanWords } from "@/lib/family-plan-words";
import type { ReportSrc } from "@/lib/next-step";
import { browserReferralStorage, referralDraft } from "@/lib/referral-draft";
import { NEXT_STEP_ANCHOR } from "@/lib/report-anchors";
import type { PlanOption } from "@/lib/report-view";
import { track } from "@/lib/track";

export interface AssessmentStartProps {
  kind: "card" | "waitlist";
  reportId: string;
  province: Province;
  src: ReportSrc;
  asked: boolean;
  start: NextStepStart;
  plan: PlanOption | null;
  copy: StartCopy;
  callHref: string | null;
  picture?: ReactNode;
}

type Panel = "price" | "referral";
const noChanges = () => () => {};

export function AssessmentStart(props: AssessmentStartProps) {
  const { referral, flow } = useReportNext({ ...props, step: { kind: props.kind } });
  const [panel, setPanel] = useState<Panel | null | undefined>();
  const keptCode = useSyncExternalStore(noChanges, () => Boolean(referralDraft(browserReferralStorage())), () => false);
  const opening = keptCode ? "referral" : null;

  return <AssessmentStartView {...props} {...flow} referral={referral} panel={panel === undefined ? opening : panel} setPanel={setPanel} />;
}

export function AssessmentStartView({
  kind, asked, start, plan, copy, callHref, picture, card, wait, busy, announce, choose, join, checkAgain, referral, panel, setPanel,
}: AssessmentStartProps & ReportNextFlow & {
  referral?: Ref<ReferralEntryHandle>;
  panel: Panel | null;
  setPanel: (panel: Panel | null) => void;
}) {
  const id = useId();
  const paying = kind === "card";
  const done = paying ? card === "saved" ? copy.done
    : card === "later" ? { title: "We received your plan choice.", text: "We will email you a link to add your card." } : null
    : wait === "joined" ? copy.done : null;
  const waiting = busy !== null || (paying && (card === "checking" || card === "unknown"));
  const selling = !done && (!paying || plan !== null);
  const help = <>If this keeps happening, email <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a>.</>;
  const press = async () => {
    if (!paying) return join();
    if (plan && !await choose(plan)) flushSync(() => setPanel("referral"));
  };
  const toggle = (name: Panel, label: string) => (
    <button type="button" className="pas-link" aria-expanded={panel === name} aria-controls={`${id}-${name}`} onClick={() => setPanel(panel === name ? null : name)}>{label}</button>
  );

  return (
    <>
      <section className={["pas-band", picture && "has-picture", asked && "is-asked"].filter(Boolean).join(" ")} id={NEXT_STEP_ANCHOR} aria-labelledby={`${id}-title`}>
        <div className="pas-band-text">
          <h2 id={`${id}-title`}>{done ? done.title : copy.title}</h2>
          <p className="pas-lead">{done ? done.text : copy.lead}</p>
          {paying && !done && !plan && <p className="pas-note" role="alert">We could not load the price right now. Reload this page to try again. {help}</p>}
          {selling && <div className="pas-go">
            {paying && start.cancelled && card === "choose" && <p className="pas-note">Your card is not saved yet. {familyPlanWords.whenReady}</p>}
            {paying && card === "unknown" && <div className="pas-note" role="alert">
              <p>We could not check your card. Try again in a moment. {help}</p>
              <button className="btn ghost sm" type="button" onClick={checkAgain}>Try again</button>
            </div>}
            {paying && card === "error" && <p className="pas-note" role="alert">We could not open the payment page. Try again in a moment. {help}</p>}
            {!paying && wait === "error" && <p className="pas-note" role="alert">We could not add you to the waitlist. Try again in a moment. {help}</p>}
            <div className="pas-go-row">
              <button className="btn pas-button" type="button" disabled={waiting} aria-busy={busy !== null || undefined} onClick={() => void press()}>
                {busy !== null
                  ? <span className="spin" role="img" aria-label={paying ? "Opening the payment page" : "Joining the waitlist"} />
                  : <>{copy.button} <span className="arr" aria-hidden="true">→</span></>}
              </button>
              {copy.price && <p className="pas-price">{copy.price.lead && <b>{copy.price.lead}</b>} {copy.price.text}</p>}
            </div>
          </div>}
          {selling && paying && <div className="pas-fine"><p>{ADDING_CHARGES_NOTHING}</p><PlanAgreement action="start" /></div>}
          <p className="sr-only" role="status">{paying && card === "checking" ? "Checking your card…" : announce}</p>
        </div>
        {picture}
      </section>
      <div className="pas-more">
        {callHref && <p>Have any questions? <a href={callHref} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" onClick={() => track("book_call", { src: "report" })}>Book a call with our team</a>.</p>}
        {selling && paying && <div className="pas-links">
          {copy.details.length > 0 && toggle("price", "Price details")}
          {toggle("referral", "Have a referral code?")}
        </div>}
        {selling && paying && <>
          <div className="pas-panel" id={`${id}-price`} hidden={panel !== "price"}>{copy.details.map((line) => <p key={line}>{line}</p>)}</div>
          <div className="pas-panel pas-referral" id={`${id}-referral`} hidden={panel !== "referral"}><ReferralCard entryOnly ref={referral} /></div>
        </>}
      </div>
    </>
  );
}
