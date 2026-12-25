import Link from "next/link";
import type { ReactNode } from "react";
import { ParentIcon } from "@/components/parent-icons";
import { Banner, ListRow, ListRows, ParentCard, ParentPage, StatTile, StatTiles, StatusTag, type BannerTone, type CardAction, type StatTileProps } from "@/components/parent-ui";
import { SUPPORT_EMAIL, SUPPORT_HREF } from "@/lib/contact";
import { formatCalendarDate, formatInZone, partsInZone, type FamilyZone } from "@/lib/family-time";
import { ACCOUNT_PATH, PLAN_PATH, progressPath, workbooksDayPath, workbooksPath } from "@/lib/parent-shell";
import type { OverviewView, SkillItemView } from "@/lib/parent-view";
import type { WeekDay, WeekDayState } from "@/lib/parent-week";
import "./parent-home.css";

const SR: Record<WeekDayState, string> = { done: "done", today: "today, not done yet", today_done: "today, done", open: "coming up" };
const SHORT_NAME = 10;

export function homeGreeting(now: number, zone: FamilyZone, parentName: string | null): { date: string; hello: string } {
  const hour = Number(partsInZone(now, zone, { hour: "numeric", hourCycle: "h23" }).hour);
  const part = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const first = parentName?.trim().split(/\s+/)[0];
  return { date: formatInZone(now, zone, { weekday: "long", month: "long", day: "numeric" }), hello: first ? `${part}, ${first}.` : `${part}.` };
}

export function HomeGreeting({ now, zone, parentName }: { now: number; zone: FamilyZone; parentName: string | null }) {
  const { date, hello } = homeGreeting(now, zone, parentName);
  return <div className="ph-head"><p className="ph-date">{date}</p><p className="ph-hi">{hello}</p></div>;
}

export const homeHasParts = ({ week, workbook, scanPrompt, skills, highlights }: OverviewView): boolean => !!(week || workbook || scanPrompt || skills || highlights.length);

const isDone = (state: WeekDayState) => state === "done" || state === "today_done";
const lowerFirst = (text: string) => `${text.slice(0, 1).toLowerCase()}${text.slice(1)}`;
const dayLabel = (day: string) => formatCalendarDate(day, { month: "short", day: "numeric" });

export function HomeBanner({ overview }: { overview: OverviewView }) {
  const banner = homeBanner(overview);
  return banner && <Banner tone={banner.tone} action={banner.action} prefetch={false}>{banner.text}</Banner>;
}

function homeBanner({ child, resultPreparing, resultLate, onTheWay, week, workbook }: OverviewView): { tone: BannerTone; text: ReactNode; action: CardAction | null } | null {
  const name = child.firstName;
  const workbooks = child.tabs.includes("workbooks") ? workbooksPath(child.id) : null;
  if (resultPreparing && resultLate) return { tone: "attention", text: <>{name}&apos;s new result is taking longer than it should. Please email {SUPPORT_EMAIL} and we will look into it.</>, action: { label: "Email us", href: SUPPORT_HREF } };
  if (resultPreparing) return { tone: "info", text: <>{name}&apos;s new result is being prepared.</>, action: null };
  if (child.readOnly) return { tone: "ended", text: <>{name}&apos;s plan has ended. Past workbooks and progress stay here.</>, action: child.tabs.includes("account") ? { label: "See plans", href: PLAN_PATH } : null };
  if (onTheWay !== null) return { tone: "info", text: <>Workbook {onTheWay} is on its way.</>, action: workbooks ? { label: "See Workbooks", href: workbooks } : null };
  if (!week && !workbook && child.stage === "first_book_coming") return { tone: "info", text: <>{name}&apos;s first workbook is being made. Progress shows here after the first scanned day.</>, action: null };
  return null;
}

