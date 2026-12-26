import { describe, expect, it, vi } from "vitest";
import { FAQ } from "@/lib/faq";
import { llmsTxt, pricingMarkdown } from "@/lib/ai-summary";
import { SITE_DESCRIPTION } from "@/lib/metadata";
import { homeJsonLd } from "@/lib/structured-data";
import { PARENT_LEAD, PARENT_NOT_YOURS, PARENT_NOTE, PARENT_TITLE, PARENT_YOURS } from "@/lib/parent";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement, type ComponentType } from "react";
import { Footer, Hero, Pricing as HomePricing, PromiseCards } from "@/components/sections";
import { How } from "@/components/how-it-works";
import { ComparePage } from "@/components/compare-page";
import { CurriculumPage } from "@/components/curriculum-page";
import { BLOG_POSTS } from "@/lib/blog";
import { RESOURCES } from "@/lib/resources";
import { cancelWords, cardTerms, paymentWords } from "@/lib/family-plan-words";
import { priceWithOffer } from "@/lib/site";
import { WORKBOOK_DELAY_NOTICE } from "@/lib/workbook-delay";
import { workbookEmail } from "@/lib/workbook-email";
import TutorGuide from "@/content/blog/does-my-child-need-a-tutor";
import Assessment from "@/app/(site)/math-assessment/page";
import KumonGuide from "@/content/resources/kumon-alternatives";
import Pricing, { metadata as pricingMetadata } from "@/app/(site)/pricing/page";
import Terms from "@/app/(site)/terms/page";
import Privacy from "@/app/(site)/privacy/page";

vi.mock("server-only", () => ({}));

const answer = (question: RegExp) => {
  const item = FAQ.find((f) => question.test(f.question));
  if (!item) throw new Error(`No FAQ question matches ${question}`);
  return item.answer;
};

describe("family pricing", () => {
  const main = renderToStaticMarkup(Pricing()).split("<main")[1].split("</main>")[0];
  const page = main.replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'").replace(/\s+/g, " ");
  const summaries = [llmsTxt().split("## Pricing\n")[1].split("## Pages")[0], pricingMarkdown()];

  it("shows regular monthly totals and keeps the referral terms separate", () => {
    for (const text of [page, ...summaries]) {
      expect(text).toMatch(/before discounts/i);
      expect(text).toMatch(/1 child (?:costs )?CAD 79\.99/);
      expect(text).toMatch(/2 children (?:cost )?CAD 139\.98/);
      expect(text).toMatch(/3 children (?:cost )?CAD 199\.97/);
      expect(text).toContain("CAD 59.99");
    }
    expect(page).toContain("After their first successful payment");
    expect(page).toContain("Separate referrals give separate discounted months");
    expect(main).toContain('href="/terms#referrals"');
  });

  it("answers the two-child budget question with the regular total across buying guides", () => {
    const guide = renderToStaticMarkup(KumonGuide());
    for (const text of [page, guide.replace(/<[^>]+>/g, " "), ...summaries]) {
      expect(text).toMatch(/two children.*under CAD 150 a month in BC\?\s+[^?]*CAD 139\.98 a month.*delivery/i);
    }
    expect(main).toContain('id="two-children"');
  });

  it("says when the first payment is and how to avoid it", () => {
    for (const text of [page, answer(/card/), ...summaries]) {
      expect(text).toContain("Your first payment is taken after delivery of your first workbook is confirmed.");
      expect(text).toContain("To stop before the plan starts, email contact@unicalearning.com and you pay nothing. After it starts, you can cancel in your account at any time.");
    }
  });
});

