import Link from "next/link";
import { AssessmentCta, Callout, DataTable, Section } from "@/components/article";
import type { ResourceMeta } from "@/lib/resources";
import { StartLink } from "@/components/start-link";
import { guideAvailability } from "@/lib/assessment-start-copy";
import { gradeIsLive, placementLiveGrades } from "@/lib/assessment-v2-attempt/live-levels";
import { assessmentV2Mode } from "@/lib/assessment-v2-attempt/switch";
import { assessmentStartsPaused } from "@/lib/signup-pause-server";

export const meta: ResourceMeta = {
  slug: "high-school-math-assessment",
  title: "How to check a teenager’s math foundations",
  description: "Try a Grade 11 algebra example at home. Find out whether fractions or equations need practice and what a free math assessment can tell you.",
  category: "BC school guides",
  assessmentAction: "inline",
  lead: "If your teen is struggling with algebra, take one question from class and change the numbers. The step that gets easier can tell you what to practise.",
  updated: "2026-12-20",
  related: ["bc-grade-7-math-and-reading", "bc-proficiency-scale"],
};

export default function HighSchoolMathAssessment() {
  const paused = assessmentStartsPaused();
  const range = !paused && assessmentV2Mode(process.env) === "on" ? placementLiveGrades() : null;
  const waiting = range ? [10, 11, 12].filter(grade => !gradeIsLive(grade, range)) : [];
  const waitlist = waiting.length === 3 ? "Grades 10, 11 and 12 are on the assessment waitlist."
    : waiting.length === 2 ? `Grades ${waiting[0]} and ${waiting[1]} are on the assessment waitlist.`
    : waiting.length === 1 ? `Grade ${waiting[0]} is on the assessment waitlist.`
    : !range && !paused ? "Check the start page for the waitlist." : "";
  return (
    <>
      <Section title="Is it the algebra or the fractions?">
        <p>Imagine a Grade 11 student who knows how to solve <strong>x + 2 = 5</strong> but gets stuck on <strong>x + ⅛ = ¾</strong>. Ask what they would do first. Give them time to explain before showing the steps.</p>
        <Callout label="Try it together" tone="sun">
          <ol>
            <li>Subtract ⅛ from both sides. That leaves <strong>x = ¾ − ⅛</strong>.</li>
            <li>Draw a strip in four equal parts and shade three. Split each part in half. The same shaded area now covers six eighths.</li>
            <li>Take away one eighth. That leaves <strong>x = ⅝</strong>.</li>
            <li>Check the original equation. Five eighths plus one eighth is six eighths, which equals three quarters.</li>
          </ol>
        </Callout>
        <p>If your teen could isolate x but couldn’t rewrite ¾, try drawing ½ in eighths together. Then ask them to solve <strong>x + ⅛ = ½</strong>. The answer is ⅜.</p>
        <p>If they can subtract the fractions but get stuck on the first step, go back to x + 2 = 5. Ask why subtracting two from both sides keeps the equation true.</p>
      </Section>
      <Section title="What can we check in Grades 10, 11 and 12?">
        <p>{guideAvailability(process.env)} {waitlist} Try the examples below at home for free.</p>
        <DataTable
          caption="Examples of earlier skills to revisit at home"
          columns={["School grade", "Try at home", "What to listen for"]}
          rows={[
            ["Grade 10", "If 3x = −12, what is x?", "Can they explain why three groups of −4 make −12?"],
            ["Grade 11", "Solve x + ⅛ = ¾.", "Can they explain why ¾ and 6/8 are equal?"],
            ["Grade 12", "A $50 price rises 20% and then falls 20%.", "Do they apply the second change to $60 and get $48?"],
          ]}
          note="These are practice examples for home. The online assessment chooses questions as your teen works."
        />
        <p>Use these examples to choose a skill to review with your teen’s teacher. The <Link href="/curriculum">published skills guide</Link> runs from Kindergarten through Grade 9. Paper practice starts at the level the assessment finds. A Grade 11 student may need to revisit earlier material.</p>
        <p>For a course such as Pre-Calculus 12, ask the school which prerequisites matter. A placement result can’t certify course readiness or guarantee that a workbook covers the full course.</p>
      </Section>
      <Section title="What should I bring to a teacher meeting?">
        <p>Bring the two versions of the equation, your teen’s written steps and a recent class assignment. Ask, “Which step also causes trouble in class? What would be a good question to try next week?”</p>
        <p><Link href="/sample-report">See a fictional Grade 3 report and teacher summary</Link> or <Link href="/math-gap-checker">try a different at-home check</Link>.</p>
      </Section>
      {!paused && (waiting.length === 3 ? (
        <Callout label="While you wait">
          <p>Choose your teen’s grade and press Continue. You can leave the first name blank. Enter your email on the next screen to hear when the <Link href="/math-assessment">free assessment</Link> opens for that grade.</p>
          <StartLink src="high-school-waitlist">Join the assessment waitlist</StartLink>
        </Callout>
      ) : (
        <AssessmentCta slug={meta.slug}>Check grade availability for the <Link href="/math-assessment">free assessment</Link>. No card is needed. Paid workbooks follow the BC curriculum and ship within Canada and the United States.</AssessmentCta>
      ))}
    </>
  );
}
