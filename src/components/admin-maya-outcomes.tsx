import type { TeachingReport } from "@/lib/maya-memory-server";
import { methodEvidence, retentionLabels, type Count, type SkillOutcomes } from "@/lib/maya-outcomes";
import { FactLine } from "@/components/fact-line";
import "./admin-maya-outcomes.css";

const day = (at: number) => new Date(at).toLocaleDateString("en-CA", { timeZone: "UTC", year: "numeric", month: "short", day: "numeric" });
const ratio = (c: Count) => c.total ? `${c.right} of ${c.total}` : "No check";
const moves = { small: "Smaller calculation", picture: "Drawing", explain: "Spoken or written explanation", example: "Worked example" };
const help = { independent: "without earlier help", hint: "after a hint", guided: "after guidance", worked_example: "after an example", answer_given: "after a reveal" };

function Timeline({ group }: { group: SkillOutcomes }) {
  const months = new Map<string, Count>();
  for (const point of group.trajectory) {
    const label = new Date(point.at).toLocaleDateString("en-CA", { timeZone: "UTC", month: "short", year: "numeric" });
    const bin = months.get(label) ?? { right: 0, total: 0 };
    bin.total++;
    if (point.right) bin.right++;
    months.set(label, bin);
  }
  const bars = [...months].slice(-6);
  if (months.size > bars.length) {
    const earlier = { ...group.independent };
    for (const [, count] of bars) {
      earlier.total -= count.total;
      earlier.right -= count.right;
    }
    bars.unshift(["Earlier", earlier]);
  }
  return <section>
    <h3>Independent work</h3>
    {months.size === 0 ? <p>No scored questions yet.</p> : bars.map(([month, score]) =>
      <div className="mo-month" key={month}>
        <span>{month}</span>
        <span className="mo-track" aria-hidden="true"><span style={{ width: `${100 * score.right / score.total}%` }} /></span>
        <strong>{ratio(score)}</strong>
      </div>)}
    {group.independent.total > 0 && <p>{group.independent.total === 1
      ? group.help ? "Needed help on the only question." : "No help recorded on the only question."
      : `Needed help on ${group.help} of ${group.independent.total} questions.`} {group.reveals > 0 && `Maya gave the answer ${group.reveals} ${group.reveals === 1 ? "time" : "times"}. `}
      {group.repeats > 0 && `A similar question came up again ${group.repeats} ${group.repeats === 1 ? "time" : "times"}.`}</p>}
  </section>;
}

function Skill({ group: g, asOf, open }: { group: SkillOutcomes; asOf: number; open: boolean }) {
  const review = g.review;
  return <details open={open} className="mo-skill">
    <summary>
      <span><strong>{g.title}</strong><small><FactLine items={[`Standard ${g.standard}`, `Difficulty ${g.difficulty}`, `Last practice ${day(g.lastAt)}`]} /></small></span>
      <span className="mo-score">{g.independent.total ? `${ratio(g.independent)} independent overall` : "Awaiting work"}</span>
    </summary>
    <div className="mo-body">
      <div className="mo-grid">
        <Timeline group={g} />
        <section>
          <h3>After a lesson</h3>
          <dl>
            <div><dt>Next similar problem</dt><dd>{ratio(g.followUp)}</dd></div>
            <div><dt>New format</dt><dd>{ratio(g.transfer)}</dd></div>
            {g.retention.map((score, i) => <div key={i}><dt>{retentionLabels[i]}</dt><dd>{ratio(score)}</dd></div>)}
          </dl>
          <p>{!g.lessons ? "No lessons recorded for this skill." : g.missing === 0 ? "Every lesson has a confirmed follow-up." :
            g.missing === 1 ? "1 lesson has no confirmed follow-up." : `${g.missing} lessons have no confirmed follow-up.`}</p>
        </section>
      </div>
      {g.methods.length > 0 && <section className="mo-methods">
        <h3>What followed each explanation</h3>
        {g.methods.map(m => {
          const recent = methodEvidence(m);
          return <div className="mo-method" key={[m.channel, m.step, m.help, m.move].join("/")}>
            <div><strong>{moves[m.move]}</strong>
              <small><FactLine items={[m.channel === "chat" ? "Chat" : "Voice", m.step.replaceAll("-", " "), help[m.help]]} /></small></div>
            <span>Next step<strong>{ratio(m.immediate)}</strong></span>
            <span>Next problem<strong>{ratio(m.later)}</strong></span>
            <span>After 7+ days<strong>{ratio(m.retained)}</strong></span>
            <span className={recent.avoid ? "mo-caution" : ""}>{recent.avoid ? "Reconsider" : recent.promote ? "Promising" : "Keep observing"}</span>
          </div>;
        })}
      </section>}
      <div className="mo-note">
        <div><strong>Verified first tries</strong> {ratio(g.firstTry)}{g.unknown > 0 && `, ${g.unknown} unconfirmed ${g.unknown === 1 ? "result" : "results"}`}</div>
        <div><strong>Workbook review</strong> {review ? `${review.at <= asOf ? "Due since" : "Due"} ${day(review.at)} if a matching review slot is available.` : "No check due for this skill."}</div>
      </div>
    </div>
  </details>;
}

export function AdminMayaOutcomes({ report }: { report: TeachingReport }) {
  if (report.status !== "ready") return <p role="status">{report.status === "off" ? "Maya’s memory is off for this child." :
    "Teaching results are unavailable. Reload to try again."}</p>;
  if (!report.groups.length) return <p role="status">No comparable practice to show yet.{report.skipped > 0 && " Some records could not be verified."}</p>;
  return <div className="mo-report">
    <p>Independent means a correct solution on a fresh question with no recorded help. Compare the same skill and difficulty over time.</p>
    {report.skipped > 0 && <p role="status">{report.skipped} records could not be verified and are excluded.</p>}
    {report.groups.map((group, i) => <Skill key={group.key} group={group} asOf={report.asOf} open={i === 0} />)}
    <details className="mo-guide">
      <summary>How to read these results</summary>
      <p>The total covers all available history. The bars show the last six months with practice and group older work together. Both count each new calculation once. Assisted work counts as an attempt. Repeats and unknown results are excluded. Only a checked first answer in chat or voice counts as a verified first try.</p>
      <p>After a lesson, we check the next similar question, the first in a different format and the first in each time window. A new lesson starts the clock again. A question can count in several columns. Missing checks stay separate.</p>
      <p>For a single teaching method, the next step can show immediate progress. Later checks require independent work. The most recent three lessons with follow-up guide the recommendation. For each lesson, we use the first check in the latest available time window. Results show an association and cannot prove which explanation caused progress.</p>
    </details>
  </div>;
}
