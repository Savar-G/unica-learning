import { parentNoticeEmail } from "@/lib/parent-notice-email";
import { SHEET_HELP_COPY, sheetHelpPath } from "@/lib/sheet-help-copy";

export function sheetHelpEmail(notice: { id: string; skill: string; child: string; parentName?: string | null }, origin: string) {
  return parentNoticeEmail({
    subject: SHEET_HELP_COPY.subject(notice.child, notice.skill),
    preview: "A short lesson with Maya can help it click.",
    parentName: notice.parentName,
    paragraphs: [SHEET_HELP_COPY.body(notice.child, notice.skill)],
    action: { label: SHEET_HELP_COPY.action, url: new URL(sheetHelpPath(notice.id), origin).href },
    why: SHEET_HELP_COPY.emailReason(notice.child),
  });
}
