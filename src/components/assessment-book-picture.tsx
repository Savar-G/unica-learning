import Image from "next/image";
import type { BookPicture } from "@/lib/assessment-summary";
import { levelLabel } from "@/lib/workbook-v2-bank/level-names";
import "./assessment-book-picture.css";

const SQUARES = ["#ffd23f", "#fff", "#3366f0", "#fff", "#ff6b3d", "#fff", "#16a06a", "#fff", "#b8b2ab"];
const possessive = (name: string) => `${name.charAt(0).toUpperCase()}${name.slice(1)}'s`;

export function AssessmentBookPicture({ childName, level, page, earlierStart }: BookPicture) {
  const label = level && levelLabel(level);
  const cut = label ? label.lastIndexOf(" ") + 1 : 0;
  return (
    <div className="pas-books" aria-hidden="true">
      <Image className="pas-page" src={`/workbook-pages/level-${page}.webp`} alt="" width={560} height={725} unoptimized />
      <div className="pas-cover">
        <span className="pas-cover-brand">Unica Learning<i /></span>
        {label && <span className="pas-cover-level">{label.slice(0, cut)}<b>{label.slice(cut)}</b></span>}
        <span className="pas-cover-book">Book 1</span>
        <span className="pas-cover-foot">
          <span className="pas-cover-grid">{SQUARES.map((color, i) => <i key={i} style={{ background: color }} />)}</span>
          <span className="pas-cover-note">
            <b>Made from {possessive(childName).replace(/^Your child's/, "your child's")} placement test</b>
            {label && <span>{earlierStart ? `Workbook 1 starts in ${label}.` : `The test showed where to start in ${label}.`}</span>}
          </span>
        </span>
      </div>
    </div>
  );
}
