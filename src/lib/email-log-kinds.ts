export const REMINDER_KINDS = ["continue", "come_back", "start", "start_followup"] as const;
export type ReminderKind = (typeof REMINDER_KINDS)[number];
export const isReminderKind = (v: unknown): v is ReminderKind => REMINDER_KINDS.includes(v as ReminderKind);
export const LOG_KINDS = [...REMINDER_KINDS, "unsubscribe", "maya_daily", "maya_weekly", "maya_unsubscribe", "monthly_summary", "monthly_summary_unsubscribe", "scan_inactivity", "first_pages"] as const;
export type LogKind = (typeof LOG_KINDS)[number];
export const LOG_STATUSES = ["claimed", "sent", "failed"] as const;
export type LogStatus = (typeof LOG_STATUSES)[number];
