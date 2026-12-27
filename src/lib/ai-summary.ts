import { assessmentSteps, planAvailability, workbookWaitlist } from "@/lib/assessment-start-copy";
import { familyMonthly, familyPricing } from "@/lib/family-pricing";
import { FAQ } from "@/lib/faq";
import { PARENT_NOT_YOURS, PARENT_NOTE, PARENT_YOURS } from "@/lib/parent";
import { SITE_URL } from "@/lib/metadata";
import { resourcePath, RESOURCES } from "@/lib/resources";
import { blogPath, BLOG_POSTS } from "@/lib/blog";
import { ASSESSMENT_ELIGIBILITY, BRAND, DELIVERY_AREA, PLANS } from "@/lib/site";
import { SUPPORT_EMAIL } from "@/lib/contact";

const url = (path: string) => `${SITE_URL}${path}`;

const familyTerms = `- ${familyPricing.rates}
- Regular monthly totals before discounts
  - 1 child costs CAD ${familyMonthly(1)} in Canada or USD ${familyMonthly(1, "USD")} in the United States
  - 2 children cost CAD ${familyMonthly(2)} in Canada or USD ${familyMonthly(2, "USD")} in the United States
  - 3 children cost CAD ${familyMonthly(3)} in Canada or USD ${familyMonthly(3, "USD")} in the United States
- ${familyPricing.budgetQuestion} ${familyPricing.budgetAnswer}
- ${familyPricing.payment}
- ${familyPricing.cancel}`;

export function pricingMarkdown(): string {
  return `# Pricing - ${BRAND}

Families in Canada pay in Canadian dollars. Families in the United States pay in US dollars. ${familyPricing.delivery} There is one plan: math.

## ${PLANS.one.name} (${PLANS.one.note})
${familyTerms}
- Includes: 2 personalized math workbooks a month, one every two weeks; the Unica website, where parents scan finished pages with a phone and see progress, and where children in Grade 3 and up can call Maya, the Teaching Assistant; delivery

## Terms
- The online math assessment is free and comes before any plan or card. Families across Canada and the United States can take the free online math assessment. Check whether your child’s grade is open at ${url("/start")}
- After the report, families in Canada and the United States can choose the plan and add a card. ${workbookWaitlist} Nothing is charged when the card is added.
- Cancel anytime. Once the first workbook arrives, you can pause from your account for up to 8 weeks a year, or contact us to arrange a pause.

More: ${url("/pricing")}
`;
}

export function llmsTxt(): string {
  const faq = FAQ.map(({ question, answer }) => `### ${question}\n${answer}`).join("\n\n");
  const guides = RESOURCES.map(({ meta }) => `- [${meta.title}](${url(resourcePath(meta.slug))})`).join("\n");
  const posts = BLOG_POSTS.map(({ meta }) => `- [${meta.title}](${url(blogPath(meta.slug))}): ${meta.published}`).join("\n");
  return `# ${BRAND}

> A personalized math learning program for children in Grades 3 to 12 in ${DELIVERY_AREA}. Each child gets paper workbooks made for them and adapted after every book. Math starts at CAD ${familyMonthly(1)} a month in Canada or USD ${familyMonthly(1, "USD")} a month in the United States for one child, delivery included.

${BRAND} is made in Vancouver, BC. ${ASSESSMENT_ELIGIBILITY} The assessment finds each child's math level and gaps. ${assessmentSteps.start} ${assessmentSteps.report} ${planAvailability} ${workbookWaitlist} A child on the program works on paper workbooks on their own for 15-30 minutes a day, 5 days a week. The parent scans finished pages with a phone on the Unica website and sees progress on the parent dashboard there; there is nothing to install. Children in Grade 3 and up can call Maya, the Teaching Assistant, for help. Each book is matched to the child's level and gaps; province-specific curriculum alignment is expanding.

## How it works
1. Assess: your child takes the free math assessment online, on a laptop or tablet. The report shows their math level and gaps. ${planAvailability} ${workbookWaitlist}
2. Deliver: we mail a workbook matched to your child's level and gaps.
3. Practice: your child works on paper on their own for about 15-30 minutes a day, 5 days a week.
4. Scan: you take a photo of each finished page with your phone, on the Unica website. We mark the work, show you the gaps, and give the solutions.
5. Adapt: based on how they did, we choose and adjust the next workbook: more practice where they are struggling, and moving ahead where they are ready.
6. Repeat: the next book arrives before the current one runs out.

## What it takes from a parent
You do not have to:
${PARENT_NOT_YOURS.map(([job, how]) => `- ${job}. ${how}`).join("\n")}

What stays with you:
${PARENT_YOURS.map((t) => `- ${t}`).join("\n")}

${PARENT_NOTE}

## Who it is for
${ASSESSMENT_ELIGIBILITY} The paid program is open to families across ${DELIVERY_AREA} and follows the BC curriculum. We deliver workbooks across both countries.

## Pricing
- Free online math assessment before you choose a plan. ${familyPricing.delivery} Cancel anytime.
${familyTerms}
- Details: ${url("/pricing.md")}

## Pages
- [Math program pricing](${url("/pricing")}): monthly prices, sibling discount, payment timing and cancellation
- [How the free assessment works](${url("/math-assessment")}): what it checks, how to start and what the report includes
- [Free Grade 5 math placement test for Ontario families](${url("/math-assessment/ontario-grade-5")}): see report requirements and try a fractions, decimals and percents check at home.
- [Free math assessment for US families](${url("/math-assessment/us")}): use the free report for school or homeschool, and see the US plan price.
- [Home](${url("/")}): what ${BRAND} is, how it works, pricing and FAQ
- [Free math assessment](${url("/start")}): ${assessmentSteps.start}
- [Our story](${url("/our-story")}): why we built ${BRAND}
- [How we compare](${url("/compare")}): ${BRAND} side by side with private tutors, learning centres and online learning platforms
- [What's included](${url("/whats-included")}): everything a child gets, in the order it happens: the free assessment, the workbook, the AI Teaching Assistant, page scanning, the parent dashboard and the next workbook
- [Curriculum](${url("/curriculum")}): a guide to the math skills children practise at different levels
- [Rewards](${url("/rewards")}): how children earn points for finished pages and full weeks of practice, and trade them for prizes their parent approves
- [Sample report](${url("/sample-report")}): the report a parent gets after the free online math assessment, for a sample Grade 3 child working at a Grade 2 level
- [Pricing](${url("/pricing.md")}): plans and terms in plain text
- [Contact](${url("/contact")}): send us a question about the free assessment, plans or your account
- [Privacy](${url("/privacy")})
- [Terms](${url("/terms")})

## Guides
- [Guides for BC parents](${url("/resources")}): all guides by topic
${guides}

## Blog
- [Blog](${url("/blog")}): posts for parents, newest first
${posts}

## FAQ

${faq}

## Contact
${SUPPORT_EMAIL}
`;
}
