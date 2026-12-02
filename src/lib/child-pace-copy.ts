// PROPOSED family wording for the pages-a-day choice (UNI-225). Not approved: Cedric approves every word here before
// `PACE_CHOICE_ENABLED=on` is set, and the switch stays off until he does (customer-facing wording always goes to him).
import type { PaceChoice, PaceOutcome } from "@/lib/workbook-v2/assemble/pace-choice";

const pages = (n: number) => `${n} pages a day`;

export const PACE_CHOICE_COPY = {
  title: (name: string) => `Pages a day in ${name}'s next workbook`,
  intro: "A day stays under 25 minutes unless you ask for more.",
  legend: (name: string) => `How many pages should ${name} do each day?`,
  labels: { more: "More pages", fewer: "Fewer pages", keep: "Keep as is" } satisfies Record<PaceChoice, string>,
  detail: (choice: PaceChoice, outcome: PaceOutcome, n: number, current: number): string => {
    if (outcome === "at-most") return `Already the most for this level. This stays at ${pages(n)}.`;
    if (outcome === "at-least") return `Already the fewest for this level. This stays at ${pages(n)}.`;
    if (outcome === "shortened") return `${pages(n)}. One sheet fewer a day keeps each day under 25 minutes.`;
    if (choice === "more") return `${pages(n)}, one more sheet a day than now (${current}).`;
    if (choice === "fewer") return `${pages(n)}, one less sheet a day than now (${current}).`;
    return `${pages(n)}, the same as now.`;
  },
  longDay: "A day may take longer than 25 minutes.",
  effect: (book: number, name: string) => `This starts with Workbook ${book}, the next workbook we haven't planned yet. ${name}'s current workbook doesn't change.`,
  save: "Save choice",
  saving: "Saving",
  saved: (book: number, n: number) => `Saved. Workbook ${book} has ${pages(n)}.`,
  failed: "We couldn't save that. Try again in a moment.",
} as const;
