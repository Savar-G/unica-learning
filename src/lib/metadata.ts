import type { Metadata } from "next";
import { BRAND, PLAN_PRICES } from "@/lib/site";

const PRODUCTION_URL = "https://unicalearning.com";

export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? (process.env.NODE_ENV === "development" ? "http://localhost:3000" : PRODUCTION_URL);

export const INDEXABLE = process.env.NEXT_PUBLIC_ALLOW_INDEX === "true" && process.env.VERCEL_ENV !== "preview";

export const SITE_TITLE = `${BRAND}: Personalized math learning program`;
export const SITE_DESCRIPTION = `Free online math assessment. Available across Canada and the United States. Personalized math program for the BC curriculum, for Grades 3 to 12. CAD ${PLAN_PRICES.CAD.first} or USD ${PLAN_PRICES.USD.first}/month.`;

type PageMeta = {
  path: string;
  title: string;
  description: string;
  index?: boolean;
};

const OG_IMAGE = { url: "/opengraph-image", width: 1200, height: 630, alt: SITE_TITLE };

// External (Next.js): omit canonical and openGraph.url from root metadata so 404 pages do not inherit them.
export const rootMetadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: SITE_TITLE, template: `%s | ${BRAND}` },
  description: SITE_DESCRIPTION,
  openGraph: { title: SITE_TITLE, description: SITE_DESCRIPTION, siteName: BRAND, type: "website", locale: "en_CA" },
  twitter: { card: "summary_large_image", title: SITE_TITLE, description: SITE_DESCRIPTION },
  robots: INDEXABLE ? undefined : { index: false, follow: false },
};

function build(path: string, title: Metadata["title"], full: string, description: string, index: boolean): Metadata {
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: { title: full, description, url: path, siteName: BRAND, type: "website", locale: "en_CA", images: [OG_IMAGE] },
    twitter: { card: "summary_large_image", title: full, description, images: [OG_IMAGE] },
    // External (Next.js): shallow-merges route metadata, so a child robots property (even undefined) replaces root.
    robots: index && INDEXABLE ? undefined : { index: false, follow: false },
  };
}

export const homeMetadata: Metadata = build("/", { absolute: SITE_TITLE }, SITE_TITLE, SITE_DESCRIPTION, true);

export function pageMetadata({ path, title, description, index = true }: PageMeta): Metadata {
  return build(path, title, `${title} | ${BRAND}`, description, index);
}