describe("the FAQ describes the online math assessment", () => {
  it("states the sibling price and what each child receives", () => {
    const a = answer(/sibling discount/);
    expect(a).toMatch(/first child is CAD 79\.99 a month/);
    expect(a).toMatch(/additional child is CAD 59\.99/);
    expect(a).toMatch(/first child is USD 55\.99 a month and each additional child is USD 39\.99/);
    expect(a).toMatch(/Before discounts, two children come to CAD 139\.98 or USD 95\.98 a month, and three come to CAD 199\.97 or USD 135\.97\./);
    expect(a).toMatch(/own assessment/);
    expect(a).toMatch(/own progress report/);
  });

  it("describes Maya and her limits on the public FAQ and summaries", () => {
    const how = answer(/How does the AI Teaching Assistant work/);
    expect(how).toMatch(/Grade 3 and up/);
    expect(how).toMatch(/call Maya/);
    expect(how).toMatch(/cannot teach a question yet/);
    expect(how).toMatch(/weekly limits/);
    for (const text of [how, answer(/screen time/), llmsTxt(), pricingMarkdown(), PARENT_NOTE]) {
      expect(text).toMatch(/Grade 3 and up/);
    }
  });

  it("answers the AI accuracy question beside the Teaching Assistant explanation", () => {
    const how = FAQ.findIndex((item) => /How does the AI Teaching Assistant work\?/.test(item.question));
    const accuracy = FAQ.findIndex((item) => /What if the AI Teaching Assistant gets something wrong\?/.test(item.question));
    expect(accuracy).toBe(how + 1);
    const a = FAQ[accuracy].answer;
    expect(a).toMatch(/answer key/);
    expect(a).toMatch(/common wrong-answer patterns/);
    expect(a).toMatch(/AI can still make a mistake/);
    expect(a).toMatch(/After the page is marked.*worked solution/);
    expect(a).toMatch(/send us the page and question.*investigate/);
  });

  it("says how the assessment works: online, on a laptop or tablet, math, then the report", () => {
    const a = answer(/free assessment work/);
    expect(a).toMatch(/online/);
    expect(a).toMatch(/laptop or tablet/);
    expect(a).toMatch(/math/);
    expect(a).toMatch(/report/);
    expect(a).not.toMatch(/on paper|photo/);
  });

  it("says no card is needed for the assessment, and the card comes after the report", () => {
    const a = answer(/card/);
    expect(a).toMatch(/You do not need a card for the assessment\./);
    expect(a).toMatch(/After the report, you can choose a plan and add a card\./);
    expect(a).toMatch(/If your report offers a workbook waitlist, you can join without a card\./);
    expect(a).toMatch(/after delivery of your first workbook is confirmed/);
    expect(a).not.toMatch(/when you sign up/);
  });

  it("says plans are open in Canada and the United States, on the BC curriculum", () => {
    const a = answer(/curriculum/);
    expect(a).toMatch(/Workbooks follow the British Columbia curriculum today\./);
    expect(a).toMatch(/free assessment is available across Canada/);
    expect(a).toMatch(/families in Canada and the United States can choose a plan\./);
    expect(a).toMatch(/not matched to US state standards/);
    expect(a).toMatch(/If your report offers a workbook waitlist/);
    expect(a).toMatch(/province-specific curriculum alignment/);
    expect(answer(/Where do you deliver/)).toMatch(/deliver workbooks across Canada and the United States/);
  });

  it("separates the online assessment from daily practice on paper", () => {
    const a = answer(/screen time/);
    expect(a).toMatch(/Daily workbook practice is on paper\./);
    expect(a).toMatch(/The free math assessment is online, on a laptop or tablet\./);
  });

  it("never claims the assessment measures reading", () => {
    for (const { answer: a } of FAQ) expect(a).not.toMatch(/assess\w* (math and )?reading|reading (level|assessment|result)/i);
  });
});

describe("the plain-text summaries for AI assistants", () => {
  it("/llms.txt: the online math assessment comes first, with its start page", () => {
    const text = llmsTxt();
    expect(text).toMatch(/free online math assessment/);
    expect(text).toMatch(/\/start\)/);
    expect(text).toMatch(/Assess: your child takes the free math assessment online, on a laptop or tablet\./);
    expect(text).not.toMatch(/assessment on paper|card at signup/);
    expect(text).toMatch(/After the report, families in Canada and the United States can choose a plan\./);
    expect(text).not.toMatch(/not open in the United States/);
    expect(text).toMatch(/If your report offers a workbook waitlist, you can join without a card/);
  });

  it("/pricing.md: no card at signup; plan and card after the report", () => {
    const text = pricingMarkdown();
    expect(text).not.toMatch(/at signup/);
    expect(text).toMatch(/after the report/i);
    expect(text).toMatch(/Families across Canada and the United States can take the free online math assessment\./);
    expect(text).toMatch(/After the report, families in Canada and the United States can choose the plan and add a card\./);
    expect(text).toMatch(/If your report offers a workbook waitlist, you can join without a card/);
  });
});

