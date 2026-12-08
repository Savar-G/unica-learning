// Blog post: /blog/is-mathnasium-worth-it
// Writers: replace `meta` and `Body` only. Blocks: see src/components/article.tsx. Rules: docs/blog-style.md.
import Link from "next/link";
import type { BlogMeta } from "@/lib/blog";
import { AssessmentCta, Callout, Cite, DataTable, KeyFacts, Section } from "@/components/article";

export const meta: BlogMeta = {
  slug: "is-mathnasium-worth-it",
  title: "Is Mathnasium worth it? What BC parents should check first",
  description:
    "Is Mathnasium worth it? What a session includes, which children it suits, what tutoring research says, and how to check progress against a BC report card.",
  category: "Comparing options",
  lead: "Whether Mathnasium is worth the money depends on what your child needs. Here is what a session includes, who it suits, and how to tell if it is working.",
  published: "2026-11-29",
  updated: "2026-11-29",
  faqs: [
    {
      q: "Is Mathnasium worth the money?",
      a: "It can be, for a child who needs a trained adult to explain math in person, two or three times a week, for several months. It is less likely to be worth it if your child only needs a few weeks of help on one topic, or mostly needs steady practice. Find out your child's level and gaps first, then decide.",
    },
    {
      q: "How long does a Mathnasium session last?",
      a: "Mathnasium Canada's parent guide shows a typical session of about 60 minutes: a 5-minute warm-up, 20 minutes of practice set from the assessment, 15 minutes in a workout book, 15 minutes of homework help and a 5-minute cool-down. It says the exact split varies by location, age and need.",
    },
    {
      q: "Does Mathnasium help with homework?",
      a: "Yes, as one part of a session. The sample session in Mathnasium Canada's parent guide has 15 minutes of homework help, where instructors explain topics and check a sample of the problems. The rest of the hour follows the child's own learning plan.",
    },
    {
      q: "How long does it take to see results at Mathnasium?",
      a: "Mathnasium's Canada parent guide gives no set time. It says improvement takes patience and that missed sessions mean slower results. Ask the centre director for goals and a date to review them, and compare its progress reports with your child's next BC report card.",
    },
    {
      q: "Is Mathnasium better than a private tutor?",
      a: "Neither is better for every child. A private tutor works one-on-one, often in your home, and can follow the class topics week by week. Mathnasium works from its own assessment and learning plan at a centre. Compare the price per hour and how each one checks progress.",
    },
  ],
  sources: [
    {
      label: "Mathnasium Canada: Your Guide to Mathnasium (parent guide, PDF)",
      url: "https://www.mathnasium.com/storage_ca/app/uploads/public/64e/7b8/5c2/64e7b85c2fee0047321411.pdf",
      accessed: "2026-11-29",
    },
    {
      label: "Nickow, Oreopoulos and Quan (2020): The Impressive Effects of Tutoring on PreK-12 Learning, NBER Working Paper 27476",
      url: "https://www.nber.org/papers/w27476",
      accessed: "2026-11-29",
    },
    {
      label: "BC Ministry of Education and Child Care: K-12 Student Reporting, information for parents and caregivers (PDF)",
      url: "https://curriculum.gov.bc.ca/sites/curriculum.gov.bc.ca/files/pdf/reporting/K-12-student-reporting-one-pager-for-parents-and-caregivers.pdf",
      accessed: "2026-11-29",
    },
  ],
  related: ["/blog/mathnasium-cost-bc", "/resources/kumon-vs-mathnasium", "/resources/bc-proficiency-scale", "/resources/kumon-alternatives"],
};

