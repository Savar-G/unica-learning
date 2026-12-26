import Link from "next/link";
import type { ReactNode } from "react";
import { SendLink } from "@/components/account";
import { StartTest } from "@/components/start-test";
import { TrackOnce } from "@/components/track-once";
import { ReportCard, type NewTestOffer, type ReportNextContext } from "@/components/report";
import type { FirstPagesView } from "@/components/report-first-pages";
import type { ProgressPreview } from "@/lib/progress-preview";
import { ReportNextActions } from "@/components/report-next";
import type { StartState } from "@/lib/assessment";
import { familyWhen, formatInZone, zoneForProvince } from "@/lib/family-time";
import { learningPath, type LearningAnswers } from "@/lib/learning-style";
import { freeMonthWords, HOW_IT_WORKS, otherTests, reportAction, testWords, whatHappensNext, type Step } from "@/lib/parent-assessment";
import type { ChildView } from "@/lib/parent-view";
import { NEXT_STEP_ANCHOR, nextStep, reportDate, type ReportView } from "@/lib/report-view";
import type { ReportSrc } from "@/lib/next-step";
import { ParentCard, ParentPage, QuietPanel, StatusTag } from "@/components/parent-ui";
import "./report.css";
import "./parent-assessment.css";
import "./parent-report.css";

export function ParentAlerts({ password, pin, deskError, existing }: { password: boolean; pin: boolean; deskError: boolean; existing: boolean }) {
  return (
    <>
      {password && <p role="status" className="acct-alert acct-saved">Your password is saved.</p>}
      {pin && <p role="status" className="acct-alert acct-saved">Your PIN is saved.</p>}
      {deskError && <p role="status" className="acct-alert">We cannot open the desk right now. Try again in a moment.</p>}
      {existing && <p role="status" className="acct-alert acct-saved">This email already has an account, so the code signed you in. Nothing in your account changed. To add a child, use Add another child.</p>}
    </>
  );
}

function LearnLink({ path, answered, name, forWorkbook }: { path: string; answered: boolean; name: string; forWorkbook: boolean }) {
  return <p className="small"><Link href={path}>{answered ? `How ${name} learns: change answers` : `Tell us how ${name} learns`}</Link>{forWorkbook && " (optional, for Workbook 1)"}</p>;
}

export function ParentReport({ view, child, next, newTest, learning, alerts, tracked, src, nextActions, firstPages = null, progress = null }: {
  view: ReportView;
  child: ChildView;
  next: ReportNextContext;
  newTest: NewTestOffer | null;
  learning: LearningAnswers | null;
  alerts: Parameters<typeof ParentAlerts>[0];
  tracked: boolean;
  src: ReportSrc;
  nextActions?: ReactNode;
  firstPages?: FirstPagesView | null;
  progress?: ProgressPreview | null;
}) {
  const name = view.childName;
  const zone = view.timeZone ?? zoneForProvince(view.province);
  const action = view.model.level.working !== null && reportAction(child.stage, view.model.callToAction);
  const card = action && view.model.callToAction === "card";
  const tests = otherTests(child, view.id, (at) => formatInZone(at, zone, { dateStyle: "long" }));
  const opens = newTest?.state.kind === "opens" ? newTest.state.at : null;
  const startable = newTest?.state.kind === "open" && !child.readOnly;
  const shown = alerts.password || alerts.pin || alerts.deskError || alerts.existing;
  return (
    <ParentPage title={`${name}'s report`} className="prp">
      {tracked && <TrackOnce event="report_open" props={{ src }} />}
      {shown && <div className="pd-legacy support-page"><ParentAlerts {...alerts} /></div>}
      <p className="prp-sub">Finished on {reportDate(view)}.{opens !== null && !child.readOnly && ` The next test opens at ${familyWhen(opens, zone)}.`}</p>
      <div className="pd-legacy support-page">
        <div className="pd-split prp-split">
          <div className="pd-split-main prp-report">
            <ReportCard view={view} next={next} newTest={view.model.reliability && !child.readOnly ? newTest : null} actionBeside firstPages={child.readOnly ? null : firstPages} progress={progress} />
          </div>
          <aside className="pd-split-rail prp-rail" aria-label="Next step">
            {action && (
              <div className="rpt prp-next" id={NEXT_STEP_ANCHOR}>
                {nextActions ?? <ReportNextActions reportId={view.id} step={nextStep(view)} childName={name} province={view.province} src={next.src} asked={next.asked} start={next.start} words={card ? freeMonthWords(name, view.planOffer) : undefined} pinned />}
              </div>
            )}
            <div className="pd-rail-more">
              {card && <ParentCard title="What happens next" labelledBy="prp-after-h"><TestSteps steps={whatHappensNext(name, view.planOffer)} /></ParentCard>}
              {(!child.readOnly || tests.length > 0 || startable) && (
                <QuietPanel className="prp-more">
                  {!child.readOnly && <LearnLink path={learningPath(child.id)} answered={learning !== null} name={name} forWorkbook={card} />}
                  {tests.length > 0 && (
                    <>
                      <h2 className="prp-k">Tests</h2>
                      <ul className="prp-tests">
                        {tests.map((t) => <li key={t.href}><Link href={t.href} aria-current={t.current ? "page" : undefined}>{t.date}{t.current && <StatusTag tone="neutral">Shown</StatusTag>}</Link></li>)}
                      </ul>
                    </>
                  )}
                  {startable && newTest && <Link className="btn ghost prp-new-test" href={newTest.href}>{newTest.label}</Link>}
                </QuietPanel>
              )}
            </div>
          </aside>
        </div>
      </div>
    </ParentPage>
  );
}

