import { interestPickerOpen } from "@/lib/learning-style";
import type { ReactNode } from "react";
import Link from "next/link";
import { SendLink } from "@/components/account";
import { StartTest } from "@/components/start-test";
import { TrackOnce } from "@/components/track-once";
import { NoteCard } from "@/components/parent-maya-notes";
import { DeskText, MayaNoticeCard, MayaChatRow, ProgressCard } from "@/components/parent-home-rows";
import type { HomeProgress } from "@/lib/progress-preview-server";
import { ParentAlerts, ParentTestStart } from "@/components/parent-assessment";
import { DeskButton } from "@/components/parent-desk-button";
import { HomeBanner, HomeGreeting, HomeNoChild, ParentHome, homeHasParts } from "@/components/parent-home";
import { ParentPage } from "@/components/parent-ui";
import type { StartState } from "@/lib/assessment";
import { gradeLabel } from "@/lib/assessment/grades";
import { startWhen, type FamilyZone } from "@/lib/family-time";
import { cardAnswered, fromRow, interestPath, INTEREST_QUESTION, learningPath, type LearningRow } from "@/lib/learning-style";
import type { ChatUsage } from "@/lib/maya-chat";
import type { ParentNote } from "@/lib/parent-maya-notes";
import type { ParentDashboard } from "@/lib/parent-dashboard-server";
import type { OverviewView } from "@/lib/parent-view";
import { overviewDesk, pickChild, tabLinks } from "@/lib/parent-shell";
import { CURRICULA, type CurriculumId } from "@/lib/signup";
import { stateFor } from "@/lib/test-attempt";
import type { CurrentWorkbook } from "@/lib/account-workbooks";

type Kid = { id: string; first_name: string; grade: number; province: CurriculumId } & LearningRow;

export interface DashboardHomeProps {
  dashboard: ParentDashboard;
  overview: OverviewView | null;
  kids: readonly Kid[];
  addressChild: string | null;
  phone: boolean;
  sent: boolean;
  parentEmail: string;
  parentName?: string | null;
  now: number;
  timeZone: FamilyZone;
  states: Parameters<typeof stateFor>[0];
  reportFor: (id: string, state: StartState) => string | undefined;
  lateFor: (id: string, state: StartState) => boolean;
  current: ReadonlyMap<string, CurrentWorkbook>;
  chats: ReadonlyMap<string, ChatUsage>;
  notes: ReadonlyMap<string, ParentNote>;
  scansEnabled: boolean;
  noticeDue: boolean;
  alerts: Parameters<typeof ParentAlerts>[0];
  progress?: ReadonlyMap<string, HomeProgress>;
  note?: ReactNode;
  reminder?: ReactNode;
}

function Legacy({ children }: { children: ReactNode }) {
  return <div className="pd-legacy support-page">{children}</div>;
}

