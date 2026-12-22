"use client";

import { ReferralCard, type ReferralEntryHandle } from "@/components/referral-card";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { Province } from "@/lib/assessment";
import { BOOKING_URL, SUPPORT_EMAIL, SUPPORT_HREF, safeBookingUrl } from "@/lib/contact";
import { CARD_CHECK_ROUTE, CARD_ROUTE, type CardCheckResult, type CardResult, type ReportSrc } from "@/lib/next-step";
import type { FreeMonthWords } from "@/lib/parent-assessment";
import type { NextStep, PlanOption } from "@/lib/report-view";
import { CURRICULA } from "@/lib/signup";
import type { PlanId, SavedPlanId } from "@/lib/site";
import { PlanAgreement } from "@/components/plan-agreement";
import { track } from "@/lib/track";
import { joinReportWaitlist, postNextStep, reportStepSignInPath } from "@/components/report-next-request";
import { getConsent, subscribeConsent, openConsentSettings } from "@/lib/consent";

export interface NextStepStart {
  saved: SavedPlanId | null;
  joined: boolean;
  cancelled: boolean;
}

export type CardState = "choose" | "later" | "saved" | "error" | "checking" | "unknown";
export type WaitState = "join" | "joined" | "error";

export interface ReportNextActionsProps {
  reportId: string;
  step: NextStep;
  childName: string;
  province: Province;
  src: ReportSrc;
  asked: boolean;
  start: NextStepStart;
  words?: FreeMonthWords;
  pinned?: boolean;
}

export function ReportNextActions({ reportId, step, childName, province, src, asked, start, words, pinned = false }: ReportNextActionsProps) {
  const [card, setCard] = useState<CardState>(start.saved ? "saved" : "checking");
  const [checkAttempt, setCheckAttempt] = useState(0);
  const [savedPlan, setSavedPlan] = useState<SavedPlanId | null>(start.saved);
  const [wait, setWait] = useState<WaitState>(start.joined ? "joined" : "join");
  const [busy, setBusy] = useState<PlanId | "waitlist" | null>(null);
  const [announce, setAnnounce] = useState("");
  const sending = useRef(false);
  const referral = useRef<ReferralEntryHandle>(null);
  const cancelled = useRef(start.cancelled);
  const router = useRouter();

  const signInAgain = () => router.push(reportStepSignInPath());

  useEffect(() => {
    if (step.kind !== "card" || start.saved) return;
    let active = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    void fetch(CARD_CHECK_ROUTE, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ report: reportId }), signal: controller.signal,
    })
      .then(async (res) => {
        if (res.status === 401) {
          if (active) router.push(`/sign-in?next=${encodeURIComponent(`${location.pathname}${location.search}${location.hash}`)}`);
          return;
        }
        const result = res.ok ? ((await res.json()) as CardCheckResult) : null;
        if (!active) return;
        if (result?.state === "redirect") {
          if (result.reportUrl !== location.pathname) router.replace(result.reportUrl);
          else router.refresh();
          return;
        }
        if (result?.state === "saved") {
          setSavedPlan(result.plan);
          setCard("saved");
          setAnnounce("Your card is saved.");
        } else setCard(result?.state === "absent" ? "choose" : "unknown");
      })
      .catch(() => { if (active) setCard("unknown"); })
      .finally(() => clearTimeout(timeout));
    return () => { active = false; clearTimeout(timeout); controller.abort(); };
  }, [reportId, step.kind, start.saved, checkAttempt, router]);

  const checkAgain = () => { setCard("checking"); setCheckAttempt((n) => n + 1); };

  useEffect(() => {
    if (!cancelled.current) return;
    cancelled.current = false;
    track("card_cancelled", { src: "report" });
    const qs = new URLSearchParams(location.search);
    qs.delete("card");
    const rest = qs.toString();
    history.replaceState(null, "", `${location.pathname}${rest ? `?${rest}` : ""}${location.hash}`);
  }, []);

  // External (Browsers / bfcache): Back navigation from Stripe Checkout can restore stale bfcache spinner state, so re-check on pageshow.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      setBusy(null);
      sending.current = false;
      if (step.kind === "card" && !start.saved) { setCard("checking"); setCheckAttempt((n) => n + 1); }
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, [step.kind, start.saved]);

  const choose = async (option: PlanOption) => {
    if (sending.current || card === "checking" || card === "unknown") return;
    sending.current = true;
    setBusy(option.plan);
    if (referral.current && !await referral.current.confirm()) { sending.current = false; setBusy(null); return; }
    const { status, result } = await postNextStep<CardResult>(CARD_ROUTE, { report: reportId, plan: option.plan, src });
    if (status === 401) return signInAgain();
    if (result?.ok && result.state === "redirect") {
      window.location.assign(result.reportUrl);
      return;
    }
    const state = result?.ok ? result.state : "error";
    // External (Browsers): page navigation cancels fetch requests, so dispatch via navigator.sendBeacon to survive teardown.
    track("card_start", { plan: option.plan, price: option.price, src, status: state }, { beacon: state === "stripe" });
    if (result?.ok && result.state === "stripe") {
      window.location.assign(result.cardUrl);
      return;
    }
    if (result?.ok && result.state === "saved") setSavedPlan(result.plan);
    setCard(state === "stripe" ? "error" : state);
    setAnnounce(state === "later" ? "We received your plan choice." : state === "saved" ? "Your card is saved." : "");
    setBusy(null);
    sending.current = false;
  };

  const join = async () => {
    if (sending.current) return;
    sending.current = true;
    setBusy("waitlist");
    const result = await joinReportWaitlist(reportId, src, province);
    if (result === "signed_out") return signInAgain();
    const joined = result !== "error";
    setWait(joined ? "joined" : "error");
    setAnnounce(joined ? "You are on the waitlist." : "");
    setBusy(null);
    sending.current = false;
  };

  return <><div>{step.kind === "card" && <ReferralCard entryOnly ref={referral} />}</div><ReportNextView reportId={reportId} step={step} childName={childName} province={province} src={src} asked={asked} start={start} words={words} pinned={pinned}
    card={card} wait={wait} busy={busy} announce={announce} savedPlan={savedPlan} choose={choose} join={join} checkAgain={checkAgain} /></>;
}