function TestSteps({ steps }: { steps: Step[] }) {
  return (
    <ol className="pat-steps">
      {steps.map((s, i) => <li key={s.title}><span className="pat-n" aria-hidden="true">{i + 1}</span><span><b>{s.title}</b><span>{s.detail}</span></span></li>)}
    </ol>
  );
}

export function ParentTestStart({ childId, name, state, when, report, late = false, phone, sent, parentEmail, alerts, learning, children }: {
  childId: string;
  name: string;
  state: StartState;
  when: string;
  report?: string;
  late?: boolean;
  phone: boolean;
  sent: boolean;
  parentEmail: string;
  alerts: Parameters<typeof ParentAlerts>[0];
  learning: { path: string; answered: boolean } | null;
  children?: ReactNode;
}) {
  const words = testWords(state, name, phone);
  const usesLink = phone && state.kind !== "wait";
  const shown = alerts.password || alerts.pin || alerts.deskError || alerts.existing;
  const sample = <p className="pat-sample"><Link className="btn ghost" href="/sample-report">See a sample report</Link></p>;
  const info = state.kind === "wait"
    ? <>
      <ParentCard title={HOW_IT_WORKS(name).heading} labelledBy="pat-how-h"><TestSteps steps={HOW_IT_WORKS(name).steps.slice(0, 2)} /></ParentCard>
      <ParentCard title={words.info.heading} className="pat-wide" labelledBy="pat-info-h"><p className="pat-body">{words.info.text}</p>{sample}</ParentCard>
    </>
    : <ParentCard title={words.info.heading} labelledBy="pat-info-h">
      {words.info.steps ? <TestSteps steps={words.info.steps} /> : <p className="pat-body">{words.info.text}</p>}
      {sample}
    </ParentCard>;
  return (
    <ParentPage title="Assessment" className="pat" actions={<Link className="btn ghost sm" href="/sample-report">See a sample report</Link>}>
      {shown && <div className="pd-legacy support-page"><ParentAlerts {...alerts} /></div>}
      <div className="pat-grid">
        <ParentCard title={`${name}'s math test`} labelledBy="pat-test-h" className="pat-test">
          {usesLink && <TrackOnce event="phone_screen" />}
          <p className="pat-head">{words.title}.</p>
          {words.sub && <p className="pat-body">{words.sub}</p>}
          {words.text && <p className="pat-body">{words.text}</p>}
          {usesLink && sent && <p role="status" className="pat-body">We sent the link for {name} to <b>{parentEmail}</b>.</p>}
          <div className="pat-go">
            {usesLink
              ? <SendLink key={childId} childId={childId} name={name} sent={sent} />
              : <StartTest childId={childId} name={name} state={state} when={when} report={report} late={late} />}
          </div>
          {learning && <p className="pat-learn"><Link href={learning.path}>{learning.answered ? `How ${name} learns: change answers` : `Tell us how ${name} learns`}</Link></p>}
        </ParentCard>
        {info}
      </div>
      {children && <div className="pd-legacy support-page pat-more">{children}</div>}
    </ParentPage>
  );
}
