import { formatCalendarDate } from "@/lib/family-time";

export const resourcePath = (slug: string) => `/resources/${slug}`;
export const blogPath = (slug: string) => `/blog/${slug}`;

export type ArticleFaq = { q: string; a: string };
export type ArticleSource = { label: string; url: string; accessed: string };

export type ArticleBase = {
  slug: string;
  title: string;
  description: string;
  category: string;
  lead: string;
  updated: string;
  published?: string;
  assessmentAction?: "inline";
  faqs?: ArticleFaq[];
  sources?: ArticleSource[];
};

export type CardItem = { href: string; title: string; lead: string; date?: string; category?: string };

export type ArticleSection = "resources" | "blog";

export const ARTICLE_SECTIONS: Record<ArticleSection, { name: string; path: string; relatedTitle: string; schemaType: "Article" | "BlogPosting"; src: string }> = {
  resources: { name: "Resources", path: "/resources", relatedTitle: "Related guides", schemaType: "Article", src: "resource" },
  blog: { name: "Blog", path: "/blog", relatedTitle: "Related reading", schemaType: "BlogPosting", src: "blog" },
};

export const articlePath = (section: ArticleSection, slug: string) => `${ARTICLE_SECTIONS[section].path}/${slug}`;

export function formatResourceDate(iso: string): string {
  return formatCalendarDate(iso, { year: "numeric", month: "long", day: "numeric" });
}
