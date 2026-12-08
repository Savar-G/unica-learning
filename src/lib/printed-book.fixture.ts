import type { QuestionPackage } from "./question-package";
import type { WorkbookInput } from "./workbook-content";
import type { WorkbookDraft } from "./stored-workbook";
import fixture from "./printed-book.fixtures.json";

// Frozen synthetic coverage captured from the v1 fixture builders at 69054bd6.
const saved = fixture as unknown as {
  small: WorkbookInput;
  books: Record<keyof typeof fixture.books, WorkbookDraft>;
  compare: { package: QuestionPackage; check: { status: "checked" } }[];
  solveAi: QuestionPackage;
  solveCode: QuestionPackage;
};

export function frozenPrintedBook(options: { workbookId: string; childId: string; parentId: string; number?: number; qrTokens: readonly string[] }): WorkbookInput {
  const { workbookId, childId, parentId, number = 1, qrTokens } = options;
  const book = structuredClone(saved.small);
  if (qrTokens.length !== book.pages.length) throw new Error(`The fixture needs ${book.pages.length} QR tokens.`);
  return {
    ...book,
    id: workbookId,
    childId,
    number,
    pages: book.pages.map((page, i) => ({
      ...page,
      qrToken: qrTokens[i],
      image: page.image && { ...page.image, path: `${parentId}/${workbookId}/page-${page.number}.png` },
      questions: page.questions.map(question => {
        const pkg = question.package;
        return { ...question, package: { ...pkg, id: `${workbookId}${pkg.id.slice(book.id.length)}`, ref: { ...pkg.ref, workbookId } } };
      }),
    })),
  };
}

export function frozenDraftPageBook(key: keyof typeof fixture.books): WorkbookDraft {
  return structuredClone(saved.books[key]);
}

export function frozenComparison(a: number, b: number): QuestionPackage {
  const match = saved.compare.find(({ package: pkg, check }) => check.status === "checked" && pkg.text === `Compare ${a} and ${b}.`);
  if (!match) throw new Error("Unknown comparison fixture.");
  return structuredClone(match.package);
}

export function frozenSolveQuestion(source: "ai" | "code"): QuestionPackage {
  return structuredClone(source === "ai" ? saved.solveAi : saved.solveCode);
}
