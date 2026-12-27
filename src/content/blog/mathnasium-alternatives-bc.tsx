import Link from "next/link";
import type { BlogMeta } from "@/lib/blog";
import { AssessmentCta, Callout, Cite, DataTable, KeyFacts, Section } from "@/components/article";

export const meta: BlogMeta = {
  slug: "mathnasium-alternatives-bc",
  title: "Mathnasium alternatives in BC: centres, tutors and practice at home",
  description:
    "Mathnasium alternatives in BC: Sylvan, Oxford Learning, Spirit of Math, private tutors and practice at home, with prices as listed in December 2026.",
  category: "Comparing options",
  lead: "What each option near Mathnasium costs in BC, what kind of child it suits, and what to ask before you switch.",
  published: "2026-12-27",
  updated: "2026-12-27",
  faqs: [
    {
      q: "What is cheaper than Mathnasium in BC?",
      a: "Against Mathnasium's own estimate of $25 to $35 a session, practice at home and free resources cost less. A private tutor for one hour twice a week is about $373 to $390 a month at one Vancouver company. Learning centres such as Sylvan and Oxford Learning list higher prices too.",
    },
    {
      q: "Is there a free alternative to Mathnasium?",
      a: "Yes, with limits. JUMP Math, a charity, offers a free account with free and paid resources for parents. Your child's teacher is also a free first step: ask which topics your child is missing. Neither gives your child a person who checks their work every week.",
    },
    {
      q: "Does Mathnasium give homework?",
      a: "No. Mathnasium Canada says all learning happens in the session, and that it sets aside time in each session to help with school homework. If your child needs short daily practice between visits, you would add that at home.",
    },
    {
      q: "Is there an online alternative to Mathnasium in Canada?",
      a: "Many private tutors teach online, and some charge a little less online than in person. Mathnasium itself also teaches online, and its North Vancouver centre says the membership price is the same online or in person.",
    },
    {
      q: "Is Sylvan or Mathnasium better?",
      a: "They suit different needs. Mathnasium teaches math only. Sylvan of Surrey & Newton also tutors reading and writing, and BC Sylvan centres print a price per session: $55 to $75 month to month, as listed in December 2026. Mathnasium BC centres do not print a price, so ask both for a written quote.",
    },
  ],
  sources: [
    { label: "Mathnasium Canada: Contact us, FAQ", url: "https://www.mathnasium.com/ca/contact-us", accessed: "2026-12-27" },
    { label: "Mathnasium of North Vancouver: centre page and FAQ", url: "https://www.mathnasium.com/ca/math-centres/northvancouver", accessed: "2026-12-27" },
    { label: "Mathnasium Canada: How we compare", url: "https://www.mathnasium.com/ca/how-we-compare", accessed: "2026-12-27" },
    { label: "Sylvan Learning of Surrey & Newton: membership pricing", url: "https://www.sylvanlearning.com/locations/ca/bc/surrey-tutoring/surrey-newton/pricing/", accessed: "2026-12-27" },
    { label: "Sylvan Learning of Vancouver - Kerrisdale: membership pricing", url: "https://www.sylvanlearning.com/locations/ca/bc/vancouver-tutoring/vancouver-kerrisdale/pricing/", accessed: "2026-12-27" },
    { label: "Sylvan Learning of Prince George: membership pricing", url: "https://www.sylvanlearning.com/locations/ca/bc/prince-george-tutoring/prince-george/pricing/", accessed: "2026-12-27" },
    { label: "Oxford Learning: South Surrey Panorama centre page", url: "https://oxfordlearning.com/locations/south-surrey-tutoring/", accessed: "2026-12-27" },
    { label: "Oxford Learning: Tutoring FAQs", url: "https://oxfordlearning.com/tutoring-faqs/", accessed: "2026-12-27" },
    { label: "Spirit of Math Vancouver: 2026-27 class schedule and fees (PDF)", url: "https://spiritofmath.com/wp-content/uploads/2025/12/2026-27-Campus-Class-Schedule-VAN-2-1.pdf", accessed: "2026-12-27" },
    { label: "Math Tutor Network (Vancouver): rates", url: "https://www.mathtutornetwork.com/rates.html", accessed: "2026-12-27" },
    { label: "Spirit of Math: home page, Get Started", url: "https://spiritofmath.com/", accessed: "2026-12-27" },
    { label: "JUMP Math: home page and Resource Center", url: "https://jumpmath.org/", accessed: "2026-12-27" },
    { label: "Sylvan Learning of Surrey & Newton: centre page and FAQ", url: "https://www.sylvanlearning.com/locations/ca/bc/surrey-tutoring/surrey-newton/", accessed: "2026-12-27" },
  ],
  related: ["/resources/kumon-alternatives", "/blog/mathnasium-cost-bc", "/blog/is-mathnasium-worth-it", "/resources/tutor-cost-bc"],
};

