import { planStoredBook } from "./replay";
import { parseSavedBook } from "./saved-approved-input";

/**
 * PROTOTYPE, off unless a caller gives the job `issuedInputs`. No production caller does.
 *
 * The question forms that the issued books of one child already teach with a printed worked Solution. The caller gives the
 * saved inputs of that child's published books only: a placement, a draft and a reserved book are never among them. An
 * input that cannot be read or planned again teaches nothing, so its forms get a Solution again.
 */
export function taughtFormsOf(childId: string, issuedInputs: readonly Uint8Array[]): string[] {
  const taught = new Set<string>();
  for (const bytes of issuedInputs) {
    const saved = parseSavedBook(bytes);
    if (!saved || typeof saved === "string" || (saved.book as { childId?: unknown }).childId !== childId) continue;
    const plan = planStoredBook(saved);
    if (!plan.ok) continue;
    for (const page of plan.pages) for (const form of page.workedSolutionForms ?? []) taught.add(form);
  }
  return [...taught].sort();
}
