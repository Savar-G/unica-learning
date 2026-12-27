import type { MetadataRoute } from "next";
import { INDEXABLE, SITE_URL } from "@/lib/metadata";
import { resourcePath, RESOURCES } from "@/lib/resources";
import { blogPath, BLOG_POSTS } from "@/lib/blog";

const newest = (dates: string[]) => dates.reduce((a, b) => (b > a ? b : a), "");
const FOOTER_UPDATED = "2026-12-22";
const PATHS: { path: string; updated?: string }[] = [
  { path: "/", updated: "2026-12-22" },
  { path: "/pricing", updated: "2026-12-22" },
  { path: "/math-gap-checker", updated: "2026-12-19" },
  { path: "/math-assessment/ontario-grade-5", updated: "2026-12-20" },
  { path: "/math-assessment/us", updated: "2026-12-20" },
  { path: "/math-assessment", updated: "2026-12-20" },
  { path: "/our-story", updated: "2026-12-22" },
  { path: "/compare", updated: "2026-12-22" },
  { path: "/rewards", updated: "2026-12-22" },
  { path: "/whats-included", updated: "2026-12-22" },
  { path: "/curriculum", updated: "2026-12-22" },
  { path: "/sample-report", updated: "2026-12-20" },
  { path: "/contact", updated: "2026-10-18" },
  { path: "/privacy", updated: "2026-12-18" },
  { path: "/terms", updated: "2026-12-22" },
  { path: "/resources", updated: newest([FOOTER_UPDATED, ...RESOURCES.map((r) => r.meta.updated)]) },
  ...RESOURCES.map((r) => ({ path: resourcePath(r.meta.slug), updated: newest([FOOTER_UPDATED, r.meta.updated]) })),
  { path: "/blog", updated: newest([FOOTER_UPDATED, ...BLOG_POSTS.map((p) => p.meta.updated)]) },
  ...BLOG_POSTS.map((p) => ({ path: blogPath(p.meta.slug), updated: newest([FOOTER_UPDATED, p.meta.updated]) })),
];

export default function sitemap(): MetadataRoute.Sitemap {
  if (!INDEXABLE) return [];
  return PATHS.map(({ path, updated }) => ({ url: `${SITE_URL}${path === "/" ? "" : path}`, ...(updated ? { lastModified: updated } : {}) }));
}
