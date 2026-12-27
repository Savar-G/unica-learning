import { MIXED_REVIEW_TEMPLATES, isMixedReview, practiceTemplate } from "./contract";

export type MixedBandKind = "inline" | "bracket";

export const mixedReviewKinds = (id: keyof typeof MIXED_REVIEW_TEMPLATES): MixedBandKind[] =>
  MIXED_REVIEW_TEMPLATES[id].bands.flatMap(([kind, count]) => Array<MixedBandKind>(count).fill(kind));

export const mixedEndsInBrackets = (id: string): boolean => {
  const practice = practiceTemplate(id);
  return !isMixedReview(practice) || MIXED_REVIEW_TEMPLATES[practice].bands.at(-1)?.[0] === "bracket";
};
