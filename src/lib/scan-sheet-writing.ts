import type { Box, PagePrintContract, PrintedRegion } from "@/lib/workbook-print-contract";

export function sheetWriting(
  questions: readonly { regions?: readonly Pick<PrintedRegion, "box">[] | null }[],
  { captures }: PagePrintContract,
): Box[] {
  const writing = questions.flatMap((q) => (q.regions ?? []).flatMap((r) => r.box ? [r.box] : []));
  for (const capture of captures ?? []) for (const field of capture.fields) writing.push(field.box);
  return writing;
}
