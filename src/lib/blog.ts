import type { ComponentType } from "react";
import { blogPath, type ArticleFaq, type ArticleSource, type CardItem } from "@/lib/resource-format";
import { RESOURCES, resourcePath } from "@/lib/resources";

import * as doesMyChildNeedATutor from "@/content/blog/does-my-child-need-a-tutor";
import * as emergingInMathReportCard from "@/content/blog/emerging-in-math-report-card";
import * as isMathnasiumWorthIt from "@/content/blog/is-mathnasium-worth-it";
import * as isSpiritOfMathWorthIt from "@/content/blog/is-spirit-of-math-worth-it";
import * as mathnasiumAlternativesBc from "@/content/blog/mathnasium-alternatives-bc";
import * as mathnasiumCostBc from "@/content/blog/mathnasium-cost-bc";
import * as oxfordLearningCostBc from "@/content/blog/oxford-learning-cost-bc";
import * as sylvanLearningCostBc from "@/content/blog/sylvan-learning-cost-bc";
import * as sylvanVsKumon from "@/content/blog/sylvan-vs-kumon";

export const BLOG_CATEGORIES = ["Math at home", "Comparing options", "School in BC"] as const;
export type BlogCategory = (typeof BLOG_CATEGORIES)[number];

export type BlogMeta = {
  slug: string;
  title: string;
  description: string;
  category: BlogCategory;
  lead: string;
  published: string;
  updated: string;
  faqs: ArticleFaq[];
  sources: ArticleSource[];
  related?: string[];
};

export type BlogPost = { meta: BlogMeta; Body: ComponentType };

type BlogModule = { meta: BlogMeta; default: ComponentType };

const BLOG_MODULES: BlogModule[] = [doesMyChildNeedATutor, emergingInMathReportCard, isMathnasiumWorthIt, isSpiritOfMathWorthIt, mathnasiumAlternativesBc, mathnasiumCostBc, oxfordLearningCostBc, sylvanLearningCostBc, sylvanVsKumon];

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export const BLOG_POSTS: BlogPost[] = BLOG_MODULES.map((m) => ({ meta: m.meta, Body: m.default })).sort(
  (a, b) => b.meta.published.localeCompare(a.meta.published) || a.meta.slug.localeCompare(b.meta.slug),
);

const slugs = new Set<string>();
for (const { meta } of BLOG_POSTS) {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(meta.slug)) throw new Error(`Blog post ${meta.slug}: slug must be lowercase words and hyphens`);
  if (slugs.has(meta.slug)) throw new Error(`Duplicate blog slug: ${meta.slug}`);
  if (RESOURCES.some((r) => r.meta.slug === meta.slug)) throw new Error(`Blog post ${meta.slug}: a resource guide has the same slug`);
  slugs.add(meta.slug);
}
const knownPaths = new Set([...BLOG_POSTS.map((p) => blogPath(p.meta.slug)), ...RESOURCES.map((r) => resourcePath(r.meta.slug))]);
for (const { meta } of BLOG_POSTS) {
  if (!ISO_DATE.test(meta.published) || !ISO_DATE.test(meta.updated)) throw new Error(`Blog post ${meta.slug}: dates must be YYYY-MM-DD`);
  if (meta.updated < meta.published) throw new Error(`Blog post ${meta.slug}: updated is before published`);
  if (meta.description.length > 155) throw new Error(`Blog post ${meta.slug}: description is ${meta.description.length} characters (max 155)`);
  for (const r of meta.related ?? []) if (!knownPaths.has(r) || r === blogPath(meta.slug)) throw new Error(`Blog post ${meta.slug}: unknown related path "${r}"`);
}

export function getBlogPost(slug: string): BlogPost | undefined {
  return BLOG_POSTS.find((p) => p.meta.slug === slug);
}

export const blogCard = (m: BlogMeta): CardItem => ({ href: blogPath(m.slug), title: m.title, lead: m.lead, date: m.published, category: m.category });

export function relatedForPost(meta: BlogMeta): CardItem[] {
  const listed = (meta.related ?? []).map((path) => {
    const post = BLOG_POSTS.find((p) => blogPath(p.meta.slug) === path);
    if (post) return blogCard(post.meta);
    const guide = RESOURCES.find((r) => resourcePath(r.meta.slug) === path);
    return guide ? { href: path, title: guide.meta.title, lead: guide.meta.lead } : undefined;
  });
  const cards = listed.filter((c): c is CardItem => Boolean(c));
  if (cards.length) return cards.slice(0, 4);
  return BLOG_POSTS.filter((p) => p.meta.slug !== meta.slug).slice(0, 3).map((p) => blogCard(p.meta));
}

export { blogPath };
