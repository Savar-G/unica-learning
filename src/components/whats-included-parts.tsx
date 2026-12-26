/* eslint-disable @next/next/no-img-element -- fixed-size product mockups; next/image wrappers would break the absolute layout */
import type { ReactNode } from "react";
import "./whats-included-parts.css";

export const ASSETS = "/whats-included";
export const BOOK = `${ASSETS}/book`;
const PAGE_W = 612;
const BOX = { w: 80, h: 40, rows: [173, 313, 453, 593] };

type Answered = { image: string; cols: [number, number]; wrote: number[]; right?: Record<number, number> };
const MARKED: Answered = { image: "leah-page-2", cols: [94, 322], wrote: [25, 45, 27, 43, 36, 48, 34, 29], right: { 1: 35, 5: 32 } };
const FACING: Answered = { image: "leah-page-3", cols: [148, 376], wrote: [26, 25, 47, 48, 18, 39, 59, 33] };

const px = (v: number, s: number) => `${(v * s).toFixed(1)}px`;

function AnsweredPage({ page, width, marks = false, className = "" }: { page: Answered; width: number; marks?: boolean; className?: string }) {
  const s = width / PAGE_W;
  const pencil: ReactNode[] = [];
  const red: ReactNode[] = [];
  page.wrote.forEach((wrote, n) => {
    const x = page.cols[n % 2];
    const y = BOX.rows[Math.floor(n / 2)];
    const dx = (((n * 37) % 7) - 3) * 1.6;
    const rot = (((n * 53) % 5) - 2) * 0.8;
    pencil.push(
      <i key={n} className="wi-hw" style={{ left: px(x + dx, s), top: px(y, s), width: px(BOX.w, s), height: px(BOX.h, s), fontSize: px(36, s), transform: `rotate(${rot}deg)` }}>{wrote}</i>,
    );
    if (!marks) return;
    const right = page.right?.[n];
    if (right) red.push(<i key={`r${n}`} className="wi-ring" style={{ left: px(x - 8, s), top: px(y - 7, s), width: px(BOX.w + 16, s), height: px(BOX.h + 14, s) }} />);
    red.push(
      <i key={`t${n}`} className="wi-tk" style={{ left: px(x + BOX.w + 12, s), top: px(y + 2, s), fontSize: px(38, s) }}>{right ? <>✗<small style={{ fontSize: px(28, s) }}>{right}</small></> : "✓"}</i>,
    );
  });
  const total = page.wrote.length;
  return (
    <div className={`wi-mp ${className}`.trim()} style={{ width }}>
      <img src={`${BOOK}/${page.image}.webp`} alt="" loading="lazy" style={{ aspectRatio: "880 / 1139" }} />
      {pencil}
      {marks && (
        <div className="wi-ml">
          {red}
          <i className="wi-score" style={{ left: px(486, s), top: px(64, s), fontSize: px(42, s), padding: `${px(3, s)} ${px(14, s)}`, borderWidth: px(2.8, s) }}>{total - Object.keys(page.right ?? {}).length}/{total}</i>
        </div>
      )}
    </div>
  );
}

type PageProps = { width: number; marks?: boolean; className?: string };
export const MarkedPage = (props: PageProps) => <AnsweredPage page={MARKED} {...props} />;
export const FacingPage = (props: Omit<PageProps, "marks">) => <AnsweredPage page={FACING} {...props} />;

export function Mark({ className = "" }: { className?: string }) {
  return <div className={`wi-mk ${className}`.trim()} aria-hidden="true">{Array.from({ length: 9 }, (_, i) => <i key={i} />)}</div>;
}

export type Change = { tag: "more" | "new" | "less" | "rev"; label: string; text: string; from: number[] };
export const TAG_LABEL: Record<Change["tag"], string> = { more: "More", new: "New", less: "Less", rev: "Review" };

export function NextCover({ width, alt = "" }: { width: number; alt?: string }) {
  return <img className="wi-cv" src={`${BOOK}/leah-next-cover.webp`} alt={alt} loading="lazy" width={880} height={1139} style={{ width }} />;
}

export function ChangeList({ title, changes }: { title: string; changes: Change[] }) {
  return (
    <div className="wi-cvl">
      <b>{title}</b>
      <ul>
        {changes.map((c) => (
          <li key={c.label}><b className={`wi-t ${c.tag}`}>{TAG_LABEL[c.tag]}</b>{c.text}{c.from.map((n) => <i key={n}>{n}</i>)}</li>
        ))}
      </ul>
    </div>
  );
}