function homeTiles({ child, week, weekLine, skills, masteredThisWeek, next, workbook, scanPrompt }: OverviewView): StatTileProps[] {
  if (scanPrompt || !workbook) return [];
  const name = child.firstName;
  const short = name.length <= SHORT_NAME;
  const tiles: StatTileProps[] = [];
  if (week && weekLine) {
    const onTrack = weekLine.lead.startsWith("On track");
    const note = weekLine.lead.replace(/ this week\.$/, "").replace(/\.$/, "");
    const done = String(week.filter((d) => isDone(d.state)).length);
    tiles.push({ label: "This week", value: done, unit: `of ${week.length} days`, note, tone: onTrack ? "good" : "plain", phone: { unit: `of ${week.length}` } });
  }
  if (skills && skills.mastered.length > 0) {
    const value = String(skills.mastered.length);
    tiles.push(masteredThisWeek > 0
      ? { label: "Skills mastered", value, unit: short ? `since ${name} started` : "since starting", note: `${masteredThisWeek} new since Monday`, tone: "good", phone: { unit: "skills", note: `${masteredThisWeek} new this week` } }
      : { label: "Skills mastered", value, unit: "skills", note: short ? `Since ${name} started` : "Since starting", tone: "good" });
  }
  if (skills) {
    const count = skills.needsHelp.length;
    tiles.push(count > 0
      ? { label: "Needs help", value: String(count), unit: count === 1 ? "skill" : "skills", note: skills.needsHelp[0].name, tone: "attention", phone: { note: `${count} to practise` } }
      : { label: "Needs help", value: "0", unit: "skills", note: "Nothing right now", tone: "good" });
  }
  if (next?.kind === "range") {
    tiles.push({ label: "Next workbook, about", value: `${dayLabel(next.earliest)} – ${dayLabel(next.latest)}`, note: `Workbook ${workbook.number}: ${workbook.doneDays} of ${workbook.totalDays} days done`, tone: "plain", wide: true, phone: { label: "Next workbook", note: "Estimated date" } });
  } else if (child.readOnly) {
    tiles.push({ label: `Workbook ${workbook.number}`, value: String(workbook.doneDays), unit: `of ${workbook.totalDays} days`, note: "Last workbook", tone: "plain" });
  }
  return tiles;
}

export function DayCircles({ week }: { week: readonly WeekDay[] }) {
  return (
    <ul className="ph-week" aria-label="This week">
      {week.map((d) => (
        <li key={d.label} className={`ph-day is-${d.state}`}>
          <span className="ph-dot" aria-hidden="true">{isDone(d.state) && <ParentIcon name="check" size={18} />}</span>
          <span aria-hidden="true">{d.label}</span>
          <span className="pd-vh">{d.label}: {SR[d.state]}</span>
        </li>
      ))}
    </ul>
  );
}

function WeekCard({ overview }: { overview: OverviewView }) {
  const { child, week, workbook, scanPrompt, weekLine } = overview;
  if (!week && !scanPrompt) return null;
  const scans = child.tabs.includes("scan_pages") && !child.readOnly;
  const books = child.tabs.includes("workbooks");
  const todayOpen = week?.some((d) => d.state === "today") ?? false;
  const today = workbook?.today ?? null;
  const todayText = today && <>{today.label === "Today" || today.label === "Friday" ? `${today.label}: Day ${today.day}` : today.label}{today.title ? `, ${lowerFirst(today.title)}` : ""}.</>;
  const button = scanPrompt ? "Scan pages" : todayOpen && today && scans ? "Scan today's pages" : null;
  return (
    <ParentCard title={scanPrompt && workbook ? `Workbook ${workbook.number}` : "This week"} prefetch={false} action={books ? { label: "Open workbook", href: workbooksPath(child.id) } : null} className="ph-week-card" labelledBy="ph-week-h">
      {week && <DayCircles week={week} />}
      <p className="ph-sum">
        {scanPrompt ? <><b>Scan the first pages when they&apos;re done.</b> {scanPrompt.pages > 0 && <>Day {scanPrompt.day} has {scanPrompt.pages} pages. </>}Any order is fine.</>
          : todayOpen && todayText ? <>{books ? <Link className="ph-today" href={workbooksDayPath(child.id, today!.day)} prefetch={false}>{todayText}</Link> : <b>{todayText}</b>}{weekLine && <> <span className="ph-line">{weekLine.lead} {weekLine.text}</span></>}</>
          : weekLine ? <span className="ph-line"><b>{weekLine.lead}</b> {weekLine.text}</span>
          : workbook ? <><b>Workbook {workbook.number}:</b> {workbook.doneDays} of {workbook.totalDays} days done.</>
          : null}
      </p>
      {button && <div className="ph-acts"><Link className="btn sm" href="/account/scan" prefetch={false}>{button}</Link></div>}
    </ParentCard>
  );
}

function skillRow(item: SkillItemView, lead: "dot-attention" | "dot-learning", href: string | undefined) {
  const meta = lead === "dot-learning" ? `Learning.${item.sentence ? ` ${item.sentence}` : ""}` : item.sentence;
  return <ListRow key={item.code} lead={lead} title={item.name} meta={meta} prefetch={false} href={href} />;
}

