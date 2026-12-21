import Link from "next/link";
import type { ReactNode } from "react";
import { ListRow, ListRows, ParentCard, ParentPage } from "@/components/parent-ui";
import { formatCalendarDate } from "@/lib/family-time";
import { workbookAnswersPath } from "@/lib/parent-workbook-answers";
import { workbookPath, workbooksPath } from "@/lib/parent-shell";
import { scanPagePath } from "@/lib/scan-tab";
import type { CurrentWorkbookView, ShippedBookView, WorkbooksView } from "@/lib/parent-view";
import { mainBook, minutesLine, type BookDays } from "@/lib/workbook-days";
import "./parent-option-a.css";
import "./parent-workbooks.css";

const shortDate = (day: string) => formatCalendarDate(day, { month: "short", day: "numeric" });

function deliveryLine(book: ShippedBookView, delivery: CurrentWorkbookView | null): string {
  if (book.deliveredOn) return `Delivered ${shortDate(book.deliveredOn)}`;
  if (delivery?.delivery?.method === "hand") return "We will contact you to arrange delivery by hand.";
  return book.shippedOn ? `On its way. Sent ${shortDate(book.shippedOn)}.` : "On its way.";
}

function BookFacts({ book, days, showDay, level }: { book: ShippedBookView; days: BookDays; showDay: boolean; level: string | null }) {
  const delivered = book.deliveredOn !== null;
  const today = days.rows.find(row => row.today);
  return (
    <p className="wb-facts">
      {level && <span>{level}</span>}
      {delivered && showDay && <span><b>Day {days.day} of {days.rows.length}</b>{today?.day === days.day ? " · today" : days.topic ? ` · ${days.topic}` : ""}</span>}
      {delivered && !days.scansUnknown && <span><b>{days.scanned} of {days.total}</b> pages scanned</span>}
      <span>{minutesLine(days.minutes)}</span>
      <span>5 days a week</span>
      <span>Days 1 to {days.rows.length} in order</span>
    </p>
  );
}

