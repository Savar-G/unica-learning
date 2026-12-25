import { parentNoticeEmail } from "@/lib/parent-notice-email";
import { scanChildPath } from "@/lib/scan-tab";

export interface MarksReadyCounts { marked: number; total: number }

const pages = (n: number) => (n === 1 ? "page" : "pages");

export function marksReadyEmail(o: MarksReadyCounts & { childId: string; child: string; parentName?: string | null }, origin: string) {
  const { child, marked, total } = o, all = marked >= total;
  const left = total - marked;
  return parentNoticeEmail({
    subject: all ? `${child}'s ${pages(total)} ${total === 1 ? "is" : "are"} marked` : `${marked} of ${child}'s ${total} pages ${marked === 1 ? "is" : "are"} marked`,
    preview: "See every answer in your account.",
    parentName: o.parentName,
    paragraphs: [
      all
        ? `The ${total === 1 ? "page" : `${total} pages`} you sent for ${child} ${total === 1 ? "is" : "are"} marked. You can see every answer in your account.`
        : `${marked} of the ${total} pages you sent for ${child} ${marked === 1 ? "is" : "are"} marked. Scan pages in your account shows the marks, and what is happening with the other ${left === 1 ? "page" : `${left} pages`}.`,
      "You may be asked to sign in first.",
    ],
    action: { label: "See the marks", url: new URL(scanChildPath(o.childId), origin).href },
    why: `You're receiving this because you sent workbook pages for ${child} to be marked.`,
  });
}
