import type { MouseEventHandler, ReactNode } from "react";
import Image from "next/image";
import { retakeLine } from "@/lib/scan-day-strip";
import { PHOTO_PROBLEM_TEXT, type PhotoProblem } from "@/lib/scan-photo-check-text";
import { refusalCopy, type StackTile } from "@/lib/scan-stack";

export type ScanRetakeOptions = {
  angleRetakeCopy?: boolean;
  retakeThumbnail?: boolean;
};

/** A good photo: the whole page fills the frame, its four corners and the small code in view. */
const GOOD_PHOTO = <svg viewBox="0 0 90 120" role="img" aria-label="A good photo: the whole page fills the photo, with all four corners and the small code in view">
  <rect width="90" height="120" fill="#55555c" /><rect x="6" y="6" width="78" height="108" fill="#fff" />
  <path d="M10 18V10h8M72 10h8v8M10 102v8h8M72 110h8v-8" fill="none" stroke="#111" strokeWidth="2" />
  <path d="M20 26h30M20 36h44M20 46h36M20 56h44M20 66h28" stroke="#c9c9cf" strokeWidth="3" />
  <rect x="14" y="88" width="14" height="14" fill="#111" /><rect x="17" y="91" width="4" height="4" fill="#fff" /><rect x="22" y="96" width="3" height="3" fill="#fff" />
</svg>;

export function ScanRetakeCard({ tile, thumb, showThumbnail, remaining, next, onOpen, guidance, problem, children }: {
  tile: StackTile;
  thumb?: string;
  showThumbnail: boolean;
  remaining: number;
  next?: { position: number; total: number; onClick: () => void };
  onOpen: MouseEventHandler<HTMLButtonElement>;
  guidance?: string;
  problem?: PhotoProblem;
  children: ReactNode;
}) {
  const checking = tile.status === "checking";
  const copy = tile.refusal ? refusalCopy(tile.refusal) : null;
  const instruction = problem ? PHOTO_PROBLEM_TEXT[problem] : guidance ?? (copy ? `${copy.title} ${copy.action}` : "");
  const openLabel = `Open your photo of ${tile.title}`;
  const title = showThumbnail ? <b>{tile.title}</b>
    : <button type="button" className="scan-link" onClick={onOpen} aria-label={openLabel}>{tile.title}</button>;
  return <section className="scan-need" aria-label={checking ? "Checking your new photo" : "Pages that need another photo"}>
    <div className="scan-need-h">
      <h2>{checking ? `Checking your new photo of ${tile.label.toLowerCase()}…` : retakeLine(remaining)}</h2>
      {next && <button type="button" className="scan-link" onClick={next.onClick}>Next ({next.position} of {next.total})</button>}
    </div>
    <p className="scan-need-title" role={checking ? "status" : undefined}>
      {checking ? <><span className="scan-spin" aria-hidden="true" /> <b>{tile.reason}</b></> : title}
      {tile.reason && !guidance && !checking ? ` · ${tile.reason}` : ""}
    </p>
    <div className="scan-pair">
      {showThumbnail && <figure>
        <button type="button" className={guidance ? "scan-pair-ph scan-pair-source" : "scan-pair-ph"} onClick={onOpen} aria-label={openLabel}>
          {thumb ? <Image unoptimized width={300} height={400} src={thumb} alt="" /> : <span className="scan-ph-empty" />}
        </button>
        <figcaption>Your photo</figcaption>
      </figure>}
      <figure><span className="scan-pair-ph">{GOOD_PHOTO}</span><figcaption>Like this</figcaption></figure>
    </div>
    <p>{instruction}</p>
    {children}
  </section>;
}
