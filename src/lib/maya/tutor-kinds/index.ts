import type { OperationPackage } from "@/lib/question-package";
import type { TutorKind } from "../tutor-kind";
import { columnKind } from "./column";
import { claimKind } from "./claim";
import { multiplyKind } from "./multiply";
import { placeValueKind } from "./place-value";
import { evaluateKind } from "./evaluate";
import { multiplesKind } from "./multiples";

export const TUTOR_KINDS: readonly TutorKind[] = [columnKind, claimKind, multiplyKind, placeValueKind, evaluateKind, multiplesKind];

const testKinds: TutorKind[] = [];

export function tutorKindOf(pkg: OperationPackage): TutorKind | null {
  return testKinds.find((k) => k.fits(pkg)) ?? TUTOR_KINDS.find((k) => k.fits(pkg)) ?? null;
}

export function testKind(kind: TutorKind): () => void {
  testKinds.unshift(kind);
  return () => { const i = testKinds.indexOf(kind); if (i !== -1) testKinds.splice(i, 1); };
}
