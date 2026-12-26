import type { QuestionPackage } from "@/lib/question-package";
import { upgradedFractionPackage } from "./fraction-copy";
import { upgradedMultiplesPackage } from "./multiples-copy";

const UPGRADES: readonly ((pkg: QuestionPackage) => QuestionPackage | null)[] = [
  upgradedFractionPackage,
  upgradedMultiplesPackage,
];

export function upgradedPackage(pkg: QuestionPackage): QuestionPackage | null {
  for (const upgrade of UPGRADES) {
    const upgraded = upgrade(pkg);
    if (upgraded) return upgraded;
  }
  return null;
}
