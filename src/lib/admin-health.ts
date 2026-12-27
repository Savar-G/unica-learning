const some = (one: string, many: string) => (n: number) => `${n} ${n === 1 ? one : many}`;

const WAITING = {
  marking_waiting: { text: some("answer to mark", "answers to mark"), href: "/admin/scans", window: "n30" },
  feedback_new: { text: some("feedback message to read", "feedback messages to read"), href: "/admin/feedback", window: "n30" },
  card_refused: { text: some("saved card to check", "saved cards to check"), href: "/admin/card-alerts", window: "n30" },
  report_missing: { text: some("finished test with no report", "finished tests with no report"), href: "/admin/tests", window: "n30" },
  maya_flagged: { text: some("flagged Maya call this week", "flagged Maya calls this week"), href: "/admin/maya", window: "n7" },
  email_failed: { text: some("bounced email this week", "bounced emails this week"), href: "/admin/emails", window: "n7" },
} as const;
type WaitingKey = keyof typeof WAITING;
const KEYS = Object.keys(WAITING) as WaitingKey[];

export interface HealthRow { key: string; n7: number | string; n30: number | string }
export interface WaitingItem { key: string; text: string; href: string }

export function waitingItems(rows: readonly HealthRow[]): WaitingItem[] {
  return KEYS.flatMap((key) => {
    const { text, href, window } = WAITING[key];
    const n = Number(rows.find((r) => r.key === key)?.[window] ?? 0);
    return n > 0 ? [{ key, text: text(n), href }] : [];
  });
}
