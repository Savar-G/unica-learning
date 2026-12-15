import { expect, it } from "vitest";
import grade3 from "../../../docs/workbook-v2-levels/level-3/topic-map.json";
import grade4 from "../../../docs/workbook-v2-levels/level-4/topic-map.json";
import grade5 from "../../../docs/workbook-v2-levels/level-5/topic-map.json";
import grade6 from "../../../docs/workbook-v2-levels/level-6/topic-map.json";
import grade7 from "../../../docs/workbook-v2-levels/level-7/topic-map.json";
import grade8 from "../../../docs/workbook-v2-levels/level-8/topic-map.json";
import { reportTopicLabel } from "./topic-labels";

// Grades 6 and 7 have approved Unica stand-ins in the map's title field.
const sourceTitles = new Set([grade3, grade4, grade5, grade8].flatMap(({ topics }) => topics.map(({ title }) => title)));
const sourceSeries = new Set([...sourceTitles].filter((title) => / \d+$/.test(title))
  .map((title) => title.replace(/ \d+$/, "").toLowerCase()));

it("has an approved, source-free label for every Phase 1 topic", () => {
  for (const { topics } of [grade3, grade4, grade5, grade6, grade7, grade8]) {
    expect(topics).toHaveLength(20);
    for (const { code } of topics) {
      const label = reportTopicLabel(code, "");
      expect(label, code).not.toBe("");
      expect(sourceTitles.has(label), code).toBe(false);
      expect(label, code).not.toMatch(/\bup to [A-Z]\b/);
      const series = /^(.*) \d+$/.exec(label);
      if (series) expect(sourceSeries.has(series[1].toLowerCase()), code).toBe(false);
    }
  }
});
