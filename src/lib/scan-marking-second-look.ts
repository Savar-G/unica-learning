import type { Observation, ReadingIssue, RegionReading } from "@/lib/scan-observation";

type OverwriteCheck = { kind: "none" | "confirmed" } | { kind: "pending"; text: string | null };

export function checkOverwrite(state: unknown, text: string | null, issue: ReadingIssue | null, first?: RegionReading): OverwriteCheck {
  if (issue !== "overwritten" && first?.issue !== "overwritten") return { kind: "none" };
  const candidate = state === "written" && (issue === null || issue === "overwritten") && text?.trim() ? text : null;
  const prior = first?.issue === "overwritten" || first?.certainty === "certain" ? first.text : null;
  // Only agreeing, independent transcriptions can be graded by the ordinary answer checker.
  return candidate && candidate.trim() === prior?.trim() ? { kind: "confirmed" } : { kind: "pending", text: candidate };
}

/** An overwrite cannot score from a partial second read or one that changes another box. */
export function overwriteNeedsReview(regions: readonly RegionReading[], prior?: readonly RegionReading[]): boolean {
  return regions.some(region => {
    const before = prior?.find(r => r.regionId === region.regionId)?.text;
    return region.certainty !== "certain" || (before != null && before.trim() !== region.text?.trim());
  });
}

/**
 * The second look's marks replace the first read's only where the first was unsure and the second is a mark (scored).
 * For an overwrite the scored observation must carry the confirmation from readMarkingOutput.
 * If the second reader detects an unconfirmed overwrite, keep the first reading and route it to the team.
 */
export function mergeSecondLook(first: readonly Observation[], second: readonly Observation[], asked: readonly string[]): { observations: Observation[]; decided: string[] } {
  const decided: string[] = [];
  const observations = first.map<Observation>(o => {
    if (!asked.includes(o.identity.itemId) || o.state !== "pending") return o;
    const s = second.find(x => x.identity.itemId === o.identity.itemId);
    if (!s) return o;
    if (s.state !== "scored" || s.result === null) return s.issue === "overwritten" ? { ...o, issue: "overwritten", certainty: "uncertain" } : o;
    if (o.regions.some(r => r.issue === "overwritten") && !s.regions.some(r => r.issue === "overwritten")) return o;
    decided.push(o.identity.itemId);
    return s;
  });
  return { observations, decided };
}
