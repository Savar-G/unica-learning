import { openingLine, type Session } from "@/lib/maya";

export function voiceOpening(session: Session): string | null {
  const pkg = session.package;
  if (!pkg || session.startedAt !== null || session.conversational !== true) return null;
  return openingLine(pkg, session.confirmWorkbook && pkg.ref.source === "workbook" ? { page: pkg.ref.page, number: pkg.ref.question } : undefined);
}
