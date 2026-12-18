import type { LogStatus } from "@/lib/email-log-kinds";

export const DELIVERY_STATES = ["unsent", "claimed", "sent", "refused", "unknown"] as const;
export type DeliveryState = (typeof DELIVERY_STATES)[number];

export const DELIVERY_STATUS: Record<DeliveryState, "sent" | "failed" | "pending"> = {
  unsent: "pending", claimed: "pending", sent: "sent", refused: "failed", unknown: "pending",
};

export const DELIVERY_WORDS: Record<DeliveryState, string> = {
  unsent: "Waiting to send",
  claimed: "Sending: no answer from Resend yet",
  sent: "Sent",
  refused: "Not sent: Resend refused it",
  unknown: "Delivery unknown: Resend did not answer, so the email may have gone. It is not sent again",
};

export function reportEmailState(r: { emailed_at: string | null; email_id: string | null; email_error: string | null }): DeliveryState {
  if (r.email_id) return "sent";
  if (r.emailed_at) return r.email_error ? "unknown" : "claimed";
  return r.email_error ? "refused" : "unsent";
}

export function reportAlertState(r: { alerted_at: string | null; alert_error: string | null }): DeliveryState {
  if (r.alerted_at) return r.alert_error ? "unknown" : "sent";
  return r.alert_error ? "refused" : "unsent";
}

export function logDeliveryState(status: LogStatus | null, error: string | null): DeliveryState {
  const state: Record<LogStatus, DeliveryState> = { claimed: error ? "unknown" : "claimed", sent: "sent", failed: "refused" };
  return status ? state[status] : "unsent";
}
