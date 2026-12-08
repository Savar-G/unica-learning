// Assessment > Overview (/admin/assessment), option B "Funnel first" on the Doop canvas (06 Admin): the Started ->
// Completed -> Waitlist funnel, one card per grade with where its finished tests placed, then the recent completed
// tests and the waitlist sign-ups side by side (stacked on narrow screens). Server-rendered, no JavaScript. Type comes
// from the admin's own parts (tiles, section heads, tables, chips), so this file adds layout and the placement colours only.
import Link from "next/link";
import { Chip, Table, TestTag } from "@/components/admin";
import { Empty, SectionHead } from "@/components/admin-blocks";
import { assessmentFunnel, gradeCards, minutes, pageOf, placementBucketLabel, placementOf, placementText, type AssessmentOverview } from "@/lib/admin-assessment";
import { gradeLabel } from "@/lib/assessment/grades";
import { CURRICULA, curriculumOf } from "@/lib/signup";
import { when } from "@/lib/admin-view";
import "./admin-assessment.css";

/** Rows per page in each list. */
export const ASSESSMENT_LIST_PAGE = 10;

const n = (v: number) => v.toLocaleString("en-CA");

/** A placement's colour: a floor (any level's), then the levels up the ladder in turn, Clear in green, no result grey. */
export function placementTone(key: string, keys: readonly string[]): string {
  if (key.startsWith("floor:")) return "floor";
  if (key === "clear" || key === "unknown") return key;
  const levels = keys.filter((k) => k.startsWith("level:"));
  return `l${(Math.max(0, levels.indexOf(key)) % 4) + 1}`;
}

export interface ListPages { recent: number; joins: number; href: (pages: { recent?: number; joins?: number }) => string }

export function AssessmentOverviewView({ overview: o, pages }: { overview: AssessmentOverview; pages: ListPages }) {
  if (o.started === 0 && o.waitlist === 0) return <Empty>No tests in this range.</Empty>;
  const funnel = assessmentFunnel(o);
  const cards = gradeCards(o);
  const tone = (key: string) => placementTone(key, o.placementKeys);
  return (
    <>
      <section className="aa-funnel" aria-label="From test to waitlist">
        <dl className="aa-funnel-steps">
          {funnel.map((s) => (
            <div key={s.key} className={`ab-tile aa-step is-${s.key}`}>
              <dt>{s.label}</dt>
              <dd><b>{n(s.value)}</b><span>{s.note}</span></dd>
              <span className="ab-bar-track aa-step-bar" aria-hidden="true"><i style={{ width: `${s.bar}%` }} /></span>
            </div>
          ))}
        </dl>
        <p className="aa-funnel-foot">
          <span><Chip tone="info">{n(o.inProgress)} in progress</Chip> can still resume</span>
          <span><Chip tone="warn">{n(o.abandoned)} abandoned</Chip> past the resume time</span>
          {o.time.rushed > 0 && <span><b>{n(o.time.rushed)} rushed</b> left out of the times</span>}
          {o.unsaved > 0 && <span><b>{n(o.unsaved)} not saved</b> to a family</span>}
          <span className="aa-funnel-time">Median time <b>{minutes(o.time.medianActiveMs)}</b> active, {minutes(o.time.medianWallMs)} wall clock</span>
        </p>
      </section>

      <SectionHead title="By grade" count={`${cards.length} ${cards.length === 1 ? "grade" : "grades"}`}
        actions={o.placementKeys.length > 0 && (
          <span className="aa-legend" aria-label="Placement colours">
            {o.placementKeys.map((k) => <span key={k}><i className={`aa-c-${tone(k)}`} />{placementBucketLabel(k)}</span>)}
          </span>
        )} />
      {cards.length === 0 ? <Empty>No tests started in this range.</Empty> : <ul className="aa-grades" aria-label="Tests by grade">
        {cards.map((c) => (
          <li key={c.grade} className="aa-grade">
            <div className="aa-grade-head"><h3>{c.label}</h3><span className="adm-sub">{c.finished}</span></div>
            <dl className="aa-grade-facts">
              <div><dt className="adm-sub">Median / p90</dt><dd>{c.active}<span className="adm-sub">wall {c.wall}</span></dd></div>
              <div><dt className="adm-sub">Waitlist</dt><dd>{c.waitlist}<span className="adm-sub">{c.open}</span></dd></div>
            </dl>
            {c.segments.length === 0 ? <p className="adm-sub aa-grade-none">No finished tests yet.</p> : <>
              <span className="aa-seg" aria-hidden="true">{c.segments.map((s) => <i key={s.key} className={`aa-c-${tone(s.key)}`} style={{ width: `${s.percent}%` }} />)}</span>
              <ul className="aa-grade-places" aria-label={`Where ${c.label} placed`}>
                {c.segments.map((s) => <li key={s.key}><span><i className={`aa-c-${tone(s.key)}`} />{s.label}</span><b>{n(s.count)}</b></li>)}
              </ul>
            </>}
          </li>
        ))}
      </ul>}

      <div className="aa-lists">
        <RecentTests overview={o} pages={pages} />
        <WaitlistJoins overview={o} pages={pages} />
      </div>
      <p className="adm-note aa-foot">Times leave out clearly rushed tests, as the timing view does. Tests whose report was never saved are deleted after seven days, so 30-day and all-time counts hold only saved tests and the last week&apos;s unsaved ones.</p>
    </>
  );
}

