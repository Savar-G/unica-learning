import { describe, expect, it } from "vitest";
import { FOUNDERS_WHY, phoneWelcomeEmail, waitlistEmail, welcomeEmail } from "@/lib/founder-emails";

const SIGNED = "Thank you,\nSavar & Cedric\nCo-founders, Unica Learning";

describe("the founders' emails (D-225)", () => {
  const welcome = welcomeEmail({ parentName: "Priya Shah", childName: "Asha", url: "https://unicalearning.com/account/start/c1" });
  it("welcomes the parent by first name and keeps the existing sign-off and address", () => {
    expect(welcome.text).toMatch(/^Hi Priya,/);
    expect(welcome.text).toContain(SIGNED);
    expect(welcome.html).toContain("Savar &amp; Cedric");
    expect(welcome.text).toContain("16557 87A Ave, Surrey, BC V4N 5B2");
  });
  it("welcome: who we are, the two steps and the start button", () => {
    expect(welcome.subject).toBe("Welcome to Unica Learning");
    expect(welcome.text).toContain(`We're Savar and Cedric, the founders of Unica Learning. ${FOUNDERS_WHY}`);
    expect(welcome.text).toContain("1. Asha takes the free math test on a laptop or tablet, alone, in one sitting.");
    expect(welcome.text).toContain("Start Asha's test: https://unicalearning.com/account/start/c1");
  });
  it.each([
    ["BC", "We're building workbooks for the BC curriculum, and we'll email you when Asha's are ready to order."],
    ["Ontario", "Our workbooks follow the BC curriculum for now. We'll email you if we add workbooks for the Ontario curriculum."],
    [null, "Our workbooks follow the BC curriculum for now. We'll email you if we add workbooks for Asha's curriculum."],
  ])("sends one waitlist confirmation for the %s curriculum", (curriculum, message) => {
    const reportUrl = "https://example.invalid/account/report/r1";
    const note = waitlistEmail({ parentName: null, childName: "Asha", curriculum, reportUrl });
    const preview = note.html.match(/mso-hide:all">([^<]+)<\/span>/)?.[1]?.replaceAll("&#39;", "'");
    expect(preview).toBe(curriculum === "BC"
      ? "We'll email you when they're ready. You won't pay anything until then."
      : `We'll email you if we add workbooks for ${curriculum ? `the ${curriculum} curriculum` : "Asha's curriculum"}. You won't pay anything until then.`);
    expect(note.subject).toBe("You're on the waitlist for Asha's workbooks");
    expect(note.text).toContain(`Hi,\n\nThanks for joining the waitlist. ${message} You won't pay anything until then.`);
    expect(note.text).toContain(`See Asha's report: ${reportUrl}\n\nThank you,\nCedric and Savar`);
    // One link: the Outlook for Windows button and the link button everyone else sees open the same report.
    expect(note.html.match(/<a href="/g)).toHaveLength(1);
    expect(note.html.match(/href="([^"]+)"/g)).toEqual([`href="${reportUrl}"`, `href="${reportUrl}"`]);
  });
  it("phone welcome: the welcome and the laptop sign-in link in one email, the link before the steps", () => {
    const phone = phoneWelcomeEmail({ parentName: "Priya Shah", childName: "Asha", url: "https://unicalearning.com/sign-in/link?t=x" });
    expect(phone.subject).toBe("Welcome to Unica Learning: open this on a laptop or tablet");
    expect(phone.text).toContain(SIGNED);
    expect(phone.text).toContain(FOUNDERS_WHY);
    expect(phone.text.indexOf("Sign in and start: https://unicalearning.com/sign-in/link?t=x")).toBeLessThan(phone.text.indexOf("Here's what happens next:"));
    expect(phone.text).toContain("The link works once and only for 24 hours.");
  });
  it("say 'Questions? Reply to this email.' once, in the signature", () => {
    for (const e of [welcome, phoneWelcomeEmail({ parentName: "Priya", childName: "Asha", url: "https://x.test" })]) {
      expect(e.text).not.toContain("It comes straight to us");
      expect(e.text.split("Reply to this email").length).toBe(2);
    }
  });
  it("spaces the button like a paragraph, with nothing and no extra gap before the sign-off (Rule 7b)", () => {
    const note = waitlistEmail({ parentName: "Priya", childName: "Asha", curriculum: "BC", reportUrl: "https://example.invalid/r" });
    // The button's 18px margin is the whole gap: the body cell has no bottom padding and the sign-off row no top padding.
    expect(note.html).toMatch(/<p style="margin:18px 0;line-height:0"><a href="https:\/\/example\.invalid\/r"[^>]*>See Asha&#39;s report<\/a><\/p><!--<!\[endif\]-->\n<\/td><\/tr>\n<tr><td style="padding:0 24px 32px;[^"]*">\nThank you,/);
    expect(note.html).not.toContain("padding:0 24px 4px");
  });
  it("escapes names in the HTML", () => {
    expect(welcomeEmail({ parentName: "<b>A</b>", childName: "Jo & <i>", url: "https://x.test/?a=1&b=2" }).html).not.toMatch(/<b>A<\/b>|<i>/);
  });
});
