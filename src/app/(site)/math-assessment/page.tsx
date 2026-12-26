import { assessmentSteps, guideAvailability, workbookWaitlist } from "@/lib/assessment-start-copy";
import Link from "next/link";
import { assessmentStartsPaused } from "@/lib/signup-pause-server";
import { ASSESSMENT_ELIGIBILITY } from "@/lib/site";
import { AssessmentCta, Callout, ResourcesShell, Section } from "@/components/article";
import { Eyebrow } from "@/ds";
import { pageMetadata } from "@/lib/metadata";
import { pageJsonLd } from "@/lib/structured-data";

const title = "Free online math assessment and sample report";
const PAGE = { path: "/math-assessment", title, description: `${ASSESSMENT_ELIGIBILITY} Check grade availability. No card needed.` };
export const metadata = pageMetadata(PAGE);

function MakeTen() {
  return (
    <figure className="res-card-box make-ten" data-tone="sun">
      <figcaption>Move one button to make ten.</figcaption>
      <svg viewBox="0 0 320 116" role="img" aria-label="Nine plus five becomes ten plus four. Both groups together still have fourteen buttons.">
        {[9, 10].map((left, row) => (
          <g key={left} transform={`translate(0 ${row * 62})`}>
            {Array.from({ length: 14 }, (_, i) => {
              const slot = i < left ? i : i - left;
              const x = (i < left ? 11 : 148) + (slot % 5) * 22;
              const y = 14 + Math.floor(slot / 5) * 22;
              return (
                <g key={i} transform={`translate(${x} ${y})`} fill="var(--ink)">
                  <circle r="9" stroke="currentColor" fill={i < 9 ? "var(--g3)" : "var(--g1)"} />
                  <circle cx="-2.5" r="1.3" /><circle cx="2.5" r="1.3" />
                </g>
              );
            })}
            <text x="115" y="31">+</text>
            <text x="262" y="31">= 14</text>
          </g>
        ))}
      </svg>
    </figure>
  );
}

export default function MathAssessmentPage() {
  const paused = assessmentStartsPaused();
  return (
    <ResourcesShell navSrc="assessment-guide-nav" jsonLd={pageJsonLd(PAGE)}>
      <main id="main" className="res res-article assessment-guide">
        <header className="res-head">
          <Eyebrow>Free math assessment</Eyebrow>
          <h1>Find your child&apos;s math level and gaps.</h1>
          <p className="res-lead">{ASSESSMENT_ELIGIBILITY} See what your child does well and which skills to practise next.</p>
          <div className="assessment-links"><Link href="/sample-report">Read a sample report</Link></div>
          {paused ? <p>{assessmentSteps.start}</p> :
            <AssessmentCta slug="assessment-guide">
              <strong>{guideAvailability(process.env)}</strong><br />No card or paid plan needed.
            </AssessmentCta>}
          <nav className="assessment-links" aria-label="More assessment options">
            <a href="#example">Try the at-home check</a>
            <Link href="/math-gap-checker">Check a specific math difficulty</Link>
            <Link href="/math-assessment/ontario-grade-5">Grade 5 in Ontario</Link>
            <Link href="/math-assessment/us">For US families</Link>
          </nav>
        </header>
        <div className="res-body">
          {!paused && <Section title="How to start">
            <ol>
              <li>{assessmentSteps.start}</li>
              <li>Have your child work alone on a laptop or tablet, in one sitting. The questions adjust as they answer.</li>
              <li>{assessmentSteps.report} We email you a link to it.</li>
            </ol>
          </Section>}
          <Section title="What can I check at home before paying for tutoring?" id="example">
            <p>Leah, the fictional Grade 3 student in our <Link href="/sample-report">sample report</Link>, is working at a Grade 2 level. A closer look at her answers shows what to practise.</p>
            <p>Leah got 22 of 24 number facts right. But when asked which sum equals <strong>9 + 5</strong>, she chose <strong>10 + 5</strong>. Did she add one to the nine and forget to take one from the five?</p>
            <p>To try this at home, put nine buttons in one group and five in another. Ask your child to move one from the smaller group to the larger one. What changed? What stayed the same?</p>
            <MakeTen />
            <p>There are still 14 buttons. Now you have <strong>10 + 4</strong>. Try <strong>9 + 6</strong> together. Ask your child to explain why 10 + 5 works this time.</p>
            <Callout label="Try again tomorrow">
              <p>Ask your child to make ten with <strong>8 + 6</strong> on their own. Can they explain why moving two buttons gives <strong>10 + 4</strong> and keeps the total at 14?</p>
              <p>If they can explain it but need time, practise a few more sums together. If they still think moving the buttons changes the total, show both attempts to their teacher and ask, “How do you teach this step in class?”</p>
            </Callout>
            {!paused && <AssessmentCta slug="assessment-after-example">Want to check more than addition? The report also shows how your child did on fractions, patterns and measurement.</AssessmentCta>}
          </Section>
          <Section title="What the assessment checks">
            <p>The questions start at your child&apos;s school grade and cover numbers and operations, fractions, patterns, shapes and measurement. The report shows their working level, strengths and gaps, examples of written work when available, and number-fact accuracy. From Grade 5 it also shows number-fact speed.</p>
            <p>The assessment cannot diagnose a learning condition, measure reading or predict FSA results. Ask your child&apos;s teacher how the results fit with their work in class.</p>
          </Section>
          <Section title="Can I use the report on its own?">
            <p>Yes. Use it at home, <Link href="/resources/math-workbook-placement">choose a workbook level</Link> or take it to a teacher meeting. You can also <Link href="/pricing">choose a paid plan</Link> after the report. Workbooks follow the British Columbia curriculum. We deliver workbooks across Canada and the United States. {workbookWaitlist}</p>
            <p><Link href="/curriculum">See the math curriculum</Link> or <Link href="/compare">compare types of math support</Link>.</p>
          </Section>
        </div>
      </main>
    </ResourcesShell>
  );
}
