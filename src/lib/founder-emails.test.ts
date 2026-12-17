import { describe, expect, it } from "vitest";
import { phoneWelcomeEmail, waitlistEmail, welcomeEmail } from "@/lib/founder-emails";

const SIGNED = "Thank you,\nCedric and Savar\nCo-founders, Unica Learning";

describe("the founders' emails", () => {
  const welcome = welcomeEmail({ parentName: "Priya Shah", childName: "Asha", url: "https://unicalearning.com/account/start/c1" });
  it("welcomes the parent by first name and includes the founders’ sign-off and address", () => {
    expect(welcome.text).toMatch(/^Hi Priya,/);
    expect(welcome.text).toContain(SIGNED);
    expect(welcome.html).toContain("Cedric and Savar");
    expect(welcome.text).toContain("16557 87A Ave, Surrey, BC V4N 5B2");
  });
  it("gives the test instructions and duration before the start button", () => {
    expect(welcome.subject).toBe("Welcome to Unica Learning");
    expect(welcome.text).toContain([
      "Thanks for signing up. Asha can take the free math test on a laptop or tablet, alone and in one sitting.",
      "It takes about 20 minutes. You'll get Asha's report by email within minutes of finishing.",
      "Start Asha's test: https://unicalearning.com/account/start/c1",
      SIGNED,
    ].join("\n\n"));
  });
  it.each([
    ["BC", "We'll email you when Asha's workbooks are ready to order."],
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
    const body = `Thanks for joining the waitlist. ${message} You won't pay anything until then.`;
    expect(note.text).toContain(`Hi,\n\n${body}`);
    expect(note.html.replaceAll("&#39;", "'")).toContain(`>${body}</p>`);
    expect(note.text).toContain(`See Asha's report: ${reportUrl}\n\nThank you,\nCedric and Savar`);
    // One link: the Outlook for Windows button and the link button everyone else sees open the same report.
    expect(note.html.match(/<a href="/g)).toHaveLength(1);
    expect(note.html.match(/href="([^"]+)"/g)).toEqual([`href="${reportUrl}"`, `href="${reportUrl}"`]);
  });
  it("says your child's workbooks when a BC waitlist email has no child name", () => {
    const note = waitlistEmail({ parentName: null, childName: " ", curriculum: "BC", reportUrl: "https://example.invalid/r" });
    const body = "Thanks for joining the waitlist. We'll email you when your child's workbooks are ready to order. You won't pay anything until then.";
    expect(note.text).toContain(body);
    expect(note.html.replaceAll("&#39;", "'")).toContain(body);
  });
  it("phone welcome: explains the one-time sign-in link before the button", () => {
    const phone = phoneWelcomeEmail({ parentName: "Priya Shah", childName: "Asha", url: "https://unicalearning.com/sign-in/link?t=x" });
    expect(phone.subject).toBe("Welcome to Unica Learning: open this on a laptop or tablet");
    expect(phone.text).toContain([
      "Thanks for signing up. Open this email on the laptop or tablet Asha will use. The button signs you in and opens Asha's free math test.",
      "The link works once, for 24 hours. If it doesn't work, the page lets you send a new one.",
      "Sign in and start: https://unicalearning.com/sign-in/link?t=x",
      SIGNED,
    ].join("\n\n"));
  });
  it("uses an unnamed greeting when a parent name is blank", () => {
    expect(welcomeEmail({ parentName: "  ", childName: "Asha", url: "https://x.test" }).text).toMatch(/^Hi,\n/);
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
