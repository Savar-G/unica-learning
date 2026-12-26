import Link from "next/link";
import { Callout, Section } from "@/components/article";
import type { ResourceMeta } from "@/lib/resources";

export const meta: ResourceMeta = {
  slug: "math-workbook-placement",
  title: "Which math workbook should I buy for my child?",
  description: "Use a math report and two sample pages to pick a workbook level. Try a worked example for a child who needs extra practice in one skill.",
  category: "Comparing options",
  lead: "Start with one skill your child needs to practise. Compare how two books teach it before you buy either one.",
  updated: "2026-12-20",
  related: ["high-school-math-assessment", "bc-grade-3-math-and-reading", "kumon-alternatives"],
};

export default function WorkbookPlacement() {
  return (
    <>
      <Section title="Should I buy the grade printed on the report?">
        <p>Use the working level to find a sample page. A child can be ready for grade-level work in one area and need earlier practice in another. If you already have a series in mind, follow the publisher’s placement instructions for the exact book number.</p>
        <p>For example, Leah is a fictional Grade 3 student in our <Link href="/sample-report">sample report</Link>. Her working level is Grade 2. She got 22 of 24 number facts right, yet chose 10 + 5 as a match for 9 + 5. A book full of timed addition drills might miss the step she needs.</p>
      </Section>
      <Section title="Compare two sample pages">
        <p>Look for the same skill in both books. Cover the worked answer and ask your child to explain the first step. Here are two ways a page might teach making ten.</p>
        <Callout label="Page A · Move the counters" tone="sun">
          <p>Put eight counters on the left and six on the right. How many should move to the left to make ten? How many stay on the right?</p>
          <p><strong>Listen for “Move two. Four stay.”</strong> The total stays at 14 because the two counters came from the six.</p>
        </Callout>
        <Callout label="Page B · Use numbers alone" tone="sky">
          <p>Write <strong>9 + 7 = 10 + □</strong>. Ask your child to fill the box and explain why the two sides are equal.</p>
          <p><strong>The missing number is 6.</strong> Moving one from the seven to the nine leaves six. Both sides equal 16.</p>
        </Callout>
        <h3>Which page fits?</h3>
        <ul>
          <li><strong>Needs help on both.</strong> Try an earlier sample on splitting a number into parts. Can your child split six counters into two and four?</li>
          <li><strong>Can move the counters but gets stuck on the box.</strong> Look for a book that shows the picture beside the equation, then gradually removes the picture.</li>
          <li><strong>Can explain both.</strong> Try the next skill in the contents. If the only difficulty is in one other topic, a short review of that topic may be enough.</li>
        </ul>
        <p>Give your child another example on a different day before changing books. Two questions alone can’t place a child in a grade.</p>
      </Section>
      <Section title="What if we’re choosing a homeschool curriculum?">
        <p>A practice book can help with a single skill. For a full course, check the sequence of lessons, how new ideas are taught and what you’ll need to teach yourself. Compare the contents with your local requirements.</p>
        <p>For an older student, try the <Link href="/math-assessment/us#homeschool">fifth grade fraction example</Link> or the <Link href="/resources/high-school-math-assessment">high school algebra example</Link>.</p>
      </Section>
      <Section title="How does Unica Learning choose the first workbook?">
        <p>The first book starts with the level and gaps found in the assessment. Later books use your child’s work on earlier pages. The paid program follows the British Columbia curriculum and ships within Canada and the United States. See <Link href="/pricing">pricing and availability</Link>.</p>
        <p>Families in Canada and the United States can keep the <Link href="/math-assessment">free assessment report</Link> without buying a book. Bring the teacher summary to school and ask which skill to practise first.</p>
      </Section>
    </>
  );
}
