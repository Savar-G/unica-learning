// Blog post: /blog/sylvan-learning-cost-bc
// Writers: replace `meta` and `Body` only. Blocks: see src/components/article.tsx. Rules: docs/blog-style.md.
import Link from "next/link";
import type { BlogMeta } from "@/lib/blog";
import { AssessmentCta, Callout, Cite, DataTable, KeyFacts, Section } from "@/components/article";

export const meta: BlogMeta = {
  slug: "sylvan-learning-cost-bc",
  title: "Sylvan Learning cost per month in BC: Surrey, Vancouver, Victoria",
  description:
    "Sylvan Learning cost in BC: centres list $55 to $75 a session, so 2 sessions a week is about $430 to $650 a month. Prices at each BC centre, December 2026.",
  category: "Comparing options",
  lead: "Most BC Sylvan centres print their prices. Here is what each one lists per session, and what that adds up to in a month and a year.",
  published: "2026-12-06",
  updated: "2026-12-06",
  faqs: [
    {
      q: "How much does Sylvan cost per month in BC?",
      a: "It depends on the centre and how many sessions a week your child goes. BC centres list $55 to $75 a session month to month. At 2 sessions a week, that is about $477 to $650 a month. A 12-month membership lowers the rate, to about $433 to $589 a month at 2 sessions a week.",
    },
    {
      q: "Does Sylvan charge a registration fee in BC?",
      a: "Yes. Every BC centre that lists prices charges a one-time registration fee on top of the sessions. As listed in December 2026, it ranges from $49 in Nanaimo to $195 in Abbotsford, Coquitlam, Kelowna, Langley and Surrey - White Rock.",
    },
    {
      q: "Is the Sylvan assessment free?",
      a: "Yes. Sylvan offers a free Insight Assessment for one subject. The centre uses it to build a learning plan and to recommend how many sessions a week your child should book.",
    },
    {
      q: "Can I cancel Sylvan any time?",
      a: "On the month-to-month plan, yes: BC centre pages say it is billed monthly and you can cancel anytime. The lower rates need a 6-month or 12-month minimum. Ask the centre what happens if you stop before the minimum ends.",
    },
    {
      q: "Can I pay for one Sylvan session at a time?",
      a: "Yes. BC centres list a single-session rate with no membership. It is $55 to $75. Sylvan of Surrey & Newton lists $65 per hour, which is lower than its own month-to-month membership rate of $69.",
    },
  ],
  sources: [
    { label: "Sylvan Learning of Surrey & Newton: membership pricing", url: "https://www.sylvanlearning.com/locations/ca/bc/surrey-tutoring/surrey-newton/pricing/", accessed: "2026-12-06" },
    { label: "Sylvan Learning of Vancouver - Kerrisdale: membership pricing", url: "https://www.sylvanlearning.com/locations/ca/bc/vancouver-tutoring/vancouver-kerrisdale/pricing/", accessed: "2026-12-06" },
    { label: "Sylvan Learning of Victoria: membership pricing", url: "https://www.sylvanlearning.com/locations/ca/bc/victoria-tutoring/victoria/pricing/", accessed: "2026-12-06" },
    { label: "Sylvan Learning of Surrey - White Rock: membership pricing", url: "https://www.sylvanlearning.com/locations/ca/bc/surrey-tutoring/surrey-white-rock/pricing/", accessed: "2026-12-06" },
    { label: "Sylvan Learning of Prince George: membership pricing", url: "https://www.sylvanlearning.com/locations/ca/bc/prince-george-tutoring/prince-george/pricing/", accessed: "2026-12-06" },
    { label: "Sylvan Learning of Nanaimo: membership pricing", url: "https://www.sylvanlearning.com/locations/ca/bc/nanaimo-tutoring/nanaimo/pricing/", accessed: "2026-12-06" },
    { label: "Sylvan Learning: British Columbia locations", url: "https://www.sylvanlearning.com/locations/ca/bc/", accessed: "2026-12-06" },
    { label: "Sylvan Learning of Surrey & Newton: centre page and FAQ", url: "https://www.sylvanlearning.com/locations/ca/bc/surrey-tutoring/surrey-newton/", accessed: "2026-12-06" },
    { label: "Sylvan Learning: home page, How Sylvan works", url: "https://www.sylvanlearning.com/", accessed: "2026-12-06" },
    { label: "Sylvan Learning of Langford and Colwood: pricing", url: "https://www.sylvanlearning.com/locations/ca/bc/colwood-tutoring/langford-and-colwood/pricing/", accessed: "2026-12-06" },
  ],
  related: ["/blog/sylvan-vs-kumon", "/resources/tutor-cost-bc", "/blog/mathnasium-cost-bc", "/resources/kumon-cost-bc"],
};

