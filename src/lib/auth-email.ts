import { emailButtonHtml, emailCodeHtml, emailDocument } from "@/lib/email-brand";

export const AUTH_EMAIL_KINDS = ["confirmation", "magic_link", "recovery"] as const;
export type AuthEmailKind = typeof AUTH_EMAIL_KINDS[number];

/** Hosted Auth templates. Keep the Go template fields literal until Auth sends the email. */
export function authEmail(kind: AuthEmailKind): { subject: string; html: string } {
  const recovery = kind === "recovery";
  const subject = recovery ? "Reset your Unica Learning password"
    : kind === "confirmation" ? "Your Unica Learning code" : "Your Unica Learning sign-in code";
  const instruction = recovery
    ? "Use the button below to choose a new password for your Unica Learning account. If you didn't ask to reset it, you can ignore this email."
    : kind === "confirmation"
      ? "Here's your code to confirm your email. Enter it on the sign-up page. If you didn't ask for this code, you can ignore this email."
      : "Here's your code to sign in to Unica Learning. Enter it on the sign-in page. If you didn't try to sign in, you can ignore this email.";
  const action = recovery
    ? emailButtonHtml("Reset password", "{{ .RedirectTo }}&token_hash={{ .TokenHash }}&type=recovery")
    : emailCodeHtml("{{ .Token }}");
  return { subject, html: emailDocument({
    title: subject,
    preview: recovery ? "Choose a new password for your Unica Learning account."
      : kind === "confirmation" ? "Enter your code on the page where you asked for it." : "Enter your code on the sign-in page.",
    body: `<tr><td style="padding:0 24px"><p style="margin:0 0 14px">Hi,</p><p style="margin:0 0 14px">${instruction}</p>${action}</td></tr>`,
    footer: { why: recovery ? "You get this email because you asked to reset your password." : "You get this email because someone asked for a code for this address.", signer: "results-founders", support: "email" },
  }) };
}