function NeedsHelpCard({ overview }: { overview: OverviewView }) {
  const { child, skills } = overview;
  if (!skills) return null;
  const help = skills.needsHelp.slice(0, 3);
  const learning = skills.learning.slice(0, Math.max(0, 3 - help.length));
  if (!help.length && !learning.length) return null;
  const href = child.tabs.includes("progress") ? progressPath(child.id) : undefined;
  return (
    <ParentCard title="Needs help with" prefetch={false} action={href ? { label: "See progress", href } : null} labelledBy="ph-help-h">
      <ListRows>
        {help.map((item) => skillRow(item, "dot-attention", href))}
        {learning.map((item) => skillRow(item, "dot-learning", href))}
      </ListRows>
    </ParentCard>
  );
}

export interface HomeLearningRow {
  href: string;
}

function TodoCard({ overview, pinSet, learning }: { overview: OverviewView; pinSet: boolean | null; learning: HomeLearningRow | null }) {
  const { child, week, workbook, scanPrompt } = overview;
  const name = child.firstName;
  const scans = child.tabs.includes("scan_pages") && !child.readOnly;
  const today = workbook?.today ?? null;
  const scanToday = !scanPrompt && scans && today && week?.some((d) => d.state === "today");
  const rows: ReactNode[] = [];
  if (scanToday) rows.push(<ListRow key="scan" lead="check" title={`Scan Day ${today.day} when ${name} finishes`} meta="Take a photo of each page with your phone." status={<StatusTag tone="attention">Today</StatusTag>} prefetch={false} href="/account/scan" />);
  if (learning && !child.readOnly) rows.push(<ListRow key="learning" lead="check" title={`Tell us how ${name} learns`} meta={`A few short questions about how ${name} likes to learn.`} status={<StatusTag tone="neutral">Optional</StatusTag>} prefetch={false} href={learning.href} />);
  if (pinSet === false) rows.push(<ListRow key="pin" lead="check" title="Set your PIN" meta={`${name} needs your PIN to leave the desk.`} status={<StatusTag tone="attention">To do</StatusTag>} prefetch={false} href="/account/pin" />);
  if (pinSet === true) rows.push(<ListRow key="pin" lead="done" leadLabel="Done" title="Set your PIN" meta="Leaving the desk needs your PIN." />);
  if (!rows.length) return null;
  return <ParentCard title={!week && !workbook ? "While you wait" : "To do"} labelledBy="ph-todo-h"><ListRows>{rows}</ListRows></ParentCard>;
}

function HighlightsCard({ overview }: { overview: OverviewView }) {
  const { child, highlights } = overview;
  if (!highlights.length) return null;
  const href = child.tabs.includes("progress") ? progressPath(child.id) : undefined;
  return (
    <ParentCard title="Highlights" prefetch={false} action={href ? { label: "See progress", href } : null} className="ph-hl" labelledBy="ph-hl-h">
      <ListRows>{highlights.map((text) => <ListRow key={text} title={text} />)}</ListRows>
    </ParentCard>
  );
}

export interface ParentHomeProps {
  overview: OverviewView;
  parentName: string | null;
  now: number;
  zone: FamilyZone;
  pinSet: boolean | null;
  learning: HomeLearningRow | null;
  desk?: ReactNode;
  notices?: ReactNode;
  children?: ReactNode;
}

export function ParentHome({ overview, parentName, now, zone, pinSet, learning, desk, notices, children }: ParentHomeProps) {
  const tiles = homeTiles(overview);
  return (
    <ParentPage title="Home" actions={desk} phoneTitle={false} className="ph-home">
      <HomeGreeting now={now} zone={zone} parentName={parentName} />
      {notices}
      <HomeBanner overview={overview} />
      {tiles.length > 0 && <StatTiles>{tiles.map((t) => <StatTile key={t.label} {...t} />)}</StatTiles>}
      <div className="ph-grid">
        <WeekCard overview={overview} />
        <NeedsHelpCard overview={overview} />
        <TodoCard overview={overview} pinSet={pinSet} learning={learning} />
        <HighlightsCard overview={overview} />
      </div>
      {children}
    </ParentPage>
  );
}

export function HomeNoChild({ now, zone, parentName, notices }: { now: number; zone: FamilyZone; parentName: string | null; notices?: ReactNode }) {
  return (
    <ParentPage title="Home" phoneTitle={false} className="ph-home">
      <HomeGreeting now={now} zone={zone} parentName={parentName} />
      {notices}
      <div className="ph-grid">
        <ParentCard title="Add your first child" labelledBy="ph-add-h">
          <p className="ph-sum">Add a child in Settings to start. Their workbooks, scans and progress show up here.</p>
          <div className="ph-acts"><Link className="btn sm" href={ACCOUNT_PATH} prefetch={false}>Add a child <span aria-hidden="true">→</span></Link></div>
        </ParentCard>
      </div>
    </ParentPage>
  );
}
