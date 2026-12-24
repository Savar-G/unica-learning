"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { browserClient } from "@/lib/supabase-browser";
import type { HistoryPage } from "@/lib/scan-history";
import { historyLine } from "@/lib/scan-history-line";
import { extraPracticePages, pageList, type DayRow } from "@/lib/workbook-days";
import type { HistoryListing, HistoryState } from "@/components/scan-history";
import { ParentIcon } from "@/components/parent-icons";
import { StatusTag, type StatusTone } from "@/components/parent-ui";
import "./workbook-days.css";

const STATUS_WORDS = { scanned: "Scanned", to_scan: "To scan", next: "Next" } as const;
const STATUS_TONES: Record<keyof typeof STATUS_WORDS, StatusTone> = { scanned: "good", to_scan: "attention", next: "neutral" };
const REFRESH_MS = 15_000;

type Props = { parent: string; child: string; book: string; weeks: [DayRow[], DayRow[]]; openDay?: number | null; open: boolean; checking?: number };

function useBookPages(parent: string, child: string, book: string, open: boolean, active: boolean): { state: HistoryState; pages: HistoryPage[] } {
  const [loaded, setLoaded] = useState<{ state: HistoryState; pages: HistoryPage[] }>({ state: open ? "loading" : "unavailable", pages: [] });
  const known = useRef<string | null>(null);
  useEffect(() => {
    if (!open || !active) return;
    let live = true, running = false;
    const controller = new AbortController();
    const close = () => { live = false; known.current = null; controller.abort(); setLoaded({ state: "unavailable", pages: [] }); };
    const auth = browserClient().auth.onAuthStateChange((_event, session) => { if (session?.user.id !== parent) close(); });
    const load = async () => {
      if (!live || running) return;
      running = true;
      try {
        const pages: HistoryPage[] = [];
        const cursors = new Set<string>();
        let after: string | null = null, version: string | null = null;
        for (;;) {
          const query = new URLSearchParams({ child, status: "all", workbook: book, all: "1" });
          if (after) query.set("after", after); else if (known.current) query.set("known", known.current);
          const response = await fetch(`/api/account/scans/history?${query}`, { cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]) });
          if (!live) return;
          if ([401, 403, 404].includes(response.status)) { close(); return; }
          if (!response.ok) throw new Error("unavailable");
          const data: HistoryListing = await response.json();
          if (!live || (query.has("known") && data.unchanged)) return;
          if (data.pages.some(page => page.childId !== child || page.workbookId !== book)) { close(); return; }
          if (!after) version = data.version ?? null;
          pages.push(...data.pages);
          after = data.after;
          if (!after) break;
          if (cursors.has(after)) throw new Error("cursor repeated");
          cursors.add(after);
        }
        known.current = version;
        setLoaded({ state: "ready", pages });
      } catch { if (live) { known.current = null; setLoaded({ state: "failed", pages: [] }); } }
      finally { running = false; }
    };
    void load();
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(); }, REFRESH_MS);
    window.addEventListener("pagehide", close);
    return () => { live = false; controller.abort(); clearInterval(timer); auth.data.subscription.unsubscribe(); window.removeEventListener("pagehide", close); };
  }, [parent, child, book, open, active]);
  return loaded;
}

export function WorkbookDays(props: Props) {
  const [openDays, setOpenDays] = useState<ReadonlySet<number>>(() => new Set(props.openDay ? [props.openDay] : []));
  const { state, pages } = useBookPages(props.parent, props.child, props.book, props.open, openDays.size > 0);
  const toggled = (day: number, isOpen: boolean) => setOpenDays(old => {
    if (old.has(day) === isOpen) return old;
    const next = new Set(old); if (isOpen) next.add(day); else next.delete(day);
    return next;
  });
  return <WorkbookDaysView {...props} state={state} pages={pages} onToggle={toggled} />;
}