export function ReportNextView({ step, childName, province, asked, start, words, pinned = false, card, wait, busy, announce, choose, join, checkAgain }: ReportNextActionsProps & {
  card: CardState; wait: WaitState; busy: PlanId | "waitlist" | null; announce: string; savedPlan: SavedPlanId | null;
  choose: (option: PlanOption) => void; join: () => void; checkAgain: () => void;
}) {
  const help = <>If this keeps happening, email <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a>.</>;
  const spinner = (label: string) => <span className="spin" role="img" aria-label={label} />;
  const go = (action: ReactNode) => (pinned ? <div className="pd-go">{action}</div> : action);

  if (step.kind === "waitlist") {
    const books = province === "other" ? "books for more provinces" : `books for the ${CURRICULA[province]} curriculum`;
    return (
      <div className={`rpt-next is-waitlist${asked ? " is-asked" : ""}`}>
        {wait === "joined" ? <>
          <h3>You are on the waitlist.</h3>
          <p>We will email you when {books} are ready. {childName}&apos;s report stays in your account.</p>
          {pinned && <div className="pd-go pd-go-status"><p>You are on the waitlist.</p></div>}
        </> : <>
          <h3>{step.title}</h3>
          <p>{step.text}</p>
          {go(<>
            {wait === "error" && <p className="rpt-next-note" role="alert">We could not add you to the waitlist. Try again in a moment. {help}</p>}
            <button className="btn" type="button" onClick={() => void join()} disabled={busy !== null} aria-busy={busy === "waitlist"}>
              {busy === "waitlist" ? spinner("Joining the waitlist") : <>Join the waitlist <span className="arr">→</span></>}
            </button>
          </>)}
        </>}
        <p className="sr-only" role="status">{announce}</p>
      </div>
    );
  }

  return (
    <div className={`rpt-next is-card${asked ? " is-asked" : ""}`}>
      {card === "saved" ? <>
        <h3>Card saved</h3>
        <p>{step.familyTerms ?? step.text} To change the plan, email <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a>.</p>
      </> : card === "later" ? <>
        <h3>We received your plan choice.</h3>
        <p>We will email you a link to add your card. You have not been charged.</p>
      </> : <>
        <h3>{words?.title ?? step.title}</h3>
        <p>{step.text}</p>
        {go(<>
        {start.cancelled && card === "choose" && <p className="rpt-next-note">{words?.notSaved ?? "Your card is not saved yet, and nothing was charged. Choose a plan when you are ready."}</p>}
        {card === "checking" && <p className="rpt-next-note" role="status">Checking your card…</p>}
        {card === "unknown" && <div className="rpt-next-note" role="alert">
          <p>We could not check your card. Try again in a moment. {help}</p>
          <button className="btn ghost" type="button" onClick={checkAgain}>Try again</button>
        </div>}
        {card === "error" && <p className="rpt-next-note" role="alert">We could not open the payment page. Nothing was charged. Try again in a moment. {help}</p>}
        <div className="rpt-plans">
          {step.plans.map((option, i) => (
            <button key={option.plan} className={`btn${i < step.plans.length - 1 ? " ghost" : ""}`} type="button" onClick={() => void choose(option)} disabled={busy !== null || card === "checking" || card === "unknown"} aria-busy={busy === option.plan}>
              {busy === option.plan ? spinner("Opening the payment page") : words ? <>{words.button} <span className="arr">→</span></> : option.label}
            </button>
          ))}
        </div>
        <PlanAgreement action="start" className="rpt-small" />
        {words
          ? <p className="rpt-small"><span className="pd-go-long">{words.note}</span><span className="pd-go-short">{words.bar}</span></p>
          : <p className="rpt-small">You add your card and shipping address on a secure payment page. We use the address to ship your workbook.</p>}
        </>)}
      </>}
      <p className="sr-only" role="status">{announce}</p>
    </div>
  );
}

export function BookCall({ call }: { call: { title: string; text: string; button: string } }) {
  const consent = useSyncExternalStore(subscribeConsent, getConsent, () => "unset");
  const booking = safeBookingUrl(BOOKING_URL);
  return (
    <div className="rpt-next rpt-call">
      <h3>{call.title}</h3>
      <p>{call.text}</p>
      {booking ? <>
        {consent === "granted" ? <iframe className="rpt-calendar" title="Book a results call" src={booking} referrerPolicy="no-referrer" />
          : <div className="rpt-calendar-consent"><p>To show the calendar here, accept optional cookies. You can also book in a new tab.</p><button type="button" onClick={openConsentSettings}>Cookie settings</button></div>}
        <a className="rpt-calendar-link" href={booking} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" onClick={() => track("book_call", { src: "report" })}>
          Book your 15-minute results call in a new tab <span className="arr">→</span>
        </a>
      </> : <p>Email us to arrange your results call. <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a></p>}
    </div>
  );
}
