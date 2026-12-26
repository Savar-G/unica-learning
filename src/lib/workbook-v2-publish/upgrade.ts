import type { QuestionPackage } from "@/lib/question-package";
import { upgradedFractionPackage } from "./fraction-copy";
import { upgradedTimesPackage } from "./times-copy";

const UPGRADES: readonly ((pkg: QuestionPackage) => QuestionPackage | null)[] = [
  upgradedFractionPackage,
  upgradedTimesPackage,
];

export function upgradedPackage(pkg: QuestionPackage): QuestionPackage | null {
  for (const upgrade of UPGRADES) {
    const upgraded = upgrade(pkg);
    if (upgraded) return upgraded;
  }
  return null;
}
