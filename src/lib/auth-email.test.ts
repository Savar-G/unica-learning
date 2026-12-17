import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AUTH_EMAIL_KINDS, authEmail } from "@/lib/auth-email";

describe("hosted account email templates", () => {
  it("keeps confirmation and sign-in code-only", () => {
    for (const kind of ["confirmation", "magic_link"] as const) {
      const email = authEmail(kind);
      expect(email.html).toContain("{{ .Token }}");
      // The placement test asks for these codes too, so neither email names one page.
      expect(email.html).toContain("Enter your code on the page where you asked for it.");
      expect(email.html).not.toMatch(/sign-?(up|in) page/i);
      expect(email.html).not.toMatch(/ConfirmationURL|TokenHash|RedirectTo/);
      expect(email.html).toContain(kind === "confirmation"
        ? "Enter it on the page where you asked for it. If you didn't ask for this code, you can ignore this email."
        : "Enter it on the page where you asked for it. If you didn't try to sign in, you can ignore this email.");
    }
  });
  it("keeps the password reset token hash and recovery redirect", () => {
    const email = authEmail("recovery");
    expect(email.html).toContain('href="{{ .RedirectTo }}&amp;token_hash={{ .TokenHash }}&amp;type=recovery"');
    expect(email.html).not.toContain("{{ .ConfirmationURL }}");
  });
  it("spaces the code or button like a paragraph, with no extra gap before the sign-off (Rule 7b)", () => {
    for (const kind of AUTH_EMAIL_KINDS) {
      expect(authEmail(kind).html).toMatch(/<p style="margin:18px 0;[^"]*">(\{\{ \.Token \}\}|<a [^>]*>Reset password<\/a>)<\/p>(?:<!--<!\[endif\]-->)?<\/td><\/tr>\n<tr><td style="padding:0 24px 32px;[^"]*">\nThank you,/);
    }
  });
  it("uses design A with a support link and no marketing unsubscribe", () => {
    for (const kind of AUTH_EMAIL_KINDS) {
      const email = authEmail(kind);
      expect(email.html).toContain("Cedric and Savar");
      expect(email.html).toContain("Co-founders, Unica Learning");
      expect(email.html).toContain('Questions? Email <a href="mailto:contact@unicalearning.com"');
      expect(email.html).toContain("16557 87A Ave");
      expect(email.html.indexOf("Questions?")).toBeGreaterThan(email.html.indexOf("You get this email because"));
      expect(email.html.indexOf("you can ignore this email")).toBeLessThan(email.html.indexOf(
        kind === "recovery" ? "Reset password</a>" : "{{ .Token }}",
      ));
      expect(email.html).not.toMatch(/Reply to this email|unsubscribe/i);
      expect(email.html).not.toMatch(/<script|<form|<link|<img/);
      expect(readFileSync(`supabase/templates/${kind}.html`, "utf8")).toBe(email.html);
    }
  });
});
