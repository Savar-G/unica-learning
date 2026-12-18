import { parentNoticeEmail } from "@/lib/parent-notice-email";
import { scanPageUrl } from "@/lib/scan-tab";

export function scanReminderOpener(hasScanned: boolean): string {
  return hasScanned ? "It's been a few days since your last scan." : "Your workbook arrived a few days ago.";
}

export function scanReminderSubject(hasScanned: boolean): string {
  return hasScanned ? "Ready to scan your next page?" : "Ready to scan your first pages?";
}

export function workbookScanReminderEmail(input: { origin: string; token: string; parentName?: string | null; hasScanned: boolean }) {
  const origin = new URL(input.origin);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
  if (origin.protocol !== "https:" && !(origin.protocol === "http:" && local)
    || origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash
    || !/^[A-Za-z0-9_-]{32,128}$/.test(input.token)) throw new Error("scan_reminder_links");
  const scan = scanPageUrl(origin.origin);
  const unsubscribe = new URL(`/unsubscribe?t=${input.token}`, origin).href;
  const oneClick = new URL(`/api/unsubscribe?t=${input.token}`, origin).href;
  const email = parentNoticeEmail({
    subject: scanReminderSubject(input.hasScanned),
    preview: "Send finished workbook pages from Scan pages.",
    parentName: input.parentName,
    paragraphs: [`${scanReminderOpener(input.hasScanned)} Send finished workbook pages from Scan pages in your account, and we'll use them to plan the next workbook. You may be asked to sign in first.`],
    action: { label: "Scan pages", url: scan },
    why: "You receive this reminder because your family has a delivered Unica Learning workbook.",
    unsubscribe: { url: unsubscribe, label: "Unsubscribe from reminders" },
  });
  return { ...email, headers: { "List-Unsubscribe": `<${oneClick}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } };
}
