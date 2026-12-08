// Optional v1 producer for local comparison with frozen practice inputs.
import { fakeAiClient } from "@/lib/ai-client-fake";
import { fakeWorkbookItems } from "@/lib/workbook-ai-fake";
import { curriculumFor } from "@/lib/workbook-curriculum";
import { memoryDraftStore } from "@/lib/workbook-draft-memory";
import { generateWorkbook } from "@/lib/workbook-generator";
import { planWorkbook } from "@/lib/workbook-plan";
import { reviewDays } from "@/lib/workbook-review-days";
import { sampleChild, samplePlanInput } from "@/lib/workbook-sample-profiles";
import { keySolver } from "@/lib/workbook-solve-check";
import { packageHash } from "@/lib/maya-trace";
import { generatedBookCoverage, practiceSetFromBooks, type GeneratedLevel, type GeneratedPracticeBook, type GeneratedPracticeSet } from "@/lib/maya-practice/generated";

/** Fixed local inputs make --report reproduce the same package identities without a live call. */
export async function generatedPracticeSet(): Promise<GeneratedPracticeSet> {
  const curriculum = curriculumFor("bc")!;
  const books: GeneratedPracticeBook[] = [];
  for (const level of ["U4", "U16"] as const) {
    const child = sampleChild(curriculum, level)!;
    const planned = planWorkbook(samplePlanInput(curriculum, child, "first"));
    if (!planned.ok) throw new Error(planned.reason);
    const plan = reviewDays(planned.plan, "1");
    const workbookId = `00000000-0000-4000-8000-${level === "U4" ? "000000000004" : "000000000016"}`;
    const childId = "00000000-0000-4000-8000-000000000531";
    let token = 0;
    const result = await generateWorkbook({ workbookId, childId, number: 1, profileBuild: null, plan, curriculum, book: { child: child.name }, itemPolicy: "approved-v1" }, {
      ai: fakeAiClient({ model: "practice-synthetic-writer", answer: fakeWorkbookItems }),
      fit: { fits: async () => ({ ok: true }) }, solver: keySolver(),
      store: memoryDraftStore({ [childId]: "00000000-0000-4000-8000-000000000532" }),
      qrToken: () => `practice-token-${String(++token).padStart(12, "0")}`,
    });
    if (result.status !== "stored") throw new Error(`practice: generator ${result.status}`);
    const draft = result.draft;
    const coverage = generatedBookCoverage(draft);
    books.push({ level, plan, planHash: packageHash(plan), draft, draftHash: packageHash(draft), coverage });
  }
  return practiceSetFromBooks(books);
}
