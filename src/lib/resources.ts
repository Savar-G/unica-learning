import type { ComponentType } from "react";
import { resourcePath, type ArticleFaq, type ArticleSource, type CardItem } from "@/lib/resource-format";

import * as placement from "@/content/resources/math-workbook-placement";
import * as highSchool from "@/content/resources/high-school-math-assessment";
import * as grade1 from "@/content/resources/bc-grade-1-math-and-reading";
import * as grade2 from "@/content/resources/bc-grade-2-math-and-reading";
import * as grade3 from "@/content/resources/bc-grade-3-math-and-reading";
import * as grade4 from "@/content/resources/bc-grade-4-math-and-reading";
import * as grade5 from "@/content/resources/bc-grade-5-math-and-reading";
import * as grade6 from "@/content/resources/bc-grade-6-math-and-reading";
import * as grade7 from "@/content/resources/bc-grade-7-math-and-reading";
import * as reportCard from "@/content/resources/bc-proficiency-scale";
import * as fsa from "@/content/resources/bc-fsa-grade-4-and-7";
import * as tutoringCost from "@/content/resources/tutor-cost-bc";
import * as kumonCost from "@/content/resources/kumon-cost-bc";
import * as kumonWorth from "@/content/resources/is-kumon-worth-it";
import * as kumonAlternatives from "@/content/resources/kumon-alternatives";
import * as kumonVsMathnasium from "@/content/resources/kumon-vs-mathnasium";

export const RESOURCE_CATEGORIES = ["BC curriculum", "BC school guides", "Comparing options"] as const;
export type ResourceCategory = (typeof RESOURCE_CATEGORIES)[number];

export type ResourceFaq = ArticleFaq;
export type ResourceSource = ArticleSource;

export type ResourceMeta = {
  slug: string;
  title: string;
  description: string;
  category: ResourceCategory;
  lead: string;
  updated: string;
  faqs?: ResourceFaq[];
  sources?: ResourceSource[];
  related?: string[];
};

export type Resource = { meta: ResourceMeta; Body: ComponentType };

type ResourceModule = { meta: ResourceMeta; default: ComponentType };

const RESOURCE_MODULES: ResourceModule[] = [
  grade1, grade2, grade3, grade4, grade5, grade6, grade7, highSchool,
  reportCard, fsa,
  placement, tutoringCost, kumonCost, kumonWorth, kumonAlternatives, kumonVsMathnasium,
];

export const RESOURCES: Resource[] = RESOURCE_MODULES.map((m) => ({ meta: m.meta, Body: m.default }));

const seen = new Set<string>();
for (const { meta } of RESOURCES) {
  if (seen.has(meta.slug)) throw new Error(`Duplicate resource slug: ${meta.slug}`);
  seen.add(meta.slug);
}
for (const { meta } of RESOURCES) {
  for (const r of meta.related ?? []) if (!seen.has(r)) throw new Error(`Resource ${meta.slug}: unknown related slug "${r}"`);
  if (meta.description.length > 155) throw new Error(`Resource ${meta.slug}: description is ${meta.description.length} characters (max 155)`);
}

export { formatResourceDate, resourcePath } from "@/lib/resource-format";

export const resourceCard = (m: ResourceMeta): CardItem => ({ href: resourcePath(m.slug), title: m.title, lead: m.lead });

export function getResource(slug: string): Resource | undefined {
  return RESOURCES.find((r) => r.meta.slug === slug);
}

export function relatedResources(meta: ResourceMeta): ResourceMeta[] {
  const listed = (meta.related ?? []).map((s) => getResource(s)?.meta).filter((m): m is ResourceMeta => Boolean(m));
  if (listed.length) return listed;
  return RESOURCES.map((r) => r.meta).filter((m) => m.category === meta.category && m.slug !== meta.slug).slice(0, 3);
}

export function resourcesByCategory(): { category: ResourceCategory; items: ResourceMeta[] }[] {
  return RESOURCE_CATEGORIES.map((category) => ({ category, items: RESOURCES.map((r) => r.meta).filter((m) => m.category === category) }));
}
