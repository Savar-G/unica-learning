import Link from "next/link";
import { ArticleCard, AssessmentCta, ResourcesShell } from "@/components/article";
import { Eyebrow } from "@/ds";
import { pageMetadata } from "@/lib/metadata";
import { resourceCard, resourcePath, resourcesByCategory, RESOURCES } from "@/lib/resources";
import { hubJsonLd } from "@/lib/structured-data";

export const metadata = pageMetadata({
  path: "/resources",
  title: "Guides for BC parents",
  description: "Guides to the BC curriculum, high school math foundations, report cards, the FSA and tutoring options for families.",
});

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export default function ResourcesHub() {
  const jsonLd = hubJsonLd("resources", "Guides for BC parents", RESOURCES.map((r) => ({ title: r.meta.title, path: resourcePath(r.meta.slug) })));
  return (
    <ResourcesShell jsonLd={jsonLd} navSrc="resources-nav">
      <main id="main" className="res res-hub">
        <header className="res-head">
          <Eyebrow>Resources</Eyebrow>
          <h1>Guides for BC parents</h1>
          <p className="res-lead">What your child learns in each grade, what school reports mean, and how the options for extra help compare.</p>
          <p><Link href="/resources/tutor-cost-bc#calculator">Calculate the cost of a tutoring quote</Link>, or <Link href="/math-assessment">learn about the free math assessment</Link>. Try the <Link href="/math-gap-checker">math gap checker</Link> together at home.</p>
          <p><Link href="/resources/kumon-cost-bc#data-method">Download the BC centre-price data and chart</Link>, with sources and the limits of the sample.</p>
        </header>

        {resourcesByCategory().filter((g) => g.items.length).map((g) => (
          <section key={g.category} className="res-group" aria-labelledby={`grp-${slugify(g.category)}`}>
            <h2 id={`grp-${slugify(g.category)}`}>{g.category}</h2>
            {g.category === "BC curriculum" ? (
              <ul className="res-grades">
                {g.items.map((m) => (
                  <li key={m.slug}>
                    <Link href={resourcePath(m.slug)} aria-label={m.title}>
                      <span className="res-grade-n">Grade {m.slug.match(/grade-(\d+)/)?.[1]}</span>
                      <span className="res-grade-s">Math and reading</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <ul className="res-cards">
                {g.items.map((m, i) => <ArticleCard key={m.slug} item={resourceCard(m)} index={i} />)}
              </ul>
            )}
          </section>
        ))}

        <AssessmentCta slug="hub">Want to know where your child is? The free online math assessment shows their math level and gaps.</AssessmentCta>
      </main>
    </ResourcesShell>
  );
}
