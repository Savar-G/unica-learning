import grade3 from "../../../docs/workbook-v2-levels/level-3/approvals.json";
import grade4 from "../../../docs/workbook-v2-levels/level-4/approvals.json";
import grade5 from "../../../docs/workbook-v2-levels/level-5/approvals.json";
import grade6 from "../../../docs/workbook-v2-levels/level-6/topic-map.json";
import grade7 from "../../../docs/workbook-v2-levels/level-7/topic-map.json";
import grade8 from "../../../docs/workbook-v2-levels/level-8/approvals.json";

// Grades 6 and 7 used Unica-authored stand-ins for the reference contents charts.
// Cedric approved those titles in UNI-190 and UNI-198.
const labels = new Map<string, string>();
for (const { topics } of [grade3, grade4, grade5, grade8]) {
  for (const [code, { title }] of Object.entries(topics)) labels.set(code, title);
}
for (const { topics } of [grade6, grade7]) {
  for (const { code, title } of topics) labels.set(code, title);
}

// The Round 8 report uses these names for the same topics in the road and findings.
labels.set("5-6", "Adding fractions with different denominators");
labels.set("6-2", "The four fraction operations");
labels.set("6-3", "Multiplying and dividing fraction chains");
labels.set("6-4", "Adding three fractions");

/** Resolve a Phase 1 report label without changing pinned banks or saved workbook plans. */
export function reportTopicLabel(code: string, title: string): string {
  return labels.get(code) ?? title;
}