export default function Body() {
  return (
    <>
      <KeyFacts
        items={[
          <>BC Sylvan centres list $55 to $75 a session month to month, as listed in December 2026.<Cite n={1} /><Cite n={2} /><Cite n={5} /></>,
          <>At 2 sessions a week, that is about $477 to $650 a month (our estimate from the listed rates).</>,
          <>A 6-month or 12-month minimum lowers the rate by 5% or 10%, and so do a third or fourth session a week.<Cite n={1} /></>,
          <>Every centre with a price list adds a one-time registration fee: $49 to $195.<Cite n={6} /><Cite n={4} /></>,
          <>The first step, a single-subject Insight Assessment, is free.<Cite n={9} /></>,
        ]}
      />

      <p>
        Search for Sylvan prices and you mostly find US centres, priced in US dollars. BC centres set their own rates, and most of
        them print a price list on their own page. Sylvan charges per session, billed monthly, so the monthly cost depends on
        two choices: how many sessions a week, and how long you commit.
      </p>
      <p>
        At the most common BC rate, $69 a session, two sessions a week month to month comes to about $598 a month, plus a
        registration fee.<Cite n={1} /> Below is what each centre lists, what that adds up to, and the questions to ask before you
        sign.
      </p>

      <Section title="How does Sylvan charge?" id="how-it-charges">
        <p>
          Sylvan sells a membership: a set number of sessions each week, at one rate per session, billed
          monthly.<Cite n={1} /> You choose 2, 3 or 4 sessions a week. You also choose a plan length:
        </p>
        <ul>
          <li><strong>Month to month:</strong> the base rate, billed monthly, and you can cancel anytime.<Cite n={1} /></li>
          <li><strong>6-month minimum:</strong> 5% off the base rate.<Cite n={1} /></li>
          <li><strong>12-month minimum:</strong> 10% off the base rate.<Cite n={1} /></li>
        </ul>
        <p>
          On the 6 and 12-month plans, a third or fourth session a week lowers the rate further.<Cite n={1} /> A single session
          with no membership is also on the price list. The Surrey &amp; Newton centre lists it at $65 per hour.<Cite n={8} /> All
          plans add a one-time registration fee.<Cite n={1} />
        </p>
        <p>
          Before any of this, your child takes Sylvan&apos;s Insight Assessment. Sylvan describes it as an adaptive test, teacher
          observation and your child&apos;s own view of school, and it is free for one subject.<Cite n={9} /> The centre then
          builds a plan and recommends how many sessions a week to book.<Cite n={8} />
        </p>
      </Section>

      <Section title="What does each BC Sylvan centre charge?" id="centre-prices">
        <p>
          Sylvan lists 12 centres in BC.<Cite n={7} /> Eleven of them print a price list. Many share the same rates, so we grouped
          them.
        </p>
        <DataTable
          caption="Sylvan per-session rates at BC centres, as listed in December 2026"
          columns={["Centres", "Month to month", "12-month minimum (2, 3, 4 a week)", "Registration fee"]}
          rows={[
            ["Vancouver - Kerrisdale", "$75", "$68, $64, $60", "$75"],
            ["Surrey & Newton", "$69", "$63, $59, $56", "$149"],
            ["Surrey - White Rock, Abbotsford, Coquitlam, Kelowna, Langley", "$69", "$63, $59, $56", "$195"],
            ["Victoria", "$68", "$62, $58, $55", "$149"],
            ["Nanaimo", "$68", "$62, $58, $55", "$49"],
            ["Prince George", "$55", "$50, $47, $44", "$134"],
            ["Comox", "$55", "$50, $47, $44", "$50"],
            ["Langford and Colwood", "Not listed", "Not listed", "Not listed"],
          ]}
          note={<>Sources: each centre&apos;s own pricing page, read December 6, 2026.<Cite n={1} /><Cite n={2} /><Cite n={3} /><Cite n={4} /><Cite n={5} /><Cite n={6} /> Rates are set by each centre and can change.</>}
        />
        <p>
          The Langford and Colwood page shows only Sylvan&apos;s general guide: personalized tutoring from $50 per session, with
          rates that vary by location.<Cite n={10} /> Call that centre for its own price.
        </p>
      </Section>

      <Section title="What does that add up to in a month?" id="monthly-cost">
        <p>
          A year has 52 weeks, so a month has about 4.3 weeks on average. Two sessions a week is about 8.7 sessions a month, three
          is 13 and four is about 17. Here is what the listed rates add up to:
        </p>
        <DataTable
          caption="Estimated Sylvan cost per month in BC, by rate and sessions a week"
          columns={["Rate group", "2 a week", "3 a week", "4 a week"]}
          rows={[
            ["Kerrisdale, month to month ($75)", "About $650", "About $975", "About $1,300"],
            ["Kerrisdale, 12-month minimum", "About $589", "About $832", "About $1,040"],
            ["Surrey, Abbotsford, Coquitlam, Kelowna, Langley, month to month ($69)", "About $598", "About $897", "About $1,196"],
            ["Same centres, 12-month minimum", "About $546", "About $767", "About $971"],
            ["Victoria, Nanaimo, month to month ($68)", "About $589", "About $884", "About $1,179"],
            ["Same centres, 12-month minimum", "About $537", "About $754", "About $953"],
            ["Prince George, Comox, month to month ($55)", "About $477", "About $715", "About $953"],
            ["Same centres, 12-month minimum", "About $433", "About $611", "About $763"],
          ]}
          note={<>Our arithmetic from the listed per-session rates: rate x sessions a week x 52 / 12.<Cite n={1} /><Cite n={2} /><Cite n={3} /><Cite n={5} /> The registration fee comes on top. Your monthly bill may differ, so ask the centre how it bills.</>}
        />
        <p>
          Five of the six centres in the Lower Mainland and the Fraser Valley list $69 a session. Two sessions a week there is close to $600 a month.
        </p>
      </Section>

      <Section title="Why do Sylvan prices online look different?" id="online-prices">
        <p>
          Most pages that rank for Sylvan prices describe US centres. Their numbers are in US dollars and often come from one
          American centre or from estimates on other sites. They do not tell you what a centre in Coquitlam or Kelowna charges.
        </p>
        <p>
          Sylvan&apos;s own general guide says the same thing: its centres are locally owned, so pricing varies by location, and
          personalized tutoring starts at about $50 per session.<Cite n={10} /> The BC centre pages are the better source. Each one
          says its rates are set by that centre.<Cite n={1} /><Cite n={2} />
        </p>
        <p>
          The price also leaves out costs that do not show on the bill. Each session happens at the centre, so count the drive
          or the bus, twice or more a week, and the time you wait. If two of your children would go, ask if the centre has a
          family rate. The BC price lists do not show one.
        </p>
      </Section>

      <Section title="Is a 12-month membership worth it?" id="commitment">
        <p>
          It saves money only if your child keeps going for the whole year. Take two sessions a week at Surrey &amp; Newton:
        </p>
        <ul>
          <li>Month to month: $69 x 104 sessions = $7,176, plus $149 registration = $7,325 for the year.<Cite n={1} /></li>
          <li>12-month minimum: $63 x 104 sessions = $6,552, plus $149 = $6,701.<Cite n={1} /></li>
        </ul>
        <p>
          That is $624 less over a full year. If your child only needs help with one topic, such as fractions, a few months may be
          enough. In that case the month-to-month plan, which you can cancel anytime, can cost less in total.<Cite n={1} />
        </p>
        <Callout label="Before you sign a minimum" tone="sun">
          <p>
            Start month to month for the first one or two months. You will see if your child likes the sessions and if the
            schedule works. You can ask the centre if it will move you to the lower rate later.
          </p>
        </Callout>
      </Section>

      <AssessmentCta slug="blog-sylvan-learning-cost-bc">
        Not sure how much help your child needs? Our free online math assessment shows their math level and gaps before you pay for sessions.
      </AssessmentCta>

      <Section title="How does Sylvan compare with other options in BC?" id="compare">
        <p>
          Sylvan charges for each session with a teacher at the centre, so the total adds up quickly at 2 or more sessions a week. Sylvan says it
          uses certified teachers, trained in the Sylvan method, and covers kindergarten to grade 12.<Cite n={9} /> BC centres
          such as Surrey &amp; Newton list math, reading and writing.<Cite n={8} />
        </p>
        <ul>
          <li><strong>Kumon:</strong> a monthly fee per subject, with daily worksheets mostly done at home. See <Link href="/resources/kumon-cost-bc">what Kumon costs in BC</Link> and <Link href="/blog/sylvan-vs-kumon">Sylvan vs Kumon</Link>.</li>
          <li><strong>Mathnasium:</strong> a math-only centre with a monthly membership. See <Link href="/blog/mathnasium-cost-bc">how much Mathnasium costs in BC</Link>.</li>
          <li><strong>A private tutor:</strong> one-on-one, often by the hour. See <Link href="/resources/tutor-cost-bc">tutor costs in BC</Link>.</li>
        </ul>
        <p>
          Unica Learning is a home option for math. After a free online assessment, two paper workbooks made for your child arrive
          each month, for CAD 79.99 a month for the first child, with delivery included. Your child works on paper for about 15 to
          30 minutes a day, 5 days a week. See <Link href="/compare">how we compare</Link> with learning centres and tutors.
        </p>
      </Section>

      <Section title="What should I ask the Sylvan centre?" id="questions">
        <Callout label="Take this list to the assessment" tone="sky">
          <ul>
            <li>How many sessions a week do you recommend for my child, and why?</li>
            <li>How long is each session, and how many students does one teacher work with at a time?</li>
            <li>What will my monthly bill be, and how do you bill a month with 5 weeks or a holiday?</li>
            <li>What happens if we stop before a 6 or 12-month minimum ends?</li>
            <li>Is there an offer on the registration fee right now?</li>
          </ul>
        </Callout>
        <p>
          Ask for the answers in writing. Rates and fees differ between centres, even two centres in the same city, such as Surrey
          &amp; Newton and Surrey - White Rock.<Cite n={1} /><Cite n={4} />
        </p>
      </Section>
    </>
  );
}
