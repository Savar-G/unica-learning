// Assessment > Placement check (UNI-334): the summary by start level, each child's start against their Week 1 first tries,
// and the test questions whose answers disagree with the Workbook 1 marks. Server-rendered from one read; nothing on
// this page refreshes itself. Question ids only, never a question's words.
import Link from "next/link";
import { Chip, Table, type Tone } from "@/components/admin";
import { Empty, SectionHead, Tiles } from "@/components/admin-blocks";
import { BAND_TEXT, PENDING_TEXT, type PlacementBand, type PlacementCheck } from "@/lib/admin-placement-check";
import { when } from "@/lib/admin-view";
import "./admin-pages.css";

const BAND_TONE: Record<PlacementBand, Tone> = { started_right: "ok", too_high: "bad", too_low: "warn", pending: "muted" };
const n = (v: number) => v.toLocaleString("en-CA");

export const BandChip = ({ band }: { band: PlacementBand }) => <Chip tone={BAND_TONE[band]}>{BAND_TEXT[band]}</Chip>;

export function PlacementCheckView({ check }: { check: PlacementCheck }) {
  const { config, totals } = check;
  const range = `${config.startedRightMinPercent}% to ${config.startedRightMaxPercent}%`;
  return <>
    <Tiles label="Placement check summary" tiles={[
      { key: "children", label: "Children checked", value: n(totals.children), sub: "With a v2 test that chose a start" },
      { key: "right", label: BAND_TEXT.started_right, value: n(totals.started_right), sub: `${range} mastered on the first try`, tone: totals.started_right ? "ok" : null },
      { key: "high", label: BAND_TEXT.too_high, value: n(totals.too_high), sub: `Under ${config.startedRightMinPercent}% mastered`, tone: totals.too_high ? "bad" : null },
      { key: "low", label: BAND_TEXT.too_low, value: n(totals.too_low), sub: `Over ${config.startedRightMaxPercent}% mastered`, tone: totals.too_low ? "warn" : null },
      { key: "pending", label: "Waiting", value: n(totals.pending), sub: `Fewer than ${config.minMarkedSheets} marked Week 1 sheets` },
    ]} />

    {totals.children === 0 ? <Empty>No child has a finished v2 placement test with a start yet. Children show here once a test chooses their start.</Empty> : <>
      <section className="ap-card" aria-labelledby="pc-levels">
        <SectionHead id="pc-levels" title="By start level" count={n(check.levels.length)} line="The level the test started each child in. Waiting children have no band yet." />
        <Table label="Placement check by start level" head={["Start level", BAND_TEXT.started_right, BAND_TEXT.too_high, BAND_TEXT.too_low, "Waiting", "Children"]} empty="No levels to show.">
          {check.levels.map((l) => <tr key={l.levelId}>
            <td>{l.label}</td><td>{n(l.started_right)}</td><td>{n(l.too_high)}</td><td>{n(l.too_low)}</td><td>{n(l.pending)}</td><td>{n(l.total)}</td>
          </tr>)}
        </Table>
      </section>

      <section className="ap-card" aria-labelledby="pc-children">
        <SectionHead id="pc-children" title="Children" count={n(check.children.length)}
          line={`First tries on the first ${config.week1Days} days of Workbook 1. Only sheets with a mastered or repeat result count as marked.`} />
        <Table label="Children's start and Week 1 first tries" head={["Child", "Start the test chose", "Test finished", "Week 1 first tries", "Band", "Technical details"]} empty="No children to show.">
          {check.children.map((c) => <tr key={c.childId}>
            <td><Link prefetch={false} href={`/admin/children/${c.childId}`}>{c.name}</Link></td>
            <td>{c.startLevel}, topic {c.start.topicId}</td>
            <td><time dateTime={c.testedAt}>{when(c.testedAt)}</time></td>
            <td>{c.percent === null ? "No marked sheets yet" : `${c.percent}% (${n(c.mastered)} of ${n(c.marked)} mastered)`}
              {c.week1Sheets > c.marked && <span className="ap-muted"> · {n(c.week1Sheets - c.marked)} not marked yet</span>}</td>
            <td><BandChip band={c.band} />{c.pending && <span className="ap-muted"> {PENDING_TEXT[c.pending]}</span>}</td>
            <td><details className="adm-tech"><summary>Technical details</summary>
              <p>Child: {c.childId}</p>
              <p>Placement test: {c.attemptId}</p>
              <p>Start: {c.start.levelId} / {c.start.topicId}{c.workingLevel ? ` (working level ${c.workingLevel})` : ""}</p>
              <p>Workbook 1: {c.workbookId ?? "none"}</p>
            </details></td>
          </tr>)}
        </Table>
      </section>

      <section className="ap-card" aria-labelledby="pc-questions">
        <SectionHead id="pc-questions" title="Test questions that disagree with Workbook 1" count={n(check.questions.length)}
          line={`A wrong answer on a topic the child then mastered over ${config.startedRightMaxPercent}% of the time, or a right answer on a topic mastered under ${config.startedRightMinPercent}%. Most disagreements first.`} />
        <Table label="Test questions that disagree with Workbook 1" head={["Topic", "Children compared", "Disagree", "Wrong, then breezed", "Right, then struggled", "Disagree rate", "Technical details"]}
          empty="No test question disagrees with the Workbook 1 marks yet.">
          {check.questions.map((q) => <tr key={`${q.levelId}/${q.questionId}`}>
            <td>{q.topicId}</td><td>{n(q.compared)}</td><td>{n(q.disagreements)}</td><td>{n(q.wrongButBreezed)}</td><td>{n(q.rightButStruggled)}</td><td>{q.rate}%</td>
            <td><details className="adm-tech"><summary>Technical details</summary>
              <p>Question: {q.questionId}</p>
              <p>Level: {q.levelId}</p>
              {q.topicKey && <p>Topic id: {q.topicKey}</p>}
            </details></td>
          </tr>)}
        </Table>
      </section>
    </>}
  </>;
}