export function BookCard({ child, book, days, showDay, delivery = null, scan, below }: {
  child: WorkbooksView["child"]; book: ShippedBookView; days: BookDays | null; showDay: boolean; delivery?: CurrentWorkbookView | null; scan?: ReactNode; below?: ReactNode;
}) {
  const delivered = book.deliveredOn !== null;
  const level = (showDay ? book.levelLabel : book.historyLevelLabel) ?? null;
  const showSub = !delivered || !days || !showDay;
  return (
    <ParentCard title={`Workbook ${book.number}`} action={delivered ? { label: "Answer key", href: workbookAnswersPath(child.id, book.id) } : null} className="wb-book" labelledBy={`wb-book-${book.number}`}>
      {days ? <BookFacts book={book} days={days} showDay={showDay} level={level} /> : level && <p className="wb-facts"><span>{level}</span></p>}
      {showSub && <p className="wb-sub">{deliveryLine(book, delivery)}</p>}
      {!delivered && <p className="wb-sub">Each answer key opens after we confirm that workbook has arrived.</p>}
      {days && delivered && days.scansUnknown && <p className="wb-sub" role="status">Scan status unavailable right now.</p>}
      {days && delivered && !days.scansUnknown && (
        <div className="wb-bar" role="progressbar" aria-label={`Workbook ${book.number} pages scanned`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={days.percent}><i style={{ width: `${days.percent}%` }} /></div>
      )}
      {scan}
      {below}
    </ParentCard>
  );
}

function DaysCard({ days, list }: { days: BookDays | null; list: ReactNode }) {
  if (!list) return null;
  if (!days) return <ParentCard title="Pages" className="wb-days" labelledBy="wb-pages-h">{list}</ParentCard>;
  return (
    <ParentCard title="Days" className="wb-days" labelledBy="wb-days-h">
      {list}
      <details className="wb-guide">
        <summary><span>How to follow the {days.rows.length} days</span><span className="wb-guide-chev" aria-hidden="true">›</span></summary>
        <p>Pick 5 days a week that work for your family, for example Monday to Friday, and do the days in order. The days off are for rest. Extra practice is optional.</p>
      </details>
    </ParentCard>
  );
}

function TrackingCard({ current }: { current: CurrentWorkbookView }) {
  if (current.delivery?.method !== "mail" || current.deliveredOn) return null;
  return (
    <ParentCard title={`Tracking for workbook ${current.number}`} className="wb-track" labelledBy="wb-track">
      <dl>
        <dt>Carrier</dt><dd>{current.delivery.carrier}</dd>
        <dt>Tracking number</dt><dd>{current.delivery.trackingNumber}</dd>
      </dl>
      {current.delivery.trackingUrl && <a className="btn ghost sm wb-track-link" href={current.delivery.trackingUrl} target="_blank" rel="noopener noreferrer">Track the package <span aria-hidden="true">↗</span></a>}
    </ParentCard>
  );
}

function scanGap(book: ShippedBookView | null, days: BookDays | null, scanOpen: boolean) {
  const gap = scanOpen && book?.deliveredOn && days?.gap ? days.gap : null;
  return gap && book ? { href: scanPagePath(book.id, gap.pages[0]), label: `Scan Day ${gap.day}` } : null;
}

function scanAction(book: ShippedBookView | null, days: BookDays | null, scanOpen: boolean): ReactNode {
  if (!scanOpen) return null;
  const gap = scanGap(book, days, scanOpen);
  return gap
    ? <Link className="btn ghost sm" href={gap.href} aria-label={gap.label}>Scan pages</Link>
    : <Link className="btn ghost sm" href="/account/scan">Scan pages</Link>;
}

function PhoneScan({ book, days, scanOpen }: { book: ShippedBookView | null; days: BookDays | null; scanOpen: boolean }) {
  const gap = scanGap(book, days, scanOpen);
  return gap && <Link className="btn ghost wb-scan-phone" href={gap.href} aria-label={gap.label}>Scan pages</Link>;
}

export function ParentWorkbooks({ view, days, list, scanOpen, pace = null }: { view: WorkbooksView; days: BookDays | null; list: ReactNode; scanOpen: boolean; pace?: ReactNode }) {
  const { child, current, next, books } = view;
  const main = mainBook(books);
  const others = books.filter(b => b.id !== main?.id);
  const nextLine = next.kind === "range"
    ? <p className="wb-next"><b>Next workbook:</b> about {shortDate(next.earliest)} to {shortDate(next.latest)}.</p>
    : next.kind === "past_estimate" ? <p className="wb-next"><b>Next workbook:</b> later than our estimate. We will email you when it is on its way.</p> : null;
  return (
    <ParentPage title="Workbooks" actions={scanAction(main, days, scanOpen)} className="wb">
      {main ? <BookCard child={child} book={main} days={days} showDay delivery={current?.id === main.id ? current : null} scan={<PhoneScan book={main} days={days} scanOpen={scanOpen} />} below={nextLine} /> : (
        <ParentCard title="First workbook" className="wb-book" labelledBy="wb-first">
          <p className="wb-sub">Not sent yet</p>
          <p className="wb-sub">We will email you when {child.firstName}&apos;s first workbook is on its way.</p>
        </ParentCard>
      )}
      {pace && <div className="pd-legacy support-page wb-pace"><div className="pa">{pace}</div></div>}
      {current && <TrackingCard current={current} />}
      {(list || others.length > 0) && (
        <div className={list && others.length > 0 ? "wb-cols" : "wb-cols is-one"}>
          <DaysCard days={days} list={list} />
          {others.length > 0 && (
            <ParentCard title={others.every(b => b.deliveredOn && main && b.number < main.number) ? "Past workbooks" : "Other workbooks"} className="wb-past" labelledBy="wb-past-h">
              <ListRows>
                {others.map(b => (
                  <ListRow key={b.id} title={`Workbook ${b.number}`} href={workbookPath(child.id, b.id)}
                    meta={[b.historyLevelLabel, b.deliveredOn ? `Delivered ${shortDate(b.deliveredOn)}` : "On its way"].filter(Boolean).join(" · ")} />
                ))}
              </ListRows>
            </ParentCard>
          )}
        </div>
      )}
    </ParentPage>
  );
}

export function ParentWorkbookBook({ child, book, days, list, scanOpen, current }: { child: WorkbooksView["child"]; book: ShippedBookView; days: BookDays | null; list: ReactNode; scanOpen: boolean; current: boolean }) {
  return (
    <ParentPage title={`Workbook ${book.number}`} parent={{ label: "Workbooks", href: workbooksPath(child.id) }} actions={current ? scanAction(book, days, scanOpen) : null} className="wb">
      <BookCard child={child} book={book} days={days} showDay={current} scan={current ? <PhoneScan book={book} days={days} scanOpen={scanOpen} /> : null} />
      {list && <div className="wb-cols is-one"><DaysCard days={days} list={list} /></div>}
    </ParentPage>
  );
}
