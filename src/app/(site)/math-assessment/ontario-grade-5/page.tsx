import Link from "next/link";
import { AssessmentCta, ResourcesShell, Section } from "@/components/article";
import { StartLink } from "@/components/start-link";
import { Eyebrow } from "@/ds";
import { assessmentStartCopy } from "@/lib/assessment-start-copy";
import { gradeIsLive, placementLiveGrades } from "@/lib/assessment-v2-attempt/live-levels";
import { assessmentV2Mode } from "@/lib/assessment-v2-attempt/switch";
import { pageMetadata } from "@/lib/metadata";
import { assessmentStartsPaused } from "@/lib/signup-pause-server";
import { pageJsonLd } from "@/lib/structured-data";
import "./ontario.css";

const PAGE = {
  path: "/math-assessment/ontario-grade-5",
  title: "Free Grade 5 math placement test for Ontario families",
  description: "Get a free report on your child’s math skills without a credit card. Try an Ontario Grade 5 fractions, decimals and percents question with an answer key.",
};
export const metadata = pageMetadata(PAGE);

function GradeFiveStart() {
  const steps = assessmentStartCopy(process.env);
  if (assessmentStartsPaused()) return <p>{steps.start}</p>;
  const publicStart = assessmentV2Mode(process.env) === "on";
  const grades = placementLiveGrades();
  if (publicStart && !grades) return <p><Link href="/start">Check grade availability</Link> before starting.</p>;
  if (publicStart && grades && !gradeIsLive(5, grades)) {
    return <p>Grade 5 is on the waitlist. <StartLink src="ontario-grade-5-waitlist" className="res-link">Choose Grade 5 to join</StartLink>.</p>;
  }
  return (
    <>
      <p>{publicStart ? "Grade 5 is open. Start with a first name and grade. No account needed to begin." : steps.start} {steps.report}</p>
      <AssessmentCta slug="ontario-grade-5">Your child works alone on questions that adapt to their answers.</AssessmentCta>
    </>
  );
}

function HundredGrid() {
  return (
    <figure className="res-card-box hundred-grid" data-tone="sun">
      <svg viewBox="0 0 202 202" role="img" aria-label="A ten by ten grid. Four of the ten columns are shaded.">
        <rect x="1" y="1" width="200" height="200" fill="var(--paper)" />
        <rect x="1" y="1" width="80" height="200" fill="var(--sun)" />
        {Array.from({ length: 11 }, (_, i) => (
          <path key={i} d={`M${1 + i * 20} 1v200M1 ${1 + i * 20}h200`} stroke="var(--ink)" strokeWidth={i % 2 ? 0.6 : 1.2} />
        ))}
      </svg>
      <figcaption>
        <Eyebrow>Try it together</Eyebrow>
        <p>What fraction of the grid is shaded? Can you write the same amount as a decimal and a percent?</p>
        <details>
          <summary>Show the answer</summary>
          <p><strong>2/5 = 0.40 = 40%</strong></p>
          <p>Four columns hold 40 of the 100 squares. Pair up the columns and you get five equal groups. Two are shaded.</p>
        </details>
      </figcaption>
    </figure>
  );
}

export default function OntarioGradeFivePage() {
  return (
    <ResourcesShell navSrc="ontario-grade-5-nav" jsonLd={pageJsonLd(PAGE)}>
      <main id="main" className="res res-article assessment-guide">
        <header className="res-head">
          <Eyebrow>Ontario · Grade 5</Eyebrow>
          <h1>Free Grade 5 math placement test for Ontario families</h1>
          <p className="res-lead">Get a free report on strengths, gaps and what to practise next. No credit card or paid trial required.</p>
          <div className="assessment-links">
            <Link href="/sample-report">See a Grade 3 sample report</Link>
            <a href="#try">Try a question at home</a>
          </div>
          <GradeFiveStart />
        </header>
        <div className="res-body">
          <Section id="try" title="How many ways can you show the same amount?">
            <p>Ontario’s <a href="https://www.dcp.edu.gov.on.ca/en/curriculum/elementary-mathematics/grades/g5-math/strand-b/b1">Grade 5 number expectation B1.7</a> asks children to connect fractions, decimals and percents using tools and drawings. Try this example before looking at the answer.</p>
            <HundredGrid />
            <p>If your child says <strong>0.04</strong>, ask them to point to four squares, then four columns. Which picture matches 0.04? Four squares make four hundredths. Four columns make four tenths.</p>
            <p>Try again with one pair of columns. Ask your child to explain why <strong>1/5, 0.20 and 20%</strong> describe the same amount.</p>
          </Section>
          <Section title="What will the report tell me?">
            <p>The <Link href="/math-assessment">full assessment</Link> checks number skills, fractions, patterns, shapes and measurement. The report shows a working level, strengths and gaps. From Grade 5, it also shows how quickly and accurately your child answers number facts.</p>
            <p>Bring one example of your child’s work to their teacher and ask, “Does this happen in class too? Which skill should we practise first?”</p>
          </Section>
          <Section title="Does this cover the Ontario curriculum?">
            <p>The example above covers one Ontario expectation. Unica’s placement test does not check every Ontario expectation or determine school placement. For provincial test practice, use <a href="https://www.eqao.com/the-assessments/junior-division/">EQAO’s Grade 6 resources</a>.</p>
          </Section>
        </div>
      </main>
    </ResourcesShell>
  );
}
