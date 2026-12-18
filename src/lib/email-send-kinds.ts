export const PARENT_SEND_KINDS = [
  "signup_welcome", "phone_welcome", "sign_in_link", "family_delete_code", "child_delete_code", "waitlist_note",
  "scan_link", "plan_start", "referral_reward", "assessment_v2_resume_link", "assessment_v2_report",
] as const;
export const TEAM_SEND_KINDS = [
  "contact_message", "waitlist_alert", "card_link_alert", "report_failure_alert", "report_retry_alert",
  "plan_start_alert", "plan_cancel_alert", "plan_cancelled_alert", "family_delete_alert", "maya_safety_alert",
  "maya_spend_alert", "scan_team_daily", "team_digest",
] as const;
export const SEND_KINDS = [...PARENT_SEND_KINDS, ...TEAM_SEND_KINDS] as const;
export type SendKind = (typeof SEND_KINDS)[number];
export const isSendKind = (v: unknown): v is SendKind => SEND_KINDS.includes(v as SendKind);

export const SECRET_SEND_KINDS: readonly SendKind[] = ["sign_in_link", "phone_welcome", "family_delete_code", "child_delete_code", "contact_message", "assessment_v2_resume_link", "assessment_v2_report"];
export const isSecretSendKind = (kind: SendKind) => SECRET_SEND_KINDS.includes(kind);
export const NO_COPY_SEND_KINDS: readonly SendKind[] = [...SECRET_SEND_KINDS, "team_digest"];
export const keepsNoSendCopy = (kind: SendKind) => NO_COPY_SEND_KINDS.includes(kind);
export const isTeamSendKind = (kind: SendKind) => (TEAM_SEND_KINDS as readonly string[]).includes(kind);

export const SEND_OUTCOMES = ["sent", "refused", "unknown"] as const;
export type SendOutcome = (typeof SEND_OUTCOMES)[number];

export interface SendTag {
  kind: SendKind;
  parentId?: string | null;
  childId?: string | null;
}
