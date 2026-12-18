import { memoryLedger } from "@/lib/email-delivery-memory";
import { countRead } from "@/lib/report-loading-memory";
import { reportClaimTakeOver, type ReportEmailKey, type ReportLedger } from "@/lib/report-row-ledger";

export function memoryReportLedger({ now, reads = {} }: { now?: () => number; reads?: Record<string, number> } = {}) {
  const book = memoryLedger<ReportEmailKey>({
    keyOf: (key) => `${key.email}:${key.report}`,
    now,
    canTakeOver: (held, key, at) =>
      reportClaimTakeOver(key, { claimedAt: held.claimedAt, emailId: held.emailId, unsubscribeHash: held.fields.unsubscribe_hash ?? null }, at),
  });
  const ledger: ReportLedger<string> = {
    ...book.ledger,
    async parentEmailSent(report) {
      countRead(reads, "reports");
      return book.entry({ report, email: "parent" })?.state === "sent";
    },
  };
  return { ledger, entry: book.entry, keptCopy: book.keptCopy };
}
