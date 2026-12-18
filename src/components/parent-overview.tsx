import Link from "next/link";
import { HomeSkills } from "@/components/parent-home-skills";
import { SUPPORT_EMAIL, SUPPORT_HREF } from "@/lib/contact";
import type { OverviewView } from "@/lib/parent-view";
import { workbooksDayPath } from "@/lib/parent-shell";
import type { WeekDayState } from "@/lib/parent-week";
import "./parent-option-a.css";
import "./parent-overview.css";

const SR: Record<WeekDayState, string> = { done: "done", today: "today, not done yet", today_done: "today, done", open: "coming up" };

export function OnTheWay({ number }: { number: number }) {
  return <p className="po-way">Workbook {number} is on its way</p>;
}

export const homeHasParts = ({ week, workbook, scanPrompt, skills, highlights }: OverviewView): boolean => !!(week || workbook || scanPrompt || skills || highlights.length);

export function ParentOverview({ overview }: { overview: OverviewView }) {
  const { child, resultPreparing, resultLate, week, workbook, onTheWay, scanPrompt, skills, weekLine, highlights } = overview;
  return (
    <div className="pa-wrap"><div className="pa po">
      {resultPreparing && (
        <section className="pa-card po-preparing-card">
          <p className="po-preparing">
            {resultLate
              ? <>{child.firstName}&apos;s new result is taking longer than it should. Please email <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a> and we will look into it.</>
              : <>{child.firstName}&apos;s new result is being prepared.</>}
          </p>
        </section>
      )}
      {onTheWay !== null && <OnTheWay number={onTheWay} />}
      {(week || workbook || scanPrompt || weekLine) && (
        <div className="po-main">
          {week && (
            <ul className="po-week" aria-label="This week">
              {week.map((d) => (
                <li key={d.label} className={`po-day is-${d.state}`}>
                  <span className="po-dot" aria-hidden="true">{d.state === "done" || d.state === "today_done" ? "✓" : ""}</span>
                  <span aria-hidden="true">{d.label}</span>
                  <span className="pa-vh">{d.label}: {SR[d.state]}</span>
                </li>
              ))}
            </ul>
          )}
          {workbook && (
            <section className="pa-card po-book" aria-labelledby="po-book-k">
              <div>
                <p className="eyebrow" id="po-book-k">Workbook {workbook.number}</p>
                {workbook.levelLabel && <p className="po-way">{workbook.levelLabel}</p>}
                <h2 className="po-n">{workbook.doneDays} of {workbook.totalDays}<small> days done</small></h2>
              </div>
              {workbook.today && (
                <Link className="po-today" href={workbooksDayPath(child.id, workbook.today.day)}>
                  <div><b>{workbook.today.label}</b>{workbook.today.title && <span>{workbook.today.title}</span>}</div>
                  <span className="po-chev" aria-hidden="true">›</span>
                </Link>
              )}
            </section>
          )}
          {weekLine && <p className="po-line"><b>{weekLine.lead}</b> {weekLine.text}</p>}
          {scanPrompt && (
            <div className="pa-card po-scan">
              <div>
                <b>Scan the first pages when they&apos;re done</b>
                <span>{scanPrompt.pages > 0 && <>Day {scanPrompt.day} has {scanPrompt.pages} pages. </>}Any order is fine.</span>
              </div>
              <Link className="pa-scanbtn" href="/account/scan">Scan</Link>
            </div>
          )}
        </div>
      )}
      {(skills || highlights.length > 0) && (
        <div className="po-side">
          {skills && <HomeSkills name={child.firstName} skills={skills} />}
          {highlights.length > 0 && (
            <>
              <div className="pa-sh"><h2>Highlights</h2></div>
              <div className="pa-card po-hl">
                {highlights.map((text) => <p key={text}><span className="po-hl-dot" aria-hidden="true" />{text}</p>)}
              </div>
            </>
          )}
        </div>
      )}
    </div></div>
  );
}