export default function Body() {
  return (
    <>
      <KeyFacts
        items={[
          <>Mathnasium Canada puts its cost at about $25 to $35 a session, with 2 to 3 visits a week.<Cite n={1} /></>,
          <>BC Sylvan centres list $55 to $75 a session month to month, as listed in December 2026.<Cite n={4} /><Cite n={5} /><Cite n={6} /></>,
          <>One Oxford Learning centre in South Surrey lists $496 a month for 2 hours a week.<Cite n={7} /></>,
          <>A Vancouver tutoring company lists private K to 7 math lessons from $38 an hour online, plus $5 for a lesson under 1.5 hours.<Cite n={10} /></>,
          <>Spirit of Math in Vancouver lists $3,600 a year up to grade 8 for new students, one class a week.<Cite n={9} /><Cite n={11} /></>,
        ]}
      />

      <p>
        The right alternative depends on why Mathnasium is not working for you. If the price is the problem, practice at home costs
        the least, and a private tutor costs less than most learning centres. If your child needs more than math, a general centre such as Sylvan or Oxford
        Learning covers reading and writing too. If your child is ahead and wants a challenge, Spirit of Math is built for that.
        If the drive is the problem, look at online tutoring or practice at home.
      </p>
      <p>
        Most lists of Mathnasium alternatives describe US companies and US prices. Below are the options a family in Vancouver,
        Surrey or Victoria can actually use, with the prices each provider prints on its own BC pages.
      </p>

      <Section title="What does Mathnasium offer, and what does it leave out?" id="what-it-offers">
        <p>
          Mathnasium is a math-only learning centre for kindergarten to grade 12.<Cite n={1} /><Cite n={3} /> It recommends 2
          to 3 visits a week and charges a flat enrolment fee, then a monthly membership.<Cite n={1} /><Cite n={2} /> It says the
          cost is usually equal to $25 to $35 a session, but BC centre pages do not print a price.<Cite n={1} /><Cite n={2} />
        </p>
        <p>
          Two things are worth knowing before you compare. Mathnasium gives no homework: all learning happens in the session, and
          each session sets aside time to help with school homework.<Cite n={1} /> It also teaches online, and the North
          Vancouver centre says the price is the same online or in person.<Cite n={2} />
        </p>
        <p>
          That leaves five common reasons to look elsewhere: the cost, the drive two or three times a week, a need for
          subjects other than math, a child who is ahead and bored, or a child who needs daily practice between visits. For a
          closer look at the program itself, read <Link href="/blog/is-mathnasium-worth-it">is Mathnasium worth it?</Link>
        </p>
      </Section>

      <Section title="What do the alternatives cost in BC?" id="costs">
        <DataTable
          caption="Mathnasium and its alternatives in BC, as listed in December 2026"
          columns={["Option", "Format", "Price as listed", "About a month at 2 a week"]}
          rows={[
            ["Mathnasium", "Centre or online, math only", "About $25 to $35 a session (Mathnasium Canada)", "About $217 to $303"],
            ["Sylvan", "Centre, math, reading, writing", "$55 to $75 a session month to month", "About $477 to $650"],
            ["Oxford Learning, South Surrey Panorama", "Centre, 3 students per teacher", "$496 a month for 2 hours a week", "$496"],
            ["Spirit of Math, Vancouver", "Weekly class, for strong students", "$3,600 a year, SK to grade 8", "One class a week, about $92 a class"],
            ["Private tutor, Vancouver company", "One-on-one, online or in person", "From $38 to $40 an hour, K to 7, plus $5 for a lesson under 1.5 hours", "About $373 to $390 for two 1-hour lessons"],
          ]}
          note={<>Sources: each provider&apos;s own page, read December 27, 2026.<Cite n={1} /><Cite n={4} /><Cite n={5} /><Cite n={6} /><Cite n={7} /><Cite n={8} /><Cite n={9} /><Cite n={10} /> Monthly figures are our arithmetic: rate x 2 a week x 52 / 12. For the tutor, the rate includes the $5 fee. Spirit of Math: $3,600 over 39 classes. Enrolment and registration fees come on top. Prices vary by centre and change.</>}
        />
        <p>
          The one-time fees differ a lot. Sylvan lists $75 at Kerrisdale, $134 in Prince George and $149 at Surrey &amp;
          Newton.<Cite n={5} /><Cite n={6} /><Cite n={4} /> Oxford Learning in South Surrey lists $250, which includes a learning
          profile of your child.<Cite n={7} /> Spirit of Math lists $30 per child each year.<Cite n={9} /> Mathnasium does not
          print its enrolment fee.<Cite n={2} />
        </p>
        <p>
          Kumon is the other big name, and its method is different. Our{" "}
          <Link href="/resources/kumon-vs-mathnasium">Kumon vs Mathnasium guide</Link> compares the two, and{" "}
          <Link href="/resources/kumon-cost-bc">what Kumon costs in BC</Link> has its prices.
        </p>
      </Section>

      <Section title="What does a school year add up to?" id="school-year">
        <p>
          Monthly prices hide the real total. Here is what 2 hours or sessions a week comes to over 40 weeks, roughly September to
          June, with the one-time fee added where the provider prints it:
        </p>
        <ul>
          <li><strong>Mathnasium:</strong> 80 sessions at $25 to $35 is about $2,000 to $2,800, plus an enrolment fee it does not print.<Cite n={1} /></li>
          <li><strong>Private tutor:</strong> 80 one-hour lessons at $43 to $45 (the hourly rate plus the $5 short-lesson fee) is $3,440 to $3,600.<Cite n={10} /></li>
          <li><strong>Spirit of Math, Vancouver:</strong> $3,600 plus $30 registration, for 39 weekly classes, SK to grade 8.<Cite n={9} /></li>
          <li><strong>Oxford Learning, South Surrey Panorama:</strong> 10 months at $496 is $4,960, plus $250.<Cite n={7} /></li>
          <li><strong>Sylvan, Surrey &amp; Newton, month to month:</strong> 80 sessions at $69 is $5,520, plus $149.<Cite n={4} /></li>
        </ul>
        <p>
          Your child may not need a full year. If the gap is one topic, such as fractions or division, a few months of focused
          help can be enough. That is a reason to avoid a long minimum term until you see how your child does.
        </p>
      </Section>

      <Section title="Which alternative fits your child?" id="fit">
        <ul>
          <li>
            <strong>Your child needs things explained, one-on-one:</strong> a private tutor. You pick the hours, and the tutor
            can work on this week&apos;s unit. One Vancouver company lists K to 7 math from $38 an hour online and $40 in person,
            rising to $44 and $46 for Math 12, plus $5 for a lesson under 1.5 hours.<Cite n={10} /> See <Link href="/resources/tutor-cost-bc">tutor costs in BC</Link>.
          </li>
          <li>
            <strong>Your child struggles in more than math:</strong> a general centre. Sylvan of Surrey &amp; Newton tutors math,
            reading and writing.<Cite n={13} /> Oxford Learning seats three students per teacher in its regular programs.<Cite n={8} /> Both
            cost more per month than Mathnasium&apos;s own estimate.
          </li>
          <li>
            <strong>Your child is ahead and bored:</strong> Spirit of Math. Students who join hold a B+ average or higher at
            school and take an assessment class first. Classes meet once a week, with weekly homework.<Cite n={11} /> See{" "}
            <Link href="/blog/is-spirit-of-math-worth-it">is Spirit of Math worth it?</Link>
          </li>
          <li>
            <strong>Your child understands the lesson but forgets it:</strong> short daily practice at home, which a centre
            visit twice a week does not give.
          </li>
        </ul>
        <p>
          The first step is the same for each: find out which topics your child is missing. For example, if your child in grade 5
          struggles with fractions, check their multiplication facts first. What you find decides what kind of help is worth paying for.
        </p>
      </Section>

      <AssessmentCta slug="blog-mathnasium-alternatives-bc">
        Not sure which kind of help your child needs? Our free online math assessment shows their math level and gaps.
      </AssessmentCta>

      <Section title="What if your child mostly needs practice at home?" id="home-practice">
        <p>
          Some children understand a topic in class and lose it a week later. Two visits a week do not
          fix that on their own, and Mathnasium does not send work home.<Cite n={1} /> What helps is a little practice on most
          days, at the right level.
        </p>
        <p>
          Unica Learning is a personalized math learning program for grades 3 to 12 that works at home. After a free online
          assessment, two paper workbooks made for your child arrive each month, for CAD 79.99 a month for the first child, with
          delivery included. Your child works on paper for about 15 to 30 minutes a day, 5 days a week. It works alongside
          school. See <Link href="/compare">how we compare</Link> with centres and tutors.
        </p>
        <p>
          For a free start, JUMP Math, a charity, lets you create a free account for free and paid resources, for teachers and
          for parents helping at home.<Cite n={12} /> Your child&apos;s teacher is free too. Ask which topics your child is
          missing and what to practise.
        </p>
        <Callout label="A simple routine" tone="sun">
          <p>
            Pick the same 15 minutes each school day, for example right after a snack. Keep it short and on paper, and stop on a
            question your child gets right.
          </p>
        </Callout>
      </Section>

      <Section title="Can you get help without driving to a centre?" id="online">
        <p>
          Yes. If the drive across Surrey or Burnaby twice a week is the problem, you have three choices:
        </p>
        <ul>
          <li><strong>Mathnasium online:</strong> live sessions with the same plan, at the same price as in person at North Vancouver.<Cite n={2} /></li>
          <li><strong>An online tutor:</strong> the Vancouver company above charges $2 an hour less online than in person.<Cite n={10} /></li>
          <li><strong>Practice at home:</strong> no trips at all, but no live teacher in the room either.</li>
        </ul>
      </Section>

      <Section title="What should you ask before you switch?" id="questions">
        <Callout label="Questions for any centre or tutor" tone="sky">
          <ul>
            <li>What will my monthly bill be for the plan you recommend, in writing?</li>
            <li>How much is the enrolment or registration fee, and is there an offer on it?</li>
            <li>How many children does one teacher work with at a time?</li>
            <li>Does my child get work to do at home between sessions?</li>
            <li>How much notice do you need if we stop, and is there a minimum term?</li>
          </ul>
        </Callout>
        <p>
          If your child is in Mathnasium now, ask the centre for its latest progress check before you leave. It tells the next
          tutor or program where to start.
        </p>
      </Section>
    </>
  );
}