export default function Body() {
  return (
    <>
      <KeyFacts
        items={[
          <>A typical session in Mathnasium Canada&apos;s parent guide runs about 60 minutes, with 15 of them for homework help.<Cite n={1} /></>,
          <>The program uses an assessment, a learning plan, mastery checks and progress reports.<Cite n={1} /></>,
          <>BC centres do not print prices. Our cost guide estimates roughly $200 to $455 a month at 2 to 3 sessions a week.</>,
          <>A 2020 research review found tutoring helps on average, more with trained tutors and during the school day.<Cite n={2} /></>,
          <>BC report cards for K to Grade 9 use a four-point scale, and Proficient is the goal.<Cite n={3} /></>,
        ]}
      />

      <p>
        Mathnasium is worth it when your child needs a trained adult to explain math in person, two or three times a week, for
        several months, and you can afford that for as long as it takes. It is a weaker fit when your child only has one gap
        to close, or mainly needs steady practice at the right level.
      </p>
      <p>
        This post sticks to what Mathnasium Canada says about its own program, what research says about tutoring in general,
        and how to judge progress against a BC report card.
      </p>

      <Section title="What does your child do in a Mathnasium session?" id="session">
        <p>
          Mathnasium&apos;s parent guide describes an assessment of grade-level and conceptual skills, and a learning plan
          built from it: the skills your child needs to master, and in which order.<Cite n={1} /> Mathnasium Canada&apos;s parent guide then
          shows what a typical session looks like:<Cite n={1} />
        </p>
        <DataTable
          caption="A typical Mathnasium session, from Mathnasium Canada's parent guide"
          columns={["Part", "Minutes", "What happens"]}
          rows={[
            ["Warm-up", "5", "A short start to build confidence"],
            ["Prescriptives", "20", "Practice on the skills the assessment picked out"],
            ["Workout book", "15", "Number sense, mental math and problem solving"],
            ["Homework help", "15", "Instructors explain topics and check a sample of problems"],
            ["Cool-down", "5", "A short reflection and a game"],
          ]}
          note={
            <>
              The guide says the exact time split varies by location, the child&apos;s age and the needs instructors
              see.<Cite n={1} /> The 60-minute total is our sum of the listed parts.
            </>
          }
        />
        <p>
          So about a third of the hour is on the plan&apos;s target skills, and a quarter is homework help. If homework is the
          main battle at your house, that 15 minutes may matter more to you than the rest. Ask your centre how it splits the
          time for a child your age.
        </p>
      </Section>

      <Section title="When is Mathnasium more likely to be worth it?" id="good-fit">
        <p>A centre program like this tends to suit a child who:</p>
        <ul>
          <li>needs topics explained again, by someone other than a parent;</li>
          <li>works better with an adult nearby than alone at the kitchen table;</li>
          <li>has gaps across several topics, not just one, so a longer plan makes sense;</li>
          <li>can get to the centre two or three times a week without a fight;</li>
          <li>likes small rewards: the guide describes punch cards that children trade for items in a rewards cabinet.<Cite n={1} /></li>
        </ul>
        <p>
          The program asks for steady attendance. The parent guide tells families to come as often as the centre director
          recommends, and says missed sessions mean slower results.<Cite n={1} /> It also says that big improvement takes
          patience, because the program aims both to raise school grades and to build long-term mastery.<Cite n={1} /> Plan
          for months, not weeks.
        </p>
      </Section>

      <Section title="When might it not be worth the money?" id="poor-fit">
        <p>Think twice, or ask harder questions, if:</p>
        <ul>
          <li>
            <strong>Your child is stuck on one topic.</strong> A few weeks of focused help, from the teacher or a tutor, may be
            enough.
          </li>
          <li>
            <strong>Your child mainly needs practice.</strong> If they understand the ideas but are slow or make careless
            errors, short daily practice at home may do the job for less.
          </li>
          <li>
            <strong>The drive is hard.</strong> Two or three trips a week add up, and missed sessions slow the plan down.
          </li>
          <li>
            <strong>The cost would strain your budget for a year.</strong> A plan that stops after two months because of money
            gives you less than a smaller plan you can keep.
          </li>
        </ul>
        <p>
          On cost, BC centres give the price after the free assessment. Our guide to{" "}
          <Link href="/blog/mathnasium-cost-bc">what Mathnasium costs in BC</Link> uses Mathnasium Canada&apos;s own
          per-session range, read in October 2026, to estimate roughly $200 to $315 a month at 2 sessions a week and $300 to
          $455 at 3, plus an enrolment fee. Over a September to June school year, that is roughly $2,000 to $4,550 before the
          fee. Ask your centre for a written price.
        </p>
      </Section>

      <Section title="What does research say about tutoring?" id="research">
        <p>
          No study can tell you whether one centre will work for your child. But there is good research on tutoring in
          general. A 2020 review of tutoring experiments from preschool to Grade 12 found that tutoring programs have
          consistent, substantial positive effects on learning.<Cite n={2} />
        </p>
        <p>The same review found two patterns worth knowing:<Cite n={2} /></p>
        <ul>
          <li>Effects were stronger, on average, when teachers or paraprofessionals tutored than when nonprofessionals or parents did.</li>
          <li>Tutoring during the school day tended to have larger effects than tutoring after school.</li>
        </ul>
        <p>
          The review did not study Mathnasium itself. So use it as a checklist, not a verdict, and keep the second pattern in
          mind if your child would go after school. Ask who would teach your child and what training they have, and whether your child
          is fresh enough after school to learn.
        </p>
        <Callout label="A quick test" tone="sun">
          After the first month, ask your child to explain one new thing they learned at the centre. If they can show you how
          they solve it, the sessions are landing. If they cannot name anything, talk to the centre director.
        </Callout>
      </Section>

      <AssessmentCta slug="blog-is-mathnasium-worth-it">
        Before you commit to months of sessions, see where your child stands. Our free online math assessment shows their
        level and gaps.
      </AssessmentCta>

      <Section title="How do you know if it is working?" id="progress">
        <p>
          Mathnasium uses mastery checks, short quizzes to see if a child has mastered a skill, and progress reports that list
          the skills mastered, what comes next in the plan and attendance.<Cite n={1} /> Read them, but also check against
          school.
        </p>
        <p>
          In BC, children from Kindergarten to Grade 9 get marks on a four-point scale: Emerging, Developing, Proficient and
          Extending. The Ministry says Proficient is the goal for every student.<Cite n={3} /> Families get five reports a
          year: three written report cards and two informal ones, such as a parent-teacher conference.<Cite n={3} /> Our guide
          to <Link href="/resources/bc-proficiency-scale">the BC proficiency scale</Link> explains each level.
        </p>
        <p>Here is a simple way to judge it:</p>
        <ul>
          <li>Write down your child&apos;s math level on the report card before they start.</li>
          <li>Ask the centre which skills it will work on first, and when it expects to review the plan.</li>
          <li>At the next informal report or conference, ask the teacher if they see a change in those skills.</li>
          <li>Compare the next written report card with the first one.</li>
        </ul>
        <p>
          If the centre&apos;s reports show many skills mastered but the teacher sees no change, ask both sides why. The centre
          may be working on older gaps first, which can be the right call, but you should hear that plan clearly.
        </p>
      </Section>

      <Section title="What should you ask before you sign?" id="questions">
        <ul>
          <li>What is the monthly price for the number of sessions you recommend, and how much is the enrolment fee?</li>
          <li>How many children does one instructor work with at a time?</li>
          <li>How is the hour split for a child my child&apos;s age, and how much is homework help?</li>
          <li>Which skills will you start with, and how do they line up with what my child&apos;s class is doing this term?</li>
          <li>How often will I get a progress report, and when will we review the plan together?</li>
          <li>How much notice do you need if we stop?</li>
        </ul>
        <p>
          Ask two other options the same questions. Our <Link href="/resources/kumon-vs-mathnasium">Kumon vs Mathnasium
          guide</Link> compares the two biggest centres, and our guide to <Link href="/resources/kumon-alternatives">alternatives
          in BC</Link> covers tutors, learning centres, apps and workbooks.
        </p>
      </Section>

      <Section title="What if your child mostly needs practice at home?" id="home-practice">
        <p>
          Some children do not need someone to teach them again. They need regular practice at the right level, with gaps
          fixed in order, without the drive.
        </p>
        <p>
          Unica Learning is one option for that: a free online math assessment, then paper workbooks made for your
          child&apos;s level and gaps, mailed home. Your child works on paper for about 15 to 30 minutes a day, 5 days a
          week. Math is CAD 79.99 a month for the first child, with delivery included. See{" "}
          <Link href="/compare">how we compare</Link> with learning centres and tutors.
        </p>
      </Section>
    </>
  );
}
