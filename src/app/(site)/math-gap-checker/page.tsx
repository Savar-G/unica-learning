import Link from "next/link";
import { AssessmentCta, ResourcesShell } from "@/components/article";
import { Eyebrow } from "@/ds";
import { pageMetadata } from "@/lib/metadata";
import { ASSESSMENT_ELIGIBILITY } from "@/lib/site";
import { pageJsonLd } from "@/lib/structured-data";
import { CheckList } from "./check-list";
import "./checker.css";

const PAGE = {
  path: "/math-gap-checker",
  title: "Math gap checker for parents",
  description: "Pick a math difficulty and try a short exercise together. See what to listen for, what to practise next and when to ask the teacher.",
};
export const metadata = pageMetadata(PAGE);

const checks = [
  {
    concern: "My child still counts on their fingers",
    skill: "Making ten",
    problem: "8 + 5",
    prompt: "Put eight coins in one group and five in another. Can your child make a group of ten without adding any coins?",
    solution: "Move two coins from the five to the eight. Now you have 10 + 3, or 13.",
    stuck: "If they make 10 + 5, count all the coins together. Ask which group gave up two. Try 8 + 4 with the coins.",
    ready: "Ask how they would solve 9 + 5. If they explain 10 + 4, they can use the strategy even if they still count on their fingers.",
  },
  {
    concern: "Fractions keep tripping my child up",
    skill: "Equal parts",
    problem: "½ + ¼",
    prompt: "Draw two strips of the same length. Shade half of one and a quarter of the other. How much of one strip would the shaded pieces cover together?",
    solution: "Split the half into two quarters. Two quarters and one more quarter make three quarters.",
    stuck: "If they get 2/6, mark both strips in quarters. Ask how many quarter pieces fit in the shaded half before adding.",
    ready: "Try ½ + ⅛. Have them explain why the half becomes four eighths and the sum is five eighths.",
  },
  {
    concern: "My child forgets multiplication facts",
    skill: "Building on a known fact",
    problem: "6 × 7",
    prompt: "Ask for five groups of seven. Then ask what changes if you add one more group of seven.",
    solution: "Five groups make 35. Add another seven to get 42.",
    stuck: "If they get 36, draw six rows of seven dots. Cover the last row, then uncover it. Ask how many dots you added.",
    ready: "Try 7 × 7. If they add seven to 42 to get 49, use that connection when a fact slips their mind.",
  },
  {
    concern: "My teen is failing math",
    skill: "Keeping an equation balanced",
    problem: "3x + 4 = 19",
    prompt: "Ask your teen to talk through the first step. What would they do to both sides to leave 3x on its own?",
    solution: "Subtract four from both sides to get 3x = 15. Divide both sides by three. Check that 3 × 5 + 4 equals 19.",
    stuck: "If they change just one side, start with 10 = 10. Subtract four on the left. What has to happen on the right to keep both sides equal?",
    ready: "Try replacing the whole numbers with fractions in our high school guide. Bring a recent class problem to the teacher to check which step needs work.",
    guide: true,
  },
  {
    concern: "Homework goes well but tests go badly",
    skill: "Choosing a method independently",
    problem: "4 tickets cost $28",
    prompt: "How much does one ticket cost if all four cost the same? Let your child start without a worked example. Ask what they decided to do first.",
    solution: "Divide $28 into four equal groups. One ticket costs $7. Four lots of $7 make $28.",
    stuck: "If they can divide 28 by 4 but need a hint to choose division, draw four ticket boxes. Practise labelling the total and the unknown before calculating.",
    ready: "Try five identical tickets for $45 without hints. If they get $9, compare with a missed school question. Ask the teacher whether the wording, time or format changed.",
  },
];

export default function MathGapChecker() {
  return (
    <ResourcesShell navSrc="gap-checker-nav" jsonLd={pageJsonLd(PAGE)}>
      <main id="main" className="res res-article">
        <header className="res-head">
          <Eyebrow>Math gap checker</Eyebrow>
          <h1>Where does your child get stuck?</h1>
          <p className="res-lead">Choose something you’ve noticed. Try one problem together and listen to how your child works it out.</p>
        </header>
        <CheckList>
          {checks.map((check, index) => (
            <details key={check.skill} className="gap-check">
              <summary><span aria-hidden="true">0{index + 1}</span>{check.concern}</summary>
              <div className="gap-task">
                <p className="eyebrow">{check.skill}</p>
                <p className="gap-problem">{check.problem}</p>
                <p>{check.prompt}</p>
                <details className="gap-answer">
                  <summary>See the steps and what to try next</summary>
                  <p>{check.solution}</p>
                  <h2>What if they get stuck?</h2>
                  <p>{check.stuck}</p>
                  <h2>What if they can explain it?</h2>
                  <p>{check.ready}</p>
                  {check.guide && <Link href="/resources/high-school-math-assessment">Try the high school fractions example</Link>}
                  <AssessmentCta slug="gap-checker">See which other skills your child can use on their own. The assessment and report are free.</AssessmentCta>
                </details>
              </div>
            </details>
          ))}
        </CheckList>
        <div className="res-body">
          <h2>What can one problem tell you?</h2>
          <p>Write down the step your child explained and where they needed a hint. One answer can suggest a skill to revisit. It can’t tell you a grade level or diagnose a learning difficulty.</p>
          <p>{ASSESSMENT_ELIGIBILITY} Check whether your grade is open. Your child takes the assessment alone.</p>
          <p><Link href="/math-assessment">How the assessment works</Link> · <Link href="/sample-report">See a sample teacher summary</Link></p>
        </div>
      </main>
    </ResourcesShell>
  );
}
