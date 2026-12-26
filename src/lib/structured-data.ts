import { SITE_DESCRIPTION, SITE_URL } from "@/lib/metadata";
import { BRAND, PLAN_CURRENCIES, PLAN_PRICES, PLANS, SOCIAL_LINKS, type PlanCurrency } from "@/lib/site";
import { BUSINESS_NAME, SUPPORT_EMAIL } from "@/lib/contact";
import { ARTICLE_SECTIONS, type ArticleSection } from "@/lib/resource-format";

export const ORG_ID = `${SITE_URL}/#organization`;

const COUNTRY = { CAD: { "@type": "Country", name: "Canada" }, USD: { "@type": "Country", name: "United States" } } as const;
const AREA = PLAN_CURRENCIES.map((currency) => COUNTRY[currency]);

const offer = (p: (typeof PLANS)[keyof typeof PLANS], currency: PlanCurrency) => ({
  "@type": "Offer",
  name: p.name,
  description: `${p.note}. Available across ${currency === "USD" ? "the United States" : "Canada"}. Follows the BC curriculum.`,
  price: PLAN_PRICES[currency].first,
  priceCurrency: currency,
  eligibleRegion: COUNTRY[currency],
  priceSpecification: { "@type": "UnitPriceSpecification", price: PLAN_PRICES[currency].first, priceCurrency: currency, unitText: "MONTH", billingDuration: "P1M" },
  url: `${SITE_URL}/pricing`,
});

const ORGANIZATION = {
  "@type": "Organization",
  "@id": ORG_ID,
  name: BUSINESS_NAME,
  url: SITE_URL,
  logo: `${SITE_URL}/apple-icon.png`,
  email: SUPPORT_EMAIL,
  sameAs: SOCIAL_LINKS.map((l) => l.href),
  areaServed: AREA,
  address: { "@type": "PostalAddress", addressLocality: "Vancouver", addressRegion: "BC", addressCountry: "CA" },
};

export function homeJsonLd() {
  return {
    "@context": "https://schema.org",
    "@graph": [
      ORGANIZATION,
      { "@type": "WebSite", "@id": `${SITE_URL}/#website`, url: SITE_URL, name: BRAND, inLanguage: "en-CA", publisher: { "@id": ORG_ID } },
      {
        "@type": "Service",
        name: `${BRAND} personalized learning program`,
        serviceType: "Personalized math learning program",
        description: SITE_DESCRIPTION,
        provider: { "@id": ORG_ID },
        areaServed: AREA,
        audience: { "@type": "PeopleAudience", suggestedMinAge: 8, suggestedMaxAge: 18 },
        offers: PLAN_CURRENCIES.map((currency) => offer(PLANS.one, currency)),
      },
    ],
  };
}

type Crumb = { name: string; path: string };

function breadcrumbs(items: Crumb[]) {
  return {
    "@type": "BreadcrumbList",
    itemListElement: items.map((c, i) => ({ "@type": "ListItem", position: i + 1, name: c.name, item: `${SITE_URL}${c.path === "/" ? "" : c.path}` })),
  };
}

export function hubJsonLd(section: ArticleSection, name: string, articles: { title: string; path: string; published?: string }[]) {
  const sec = ARTICLE_SECTIONS[section];
  return {
    "@context": "https://schema.org",
    "@graph": [
      ORGANIZATION,
      breadcrumbs([{ name: "Home", path: "/" }, { name: sec.name, path: sec.path }]),
      {
        "@type": "CollectionPage",
        name,
        url: `${SITE_URL}${sec.path}`,
        inLanguage: "en-CA",
        publisher: { "@id": ORG_ID },
        hasPart: articles.map((a) => ({
          "@type": sec.schemaType,
          headline: a.title,
          url: `${SITE_URL}${a.path}`,
          ...(a.published ? { datePublished: a.published } : {}),
        })),
      },
    ],
  };
}

export function articleJsonLd(a: { section: ArticleSection; path: string; title: string; description: string; published?: string; updated: string }) {
  const sec = ARTICLE_SECTIONS[a.section];
  const url = `${SITE_URL}${a.path}`;
  return {
    "@context": "https://schema.org",
    "@graph": [
      ORGANIZATION,
      breadcrumbs([{ name: "Home", path: "/" }, { name: sec.name, path: sec.path }, { name: a.title, path: a.path }]),
      {
        "@type": sec.schemaType,
        headline: a.title,
        description: a.description,
        ...(a.published ? { datePublished: a.published } : {}),
        dateModified: a.updated,
        url,
        mainEntityOfPage: url,
        inLanguage: "en-CA",
        author: { "@id": ORG_ID },
        publisher: { "@id": ORG_ID },
      },
    ],
  };
}

export function pageJsonLd(p: { path: string; title: string; description: string }, type: "WebPage" | "AboutPage" | "ContactPage" = "WebPage") {
  const url = `${SITE_URL}${p.path}`;
  return {
    "@context": "https://schema.org",
    "@graph": [
      ORGANIZATION,
      breadcrumbs([{ name: "Home", path: "/" }, { name: p.title, path: p.path }]),
      { "@type": type, name: p.title, description: p.description, url, inLanguage: "en-CA", isPartOf: { "@id": `${SITE_URL}/#website` }, publisher: { "@id": ORG_ID } },
    ],
  };
}

export const jsonLdHtml = (data: unknown) => JSON.stringify(data).replace(/</g, "\\u003c");
