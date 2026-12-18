import type { AlertStatus, FlagLevel } from "@/lib/maya-call";

export const FLAG_TEXT: Record<FlagLevel, string> = {
  safety_immediate: "Child may be in danger now",
  safety_concern: "Possible safety concern",
  unsafe_request: "Child asked for harmful content",
};

export const ALERT_TEXT: Record<AlertStatus, string> = {
  sent: "Alert email sent to the team",
  sending: "Sending the alert email",
  refused: "Alert email not sent",
  unknown: "Alert email may not have gone",
};

export function alertNote(status: AlertStatus, live: boolean, current = true): string | null {
  if (!current) {
    if (status === "refused") return "The email didn't send. The newer alert for this call replaced it.";
    if (status === "unknown") return "We're not sure the email went. Check the inbox.";
    return null;
  }
  if (status === "refused") return live ? "The email didn't send. The next turn tries again." : "The email didn't send. Try again.";
  if (status === "unknown") return "We're not sure the email went. Check the inbox before sending again.";
  return null;
}

export function safetyText(flag: FlagLevel | null, severity: "concern" | "immediate" | null, safetyFlag = false): string | null {
  if (flag) return FLAG_TEXT[flag];
  if (severity === "immediate") return FLAG_TEXT.safety_immediate;
  if (severity === "concern" || safetyFlag) return FLAG_TEXT.safety_concern;
  return null;
}

export const noAlertNote = (live: boolean) => (live ? "The next turn sends it." : "Send it with the button below.");

export function modelName(model: { id: string; fake: boolean }): string {
  if (model.fake) return "Scripted";
  const words = (model.id.split("/").pop() ?? "").split(/[-_]+/).filter(Boolean);
  const name = words.map((w) => (/^gpt$/i.test(w) ? "GPT" : w[0].toUpperCase() + w.slice(1))).join(" ");
  return name ? `AI (${name})` : "AI";
}
