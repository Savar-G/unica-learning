import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { publicAssessmentGrades } from "@/lib/public-assessment-grades";

describe("public assessment grade wording", () => {
  it.each([
    [undefined, undefined, "Grades 3 to 6", 8, 12],
    ["3-8", undefined, "Grades 3 to 8", 8, 14],
    ["3-10", undefined, "Grades 3 to 8", 8, 14],
    ["3-10", "3-9", "Grades 3 to 9", 8, 15],
    ["6-8", "7-7", "Grade 7", 12, 13],
  ])("describes admitted grades for levels %s and grades %s", (levels, grades, label, minAge, maxAge) => {
    expect(publicAssessmentGrades({
      ASSESSMENT_V2_LIVE_LEVELS: levels,
      ASSESSMENT_V2_LIVE_GRADES: grades,
    })).toEqual({ label, minAge, maxAge });
  });

  it("rejects a build using a grade cap with no open school grades", () => {
    expect(() => publicAssessmentGrades({
      ASSESSMENT_V2_LIVE_LEVELS: "3-6",
      ASSESSMENT_V2_LIVE_GRADES: "8-9",
    })).toThrow("at least one open school grade");
  });

  it("uses the grade cap in generated public surfaces when the test places to Level 10", async () => {
    vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "3-10");
    vi.stubEnv("ASSESSMENT_V2_LIVE_GRADES", "3-9");
    vi.resetModules();
    try {
      const { SITE_DESCRIPTION } = await import("@/lib/metadata");
      const { FAQ } = await import("@/lib/faq");
      const { llmsTxt, pricingMarkdown } = await import("@/lib/ai-summary");
      const { homeJsonLd } = await import("@/lib/structured-data");
      expect(SITE_DESCRIPTION).toContain("Grades 3 to 9");
      expect(FAQ.find((item) => item.question === "Who is it for?")?.answer).toBe(
        "Children in Grades 3 to 9. For now, the program is for math. Reading is planned for later.",
      );
      expect(llmsTxt()).toContain("Parents in Canada with a child in Grades 3 to 9");
      expect(pricingMarkdown()).toContain("Math (Grades 3 to 9)");
      expect(homeJsonLd()["@graph"]).toContainEqual(expect.objectContaining({
        audience: { "@type": "PeopleAudience", suggestedMinAge: 8, suggestedMaxAge: 15 },
      }));
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it("guards the public site sources against literal admission ranges", () => {
    const publicSources = ["src/app/(site)", "src/content/resources"].flatMap((dir) =>
      readdirSync(dir, { recursive: true, encoding: "utf8" })
        .filter((file) => /(?<!\.test)\.tsx?$/.test(file)).map((file) => join(dir, file)));
    publicSources.push(
      "src/app/opengraph-image.tsx",
      "src/components/curriculum-page.tsx",
      "src/components/sections.tsx",
      "src/lib/ai-summary.ts",
      "src/lib/faq.ts",
      "src/lib/metadata.ts",
      "src/lib/site.ts",
      "src/lib/structured-data.ts",
    );
    const literal = /\bGrades?\s+3\s*(?:to|through|[–—-]|&(?:ndash|mdash);)\s*\d+\b/i;
    expect(publicSources.filter((file) => literal.test(readFileSync(file, "utf8")))).toEqual([]);
  });
});