export function ParentDashboardHome({ dashboard, overview, kids, addressChild, phone, sent, parentEmail, parentName = null, now, timeZone, states, reportFor, lateFor, current, chats, notes, scansEnabled, noticeDue, alerts, note, reminder, progress }: DashboardHomeProps) {
  const view = pickChild(dashboard.children, addressChild, dashboard.remembered);
  const kid = kids.find((k) => k.id === view?.id);
  const links = tabLinks(view);
  const state = kid && stateFor(states, kid.id);
  const sentHere = sent && kid?.id === kids[0]?.id;
  const mayaHere = !view?.tabs.includes("maya");
  const goal = kid && progress?.get(kid.id);
  const progressCard = goal && <ProgressCard progress={goal} />;
  const scanLink = scansEnabled && !links.some((l) => l.tab === "scan_pages") && <p><Link prefetch={false} className="btn" href="/account/scan">Scan pages <span aria-hidden="true">→</span></Link></p>;
  const interestPrompt = interestPickerOpen() && kid && !view?.readOnly && <p><Link prefetch={false} href={interestPath(kid.id)}>{INTEREST_QUESTION}</Link></p>;
  if (kid && state && view && (view.opensOn === "start_test" || view.opensOn === "continue_or_wait")) {
    return (
      <ParentTestStart childId={kid.id} name={kid.first_name} state={state} when={startWhen(state, timeZone)} report={reportFor(kid.id, state)} late={lateFor(kid.id, state)} phone={phone} sent={sentHere} parentEmail={parentEmail} alerts={alerts} learning={view.reportIds.length > 0 ? { path: learningPath(kid.id), answered: cardAnswered(fromRow(kid)) } : null} reminder={reminder}>
        {note}
        {interestPrompt}
        {progressCard}
        {noticeDue && current.size > 0 && <MayaNoticeCard />}
        {mayaHere && chats.has(kid.id) && <MayaChatRow name={kid.first_name} chat={chats.get(kid.id)!} />}
        {mayaHere && notes.has(kid.id) && <NoteCard note={notes.get(kid.id)!} name={kid.first_name} zone={timeZone} latest />}
        {scanLink}
      </ParentTestStart>
    );
  }
  const notices = (prompt: ReactNode) => <>{reminder}<Legacy>{note}{prompt}<ParentAlerts {...alerts} />{noticeDue && current.size > 0 && <MayaNoticeCard />}</Legacy></>;
  if (!kid || !view) return <HomeNoChild now={now} zone={timeZone} parentName={parentName} notices={notices(null)} />;
  const shown = overview?.child.id === kid.id ? overview : null;
  const home = !!shown && homeHasParts(shown);
  const desk = overviewDesk("/account", view) ? <DeskButton child={view} pinSet={dashboard.pinSet} /> : null;
  const retake = home && goal?.retake && state && state.kind !== "wait" && !view.readOnly && (
    phone
      ? <SendLink childId={kid.id} name={kid.first_name} sent={sentHere} />
      : <StartTest childId={kid.id} name={kid.first_name} state={state} when={startWhen(state, timeZone)} />
  );
  if (home) {
    const learning = view.reportIds.length > 0 && !cardAnswered(fromRow(kid)) ? { href: learningPath(kid.id) } : null;
    return (
      <ParentHome overview={shown} parentName={parentName} now={now} zone={timeZone} pinSet={dashboard.pinSet} learning={learning} desk={desk} notices={notices(interestPrompt)}>
        {(goal?.placement || retake) && <Legacy>{goal?.placement && progressCard}{retake}</Legacy>}
      </ParentHome>
    );
  }
  return (
    <ParentPage title="Home" actions={desk} phoneTitle={false} className="ph-home">
      <HomeGreeting now={now} zone={timeZone} parentName={parentName} />
      {notices(interestPrompt)}
      {shown && <HomeBanner overview={shown} />}
      <Legacy>
        {progressCard}
        {state && (
          <>
            {phone && state.kind !== "wait" && (
              <div className="acct-card acct-phone">
                <TrackOnce event="phone_screen" />
                <h2>Use a laptop or tablet for the test.</h2>
                <p>A phone screen is too small for the test. We email you a sign-in link: open it on the laptop or tablet, and it opens {kid.first_name}&apos;s start screen. The link works once and only for 24 hours.</p>
                {sentHere && <p role="status" className="acct-sent">We sent the link for {kid.first_name} to <b>{parentEmail}</b>.</p>}
              </div>
            )}
            <ul className="acct-kids" id="pd-test">
              <li className="acct-kid">
                <span>
                  <b>The test</b><span className="small">{gradeLabel(kid.grade)}, {CURRICULA[kid.province]}</span>
                  {view.reportIds.length > 0 && <Link prefetch={false} className="small acct-learn" href={learningPath(kid.id)}>
                    {cardAnswered(fromRow(kid)) ? `How ${kid.first_name} learns: change answers` : `Tell us how ${kid.first_name} learns`}
                  </Link>}
                </span>
                {phone && state.kind !== "wait"
                  ? <SendLink key={kid.id} childId={kid.id} name={kid.first_name} sent={sentHere} />
                  : <StartTest childId={kid.id} name={kid.first_name} state={state} when={startWhen(state, timeZone)} report={reportFor(kid.id, state)} late={lateFor(kid.id, state)} />}
                {current.has(kid.id) && <div className="acct-desk"><DeskText name={kid.first_name} workbook={current.get(kid.id)!} pinSet={dashboard.pinSet} /></div>}
                {mayaHere && chats.has(kid.id) && <MayaChatRow name={kid.first_name} chat={chats.get(kid.id)!} />}
                {mayaHere && notes.has(kid.id) && <NoteCard note={notes.get(kid.id)!} name={kid.first_name} zone={timeZone} latest />}
              </li>
            </ul>
          </>
        )}
        {scanLink}
      </Legacy>
    </ParentPage>
  );
}
