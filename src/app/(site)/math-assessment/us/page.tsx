import Link from "next/link";
import { AssessmentCta, Callout, ResourcesShell, Section } from "@/components/article";
import { Eyebrow } from "@/ds";
import { assessmentSteps } from "@/lib/assessment-start-copy";
import { pageMetadata } from "@/lib/metadata";
import { PLAN_PRICES, PLANS } from "@/lib/site";
import { pageJsonLd } from "@/lib/structured-data";
import "./us.css";

const PAGE = {
  path: "/math-assessment/us",
  title: "Free online math assessment for US families",
  description: "Check math skills at home in grades 3 to 12. Get a free report to use with a teacher or to plan homeschool practice. No credit card or paid trial.",
};
export const metadata = pageMetadata(PAGE);

function FractionStrips() {
  return (
    <figure className="res-card-box us-strips" data-tone="sun">
      <figcaption>Which is larger, ⅔ or ¾?</figcaption>
      <svg viewBox="0 0 360 111" role="img" aria-label="Two equal strips. Two thirds covers eight of twelve parts. Three quarters covers nine of twelve parts.">
        {[3, 4].map((parts, i) => (
          <g key={parts} transform={`translate(1 ${i * 58 + 6})`}>
            <rect width={288 - 288 / parts} height="35" fill={i ? "var(--sun)" : "var(--g3)"} />
            <rect width="288" height="35" stroke="currentColor" fill="none" />
            {Array.from({ length: 11 }, (_, j) => {
              const x = 24 * (j + 1);
              return <line key={x} x1={x} x2={x} y1="0" y2="35" stroke="currentColor"
                strokeDasharray={x % (288 / parts) ? "2 4" : undefined} />;
            })}
            <text x="301" y="25" fontSize="20" fill="currentColor">{i ? "9/12" : "8/12"}</text>
          </g>
        ))}
      </svg>
      <p>Each strip has 12 equal parts. Three quarters covers one more part than two thirds.</p>
    </figure>
  );
}

export default function USAssessment() {
  return (
    <ResourcesShell navSrc="us-assessment-nav" jsonLd={pageJsonLd(PAGE)}>
      <main id="main" className="res res-article us-assessment">
        <header className="res-head">
          <Eyebrow>United States · {PLANS.one.note}</Eyebrow>
          <h1>Free online math assessment for US families</h1>
          <p className="res-lead">Find your child’s working math level and see which skills to practice next. The assessment and parent report are free. No credit card, paid trial or school login is required.</p>
          <p className="assessment-links"><Link href="/sample-report">See a sample report</Link><a href="#homeschool">Try a fifth grade example</a></p>
        </header>
        <div className="res-body">
          <AssessmentCta slug="us-assessment">Check whether your child’s grade is open. You can use the report on its own, or choose a plan for USD {PLAN_PRICES.USD.first} a month after you read it. We mail the workbooks to your home. They follow the British Columbia curriculum, not your state’s standards.</AssessmentCta>
          <Section title="How do we get the report?">
            <ol>
              <li>{assessmentSteps.start}</li>
              <li>Use your child’s current school grade. Have them work alone in one sitting. The questions adjust as they answer.</li>
              <li>{assessmentSteps.report} We also email you a link to it.</li>
            </ol>
            <p>The assessment checks number skills, fractions, patterns, shapes and measurement. Use the printable teacher summary to compare a skill with recent classwork. Your child’s school decides class placement.</p>
          </Section>
          <Section id="homeschool" title="How do I use the results for homeschool?">
            <p>Suppose your fifth grader needs practice comparing fractions. Before choosing a book, ask them to draw two strips of the same length. Have them shade two thirds of one and three quarters of the other.</p>
            <FractionStrips />
            <p>If they picked ⅔ because the pieces were bigger, ask them to count the shaded twelfths. If they can explain why ¾ is larger, try ⅚ and ¾. Can they show why ten twelfths is more than nine?</p>
            <Callout label="Choosing a book">
              <p>Look for a sample lesson on comparing fractions. For a specific series, use the publisher’s placement directions to choose the book number. Our <Link href="/resources/math-workbook-placement">workbook placement guide</Link> shows how to compare two sample pages.</p>
            </Callout>
          </Section>
          <Section title="Does a result mean my child meets state standards?">
            <p>A working level describes the skills your child showed on this assessment. Check your school’s expectations for your state and ask which skills matter for the next unit. For example, can your child compare fractions before the class starts adding them?</p>
            <p><Link href="/math-gap-checker">Try another skill at home</Link> or <Link href="/math-assessment">read the assessment guide for Canada and the US</Link>.</p>
          </Section>
        </div>
      </main>
    </ResourcesShell>
  );
}