describe("a space follows every full stop and colon in public copy", () => {
  const glued = /[a-z][.:][A-Za-z]/;
  const words = (text: string) => text.replace(/https?:\/\/\S+/g, " ").replace(/\S+@\S+/g, " ").replace(/\bCal\.com\b/g, " ");

  it("in the FAQ, the parent section and the plain-text summaries", () => {
    const texts = [...FAQ.flatMap((f) => [f.question, f.answer]), PARENT_TITLE, PARENT_LEAD, ...PARENT_NOT_YOURS.flat(), ...PARENT_YOURS, PARENT_NOTE, llmsTxt(), pricingMarkdown()];
    for (const text of texts) expect(words(text)).not.toMatch(glued);
  });

  it("on the terms and privacy pages", () => {
    for (const page of [Terms, Privacy]) {
      const text = renderToStaticMarkup(page()).replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'");
      expect(words(text)).not.toMatch(glued);
    }
  });
});

describe("page metadata", () => {
  it("the site description names the free online math assessment and keeps the price", () => {
    expect(SITE_DESCRIPTION).toMatch(/Free online math assessment\./);
    expect(SITE_DESCRIPTION).toMatch(/CAD 79\.99 or USD 55\.99\/month/);
  });

  it("names assessment access and the curriculum the plan follows", () => {
    expect(SITE_DESCRIPTION).toMatch(/assessment.*across Canada/i);
    expect(SITE_DESCRIPTION).toMatch(/BC curriculum/i);
    const service = homeJsonLd()["@graph"].find((item) => item["@type"] === "Service");
    expect(service).toBeDefined();
    if (!service || !("offers" in service) || !service.offers?.length) throw new Error("Missing program offer");
    expect(service.offers[0].description).toMatch(/BC curriculum/i);
    expect(service.offers.map((offer) => [offer.eligibleRegion.name, offer.priceCurrency, offer.price])).toEqual([["Canada", "CAD", 79.99], ["United States", "USD", 55.99]]);
  });
});

it("puts grade and country eligibility by the first assessment action", () => {
  const guide = renderToStaticMarkup(Assessment()).split("<main")[1].split('href="/start"')[0];
  const hero = renderToStaticMarkup(Hero()).split('class="ctas"')[1].split("</div>")[0];
  for (const entry of [hero, guide]) {
    expect(entry).toMatch(/Grades 3 to 12.*Canada and the United States/);
  }
});

it("connects the tutoring decision to a second independent try and a teacher follow-up", () => {
  expect(renderToStaticMarkup(TutorGuide())).toContain('href="/math-assessment#example"');
  const example = renderToStaticMarkup(Assessment()).split('id="example"')[1].split("</section>")[0];
  expect(example).toMatch(/before.*tutoring.*8 \+ 6.*10 \+ 4.*teacher/i);
});

it("separates assessment availability from plan eligibility", () => {
  const page = renderToStaticMarkup(Assessment()).split('<main')[1];
  const text = page.replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'").replace(/\s+/g, " ");
  for (const copy of [text, llmsTxt(), answer(/free assessment work/), SITE_DESCRIPTION, renderToStaticMarkup(Terms())]) {
    expect(copy).toContain("Canada and the United States");
    expect(copy).not.toMatch(/create a parent account and start/i);
  }
  expect(page.indexOf('href="/sample-report"')).toBeGreaterThan(0);
  expect(page.indexOf('href="/sample-report"')).toBeLessThan(page.indexOf('href="/start"'));
  expect(text).toMatch(/Leah.*22 of 24.*9 \+ 5.*10 \+ 4.*9 \+ 6.*teacher/);
  expect(text).toMatch(/You can also choose a paid plan.*across Canada and the United States.*waitlist/);
});

