import Link from "next/link";
import { SHEET_HELP_COPY, sheetHelpPath } from "@/lib/sheet-help-copy";

export function SheetHelpNotice({ notice }: { notice: { id: string; skill: string; child: { first_name: string } } }) {
  return (
    <section className="acct-card">
      <h2>{SHEET_HELP_COPY.title(notice.skill)}</h2>
      <p>{SHEET_HELP_COPY.body(notice.child.first_name, notice.skill)}</p>
      <Link className="btn" href={sheetHelpPath(notice.id)}>{SHEET_HELP_COPY.action}</Link>
    </section>
  );
}
