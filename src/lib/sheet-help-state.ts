export const SHEET_HELP_EMAIL_STATES = ["pending", "sending", "sent", "unknown", "skipped"] as const;
export type SheetHelpEmailState = (typeof SHEET_HELP_EMAIL_STATES)[number];