/** A join from before joins kept their attempt: its test is the child's latest one that offered the waitlist. */
const Inferred = () => (
  <span className="adm-sub" title="Joined before sign-ups kept their test: this is the child's latest test whose report offered the waitlist.">inferred</span>
);

function Pager({ label, page, more, total, href }: { label: string; page: number; more: boolean; total: number; href: (page: number) => string }) {
  if (page === 1 && !more) return null;
  const from = (page - 1) * ASSESSMENT_LIST_PAGE + 1;
  const to = Math.min(total, page * ASSESSMENT_LIST_PAGE);
  return (
    <nav className="adm-row aa-pager" aria-label={label}>
      <span className="adm-note">{from > to ? `None past ${n(total)}.` : `${n(from)} to ${n(to)} of ${n(total)}.`}</span>
      {page > 1 && <Link prefetch={false} href={href(page - 1)}>Newer</Link>}
      {more && <Link prefetch={false} href={href(page + 1)}>Older</Link>}
    </nav>
  );
}

function RecentTests({ overview: o, pages }: { overview: AssessmentOverview; pages: ListPages }) {
  const list = pageOf(o.recent, pages.recent, ASSESSMENT_LIST_PAGE);
  return (
    <section aria-labelledby="aa-recent">
      <SectionHead id="aa-recent" title="Recent completed tests" count={n(o.recent.length)} />
      <Table label="Recent completed tests" head={["Finished", "Child", "Placed", "Time", "Waitlist"]} empty="No completed tests in this range.">
        {list.rows.map((r) => (
          <tr key={r.id}>
            <td className="adm-nowrap"><time dateTime={r.completedAt ?? undefined}>{when(r.completedAt)}</time></td>
            <td className="aa-who">
              {r.childId ? <Link prefetch={false} href={`/admin/children/${r.childId}`}>{r.childName ?? "Child"}</Link> : <span className="adm-sub aa-inline">Report not saved</span>}
              <TestTag test={r.isTest} />
              <span className="adm-sub">{gradeLabel(r.grade)}</span>
            </td>
            <td className="aa-placed">{placementText(placementOf(r))}</td>
            <td className="adm-num adm-nowrap">{r.rushed ? <span className="adm-sub aa-inline">Rushed</span> : minutes(r.activeMs)}<span className="adm-sub">wall {minutes(r.wallMs)}</span></td>
            <td>{r.waitlistAt ? <><Chip tone="info">Joined</Chip>{r.waitlistInferred && <Inferred />}</> : <span className="adm-sub aa-inline">-</span>}</td>
          </tr>
        ))}
      </Table>
      <Pager label="Recent tests pages" page={list.page} more={list.more} total={o.recent.length} href={(p) => pages.href({ recent: p })} />
    </section>
  );
}

function WaitlistJoins({ overview: o, pages }: { overview: AssessmentOverview; pages: ListPages }) {
  const list = pageOf(o.joins, pages.joins, ASSESSMENT_LIST_PAGE);
  return (
    <section aria-labelledby="aa-joins">
      <SectionHead id="aa-joins" title="Waitlist sign-ups" count={n(o.joins.length)} line="By the date they joined, so a sign-up can come from a test started before the range." />
      <Table label="Waitlist sign-ups" head={["Joined", "Family", "Placed"]} empty="No waitlist sign-ups from new test reports in this range.">
        {list.rows.map((j) => {
          const province = curriculumOf(j.province);
          return (
            <tr key={j.id}>
              <td className="adm-nowrap"><time dateTime={j.createdAt}>{when(j.createdAt)}</time></td>
              <td className="aa-who">
                <Link prefetch={false} href={`/admin/parents/${j.parentId}`}>{j.parentName ?? "Family"}</Link><TestTag test={j.isTest} />
                <span className="adm-sub">{j.childName ?? "Child"}, {gradeLabel(j.grade)} · {province === "other" ? "Other" : CURRICULA[province]}</span>
              </td>
              <td className="aa-placed">{placementText(placementOf(j))}{j.inferred && <Inferred />}</td>
            </tr>
          );
        })}
      </Table>
      <Pager label="Waitlist pages" page={list.page} more={list.more} total={o.joins.length} href={(p) => pages.href({ joins: p })} />
    </section>
  );
}
