import { workbookWaitlist } from "@/lib/assessment-start-copy";
import Link from "next/link";
import { ResourcesShell, Section } from "@/components/article";
import { StartLink, StartNote } from "@/components/start-link";
import { Eyebrow } from "@/ds";
import { familyMonthly, familyPricing } from "@/lib/family-pricing";
import { pageMetadata } from "@/lib/metadata";
import { pageJsonLd } from "@/lib/structured-data";
import { ASSESSMENT_ELIGIBILITY, BRAND, DELIVERY_AREA, PLAN_CURRENCIES, PLANS } from "@/lib/site";
import styles from "./pricing.module.css";

const title = "Math program pricing for families";
const PAGE = { path: "/pricing", title, description: `Math costs CAD ${familyMonthly(1)} a month for your first child in Canada and USD ${familyMonthly(1, "USD")} in the United States. See family totals and when you pay.` };
export const metadata = pageMetadata(PAGE);

export default function PricingPage() {
  return (
    <ResourcesShell navSrc="pricing-nav" jsonLd={pageJsonLd(PAGE)}>
      <main id="main" className="res res-article">
        <header className="res-head">
          <Eyebrow>Family pricing</Eyebrow>
          <h1>A personalized math learning program for {PLANS.one.note}.</h1>
          <p className="res-lead">{familyPricing.rates} {familyPricing.delivery} Cancel anytime.</p>
          {PLAN_CURRENCIES.map(currency => (
            <figure key={currency} className={styles.comparison}>
              <figcaption>Regular monthly totals in {currency === "USD" ? "the United States" : "Canada"}, before discounts</figcaption>
              <dl>
                {[1, 2, 3].map(count => (
                  <div key={count}>
                    <dt>{count} {count === 1 ? "child" : "children"}</dt>
                    <dd>{currency} {familyMonthly(count, currency)}</dd>
                  </div>
                ))}
              </dl>
            </figure>
          ))}
        </header>
        <div className="res-body">
          <Section title={familyPricing.budgetQuestion} id="two-children">
            <p>{familyPricing.budgetAnswer} Each child gets two personalized math workbooks a month to practise at home. You scan their pages with your phone and see each child’s progress separately.</p>
            <p>If your children need someone to explain a step in person, <Link href="/compare">compare home practice with tutoring</Link>.</p>
          </Section>
          <Section title="When you pay">
            <ol>
              <li>Take the <Link href="/math-assessment">free online math assessment</Link> anywhere in Canada or the United States. No card is needed.</li>
              <li>The paid program is open to families across {DELIVERY_AREA}. Workbooks follow the British Columbia curriculum, not US state standards. After the report, choose a plan and add a card only if you want to continue. Nothing is charged when you add it. {workbookWaitlist}</li>
              <li>{familyPricing.payment}</li>
            </ol>
            <p>{familyPricing.cancel}</p>
          </Section>
          <Section title="Family referrals">
            <p>Share Unica with another family. They get 50% off their first paid month. After their first successful payment, your family gets 50% off one paid month too. The discount covers each enrolled child, including the sibling price. Separate referrals give separate discounted months. <Link href="/terms#referrals">Read the referral rules</Link>.</p>
          </Section>
          <Section title="What is included">
            <ul>
              <li>A free online math assessment and report before you choose a plan.</li>
              <li>A program built from your child&apos;s level and gaps.</li>
              <li>Two paper workbooks a month, mailed home.</li>
              <li>The Unica Teaching Assistant*, within daily limits.</li>
              <li>The parent dashboard on our website for page scans, answer checks, solutions and progress reports.</li>
              <li>Rewards for completed practice.</li>
              <li>{familyPricing.delivery}</li>
            </ul>
            <p className="plan-foot">*The Unica Teaching Assistant is for Grade 3 and up.</p>
            <p>Each child takes their own assessment and gets their own workbooks and progress report. <Link href="/whats-included">See everything included in the program</Link>.</p>
          </Section>
          <Section title="Pauses, cancellation and program limits">
            <p>Cancel anytime from your account, or <Link href="/contact">contact us</Link>. Once your first workbook arrives, you can pause from your account for up to 8 weeks a year, or contact us to arrange a pause.</p>
            <p>The program is for math. Reading is planned for later. Each book follows your child&apos;s level and gaps. Province-specific curriculum alignment is expanding, so the books may not yet cover every topic in your local curriculum.</p>
            <p><Link href="/compare">Compare {BRAND} with tutors and learning centres</Link>, or <Link href="/sample-report">read a sample assessment report</Link>.</p>
          </Section>
          <div className="res-cta">
            <p>{ASSESSMENT_ELIGIBILITY} No card is needed.</p>
            <div><StartLink src="pricing-page">Take free assessment <span aria-hidden="true">→</span></StartLink><StartNote /></div>
          </div>
        </div>
      </main>
    </ResourcesShell>
  );
}