it.each([undefined, "off", "test-only", "on"])("explains the public assessment flow for %s", async mode => {
  vi.stubEnv("ASSESSMENT_V2_ENABLED", mode);
  vi.stubEnv("SIGNUP_PAUSE_FROM", undefined);
  vi.resetModules();
  try {
    const { default: Guide } = await import("@/app/(site)/math-assessment/page");
    const { llmsTxt } = await import("./ai-summary");
    const { FAQ } = await import("./faq");
    const page = renderToStaticMarkup(Guide()).replace(/&#x27;|&apos;/g, "'");
    for (const copy of [page, llmsTxt(), FAQ.find(f => /free assessment work/.test(f.question))!.answer]) {
      if (mode === "on") {
        expect(copy).toMatch(/without an account.*first name and school grade/);
        expect(copy).toMatch(/grade isn't open yet.*assessment waitlist/);
        expect(copy).toMatch(/After the test, sign in or use the code/);
      } else {
        expect(copy).toContain("Create your parent account and confirm your email");
        expect(copy).not.toMatch(/without an account/i);
      }
    }
  } finally {
    vi.unstubAllEnvs();
    vi.resetModules();
  }
});

it("helps parents compare four needs and inspect a sample before the provider list", () => {
  const html = renderToStaticMarkup(KumonGuide());
  expect(html).toContain('id="private-tutors"');
  const intro = html.split('id="private-tutors"')[0];
  for (const text of ["Someone to explain a step", "Free practice at home", "A few weeks on one topic",
    "with no commute", "CAD 79.99", "CAD 139.98", "fictional Grade 3 student", "Canada and the United States"]) {
    expect(intro).toContain(text);
  }
  for (const url of ["/pricing#two-children", "/sample-report", "/math-assessment"]) expect(intro).toContain(`href="${url}"`);
});

describe("no public or sign-up text promises a new family a free month (2026-12-22)", () => {
  const FREE_MONTH = /free[- ](?:first[- ])?month|(?:first|one) month (?:is |of workbooks is )?free|free first|free window|free for \d+ days|\bday 30\b|free trial/i;
  const EARLIER_OFFER = "Families who saved a card under our earlier free-month offer keep that free month as offered when they saved the card.";
  const plain = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'").replace(/\s+/g, " ");
  const article = (Body: ComponentType) => () => renderToStaticMarkup(createElement(Body));

  it.each<[string, () => string]>([
    ["home hero", () => renderToStaticMarkup(createElement(Hero))],
    ["home plan card", () => renderToStaticMarkup(createElement(HomePricing))],
    ["promise cards", () => renderToStaticMarkup(createElement(PromiseCards))],
    ["footer", () => renderToStaticMarkup(createElement(Footer))],
    ["how it works", () => renderToStaticMarkup(createElement(How))],
    ["pricing page", () => renderToStaticMarkup(Pricing()) + JSON.stringify(pricingMetadata)],
    ["compare page", () => renderToStaticMarkup(createElement(ComparePage))],
    ["curriculum page", () => renderToStaticMarkup(createElement(CurriculumPage))],
    ["FAQ", () => JSON.stringify(FAQ)],
    ["llms.txt", llmsTxt],
    ["pricing.md", pricingMarkdown],
    ["card page terms", () => cardTerms({ monthly: 79.99, window: "none" })],
    ["price label", () => priceWithOffer(79.99)],
    ["new family plan terms", () => paymentWords({ monthly: 79.99, window: "none" }) + paymentWords(null) + cancelWords(null)],
    ["workbook delay notice", () => WORKBOOK_DELAY_NOTICE],
    ["welcome email", () => workbookEmail({ parentName: "Jordan", childName: "Alex", kind: "welcome", workbookNumber: 0, delivery: null }).text],
    ...RESOURCES.map(({ meta, Body }): [string, () => string] => [`guide ${meta.slug}`, article(Body)]),
    ...BLOG_POSTS.map(({ meta, Body }): [string, () => string] => [`post ${meta.slug}`, article(Body)]),
  ])("%s", (_, text) => {
    expect(plain(text())).not.toMatch(FREE_MONTH);
  });

  it("the terms mention it only for families who saved a card under the earlier offer", () => {
    const terms = plain(renderToStaticMarkup(Terms()));
    expect(terms).toContain(EARLIER_OFFER);
    expect(terms.replace(EARLIER_OFFER, "")).not.toMatch(FREE_MONTH);
  });
});
