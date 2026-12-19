import Link from "next/link";
import { AssessmentCta, ResourcesShell, Section } from "@/components/article";
import { Eyebrow } from "@/ds";
import { pageMetadata } from "@/lib/metadata";
import { pageJsonLd } from "@/lib/structured-data";

const title = "Free online math assessment for Grades 3 to 12";
const PAGE = { path: "/math-assessment", title, description: "Find your child's math level and gaps with a free online assessment for Grades 3 to 12 in Canada and the United States. No account to start. No card needed." };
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
  return (
    <ResourcesShell navSrc="assessment-guide-nav" jsonLd={pageJsonLd(PAGE)}>
      <main id="main" className="res res-article">
        <header className="res-head">
          <Eyebrow>Free math assessment</Eyebrow>
          <h1>Find your child&apos;s math level and gaps.</h1>
          <p className="res-lead">See what your child knows and which skills to practise next. The online assessment and report are free for Grades 3 to 12 across Canada and the United States.</p>
          <p className="assessment-links"><Link href="/sample-report">Read a sample report</Link><a href="#example">Try a practice example</a></p>
        </header>
        <div className="res-body">
          <AssessmentCta slug="assessment-guide">Start without an account. You don&apos;t need a card or a paid plan to get the report.</AssessmentCta>
          <Section title="How to start">
            <ol>
              <li>Enter your child&apos;s first name and school grade. If their grade isn&apos;t open yet, you can join the assessment waitlist.</li>
              <li>Have your child work alone on a laptop or tablet, in one sitting. The questions adjust as they answer.</li>
              <li>After your child finishes, sign in or use the code we email you. Enter your phone number, where your child lives and what they want to work on. We save the report in your account and email you a summary.</li>
            </ol>
          </Section>
          <Section title="What can I do with the results?" id="example">
            <p>Leah, the fictional Grade 3 student in our <Link href="/sample-report">sample report</Link>, is working at a Grade 2 level. A closer look at her answers shows what to practise.</p>
            <p>Leah got 22 of 24 number facts right. But when asked which sum equals <strong>9 + 5</strong>, she chose <strong>10 + 5</strong>. Did she add one to the nine and forget to take one from the five?</p>
            <p>After the test, put nine buttons in one group and five in another. Ask your child to move one from the smaller group to the larger one. What changed? What stayed the same?</p>
            <MakeTen />
            <p>There are still 14 buttons. Now you have <strong>10 + 4</strong>. Try <strong>9 + 6</strong> together. Ask your child to explain why 10 + 5 works this time.</p>
            <p><strong>Ask their teacher.</strong> Share what your child tried alone and what helped. “Do you see this in class too? Which skill should we practise first?”</p>
          </Section>
          <Section title="What the assessment checks">
            <p>The questions start at your child&apos;s school grade and cover numbers and operations, fractions, patterns, shapes and measurement. The report shows their working level, strengths and gaps, examples of written work when available, and number-fact accuracy. From Grade 5 it also shows number-fact speed.</p>
            <p>The assessment cannot diagnose a learning condition, measure reading or predict FSA results. Ask your child&apos;s teacher how the results fit with their work in class.</p>
          </Section>
          <Section title="Can I use the report on its own?">
            <p>Yes. Use it at home or take it to a teacher meeting. Families following the British Columbia curriculum can also <Link href="/pricing">choose a paid plan</Link> after the report. We deliver workbooks across Canada. Families on other curricula can join the workbook waitlist without a card.</p>
            <p><Link href="/curriculum">See the math curriculum</Link> or <Link href="/compare">compare types of math support</Link>.</p>
          </Section>
        </div>
      </main>
    </ResourcesShell>
  );
}