export function WorkbookDaysView({ book, weeks, openDay = null, state, pages, checking = 0, onToggle }: {
  book: string; weeks: [DayRow[], DayRow[]]; openDay?: number | null; state: HistoryState; pages: HistoryPage[]; checking?: number; onToggle?: (day: number, open: boolean) => void;
}) {
  const extra = extraPracticePages(weeks.flat(), pages, book);
  return <div id="page-history" className="wd">
    {checking > 0 && <p className="wd-check" role="status">Our team is checking {checking === 1 ? "1 page" : `${checking} pages`}</p>}
    {weeks.map((rows, w) => rows.length > 0 && <section key={w} aria-labelledby={`wd-week-${w + 1}`}>
      <h3 className="wd-wk" id={`wd-week-${w + 1}`}>Week {w + 1}</h3>
      <div className="pd-rows">
        {rows.map(row => <DayItem key={row.day} row={row} open={openDay === row.day} book={book} state={state} pages={pages} extra={extra.get(row.day) ?? []} onToggle={onToggle} />)}
      </div>
    </section>)}
  </div>;
}

function DayItem({ row, open, book, state, pages, extra, onToggle }: { row: DayRow; open: boolean; book: string; state: HistoryState; pages: HistoryPage[]; extra: HistoryPage[]; onToggle?: (day: number, open: boolean) => void }) {
  const scanned = row.status === "scanned";
  const tag = row.today && !scanned ? { tone: "attention" as const, word: "Today" } : row.status ? { tone: STATUS_TONES[row.status], word: STATUS_WORDS[row.status] } : null;
  return <details className={`wd-row${scanned ? " is-ok" : ""}${row.today ? " is-now" : ""}`} id={`day-${row.day}`} open={open}
    onToggle={event => onToggle?.(row.day, event.currentTarget.open)}>
    <summary className="pd-row" data-lead={scanned ? "done" : "check"}>
      <span className="pd-row-lead" aria-hidden="true">{scanned && <ParentIcon name="check" size={14} />}</span>
      <span className="pd-row-text"><span className="pd-row-title">Day {row.day} · {row.topic}</span><span className="pd-row-meta">Pages {row.pages[0]} to {row.pages[1]}</span></span>
      {tag && <span className="pd-row-status"><StatusTag tone={tag.tone}>{tag.word}</StatusTag></span>}
      {row.today && scanned && <span className="pd-vh">Today</span>}
      <ParentIcon name="chevron" size={16} className="pd-row-chev wd-chev" />
    </summary>
    <DayPages row={row} book={book} state={state} pages={pages} extra={extra} />
  </details>;
}

function DayPages({ row, book, state, pages, extra }: { row: DayRow; book: string; state: HistoryState; pages: HistoryPage[]; extra: HistoryPage[] }) {
  if (state === "unavailable") return <p className="wd-note" role="status">Page history is not available here.</p>;
  if (state === "failed") return <p className="wd-note" role="alert">We cannot load page history now. Refresh this page to try again.</p>;
  if (state === "loading") return <p className="wd-note" role="status">Loading page history...</p>;
  const byPage = new Map(pages.filter(p => p.workbookId === book).map(p => [p.pageNumber, p]));
  const results = (number: number, page: HistoryPage | undefined, extraPractice: boolean) => <li key={`${extraPractice ? "x" : "p"}${number}`}>
    <span><b>Page {number}</b>{extraPractice && " · Extra practice"}{page ? <>: {historyLine(page)}{page.photo && !page.photoAvailable && <> · Photo no longer available</>}</> : <>: No photo yet</>}</span>
    {page?.photo && <Link className="wd-link" prefetch={false} href={`/account/scan/results/${page.photo}`}
      aria-label={`View page results for workbook ${page.book}, Day ${row.day}, ${extraPractice ? "extra practice " : ""}page ${number}`}>View page results</Link>}
  </li>;
  return <ul className="wd-pages" aria-label={`Day ${row.day} pages, ${pageList(row.requiredPages)}`}>
    {row.requiredPages.map(number => results(number, byPage.get(number), false))}
    {extra.map(page => results(page.pageNumber, page, true))}
  </ul>;
}
