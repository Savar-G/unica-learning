import { describe, expect, it } from "vitest";
import { reminderEmail, type ReminderEmailInput } from "@/lib/reminder-email";

const URL = "https://unicalearning.com/account/start/c-1?reminder=continue";
const UNSUBSCRIBE = "https://unicalearning.com/unsubscribe?t=abc";
// Monday, October 12, 2026, 23:15 UTC: 4:15 p.m. in Vancouver, 7:15 p.m. in Toronto.
const DEADLINE = Date.UTC(2026, 9, 12, 23, 15);

const common = { parentName: "Priya Shah", childName: "Maya", url: URL, unsubscribeUrl: UNSUBSCRIBE, postal: "V3S 1A1" };
const email = (over: Partial<ReminderEmailInput> & Pick<ReminderEmailInput, "kind">) =>
  reminderEmail({ ...common, answered: 12, resumeUntil: DEADLINE, ...over } as ReminderEmailInput);

const SIGN_OFF = "Thank you,\nCedric and Savar\nCo-founders, Unica Learning";
const FOOTER = "Unica Learning, 16557 87A Ave, Surrey, BC V4N 5B2\nunicalearning.com\nYou get this reminder because you signed up for Maya's free math placement test.\nUnsubscribe from reminders: " + UNSUBSCRIBE;

/** The whole plain-text email: greeting, the approved paragraphs, the one button, the sign-off and the footer. */
const textOf = (greeting: string, paragraphs: string[], button: string, url = URL) =>
  [greeting, ...paragraphs, `${button}: ${url}`, SIGN_OFF, FOOTER].join("\n\n");

/** The visible words of the HTML body, in order, without tags. */
const words = (html: string) => html.replace(/<span style="display:none[^]*?<\/span>/, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

describe("E10, the start reminder", () => {
  const url = URL.replace("continue", "start");
  const e = email({ kind: "start", url });
  const paragraphs = [
    "Maya's free math test is ready whenever you are. It takes about 20 minutes on a laptop or tablet, and it works best when Maya answers alone.",
    "You may be asked to sign in first.",
  ];

  it("has the approved subject, preview and body, with the sign-in note above the button", () => {
    expect(e.subject).toBe("Maya's free math test is ready");
    expect(e.preview).toBe("About 20 minutes on a laptop or tablet.");
    expect(e.text).toBe(textOf("Hi Priya,", paragraphs, "Start Maya's test", url));
    expect(e.html).toContain("Start Maya&#39;s test");
  });
});

describe("E11, the last start reminder", () => {
  const url = URL.replace("continue", "start_followup");
  const e = email({ kind: "start_followup", url });

  it("has the approved subject, preview and body, and no sign-in note", () => {
    expect(e.subject).toBe("A quick question about Maya's math test");
    expect(e.preview).toBe("Is anything getting in the way?");
    expect(e.text).toBe(textOf("Hi Priya,", [
      "We noticed Maya hasn't had a chance to take the free math test yet. Is anything getting in the way, like timing, signing in, or questions about how it works? Just reply and let us know.",
      "If you'd like to go ahead, it takes about 20 minutes. It's free, with no card needed.",
    ], "Start Maya's test", url));
    for (const body of [e.text, e.html]) {
      expect(body).not.toContain("sign in first");
      expect(body).not.toContain("We're Savar and Cedric");
      expect(body).not.toMatch(/automatic|last reminder/i);
    }
  });
});

describe("E12, the continue reminder", () => {
  const e = email({ kind: "continue" });

  it("has the approved subject, preview and body, in the family's time zone", () => {
    expect(e.subject).toBe("Maya's math test is saved");
    expect(e.preview).toBe("Maya can pick up from the same question until 4:15 p.m. on Monday, October 12.");
    expect(e.text).toBe(textOf("Hi Priya,", [
      "Maya answered 12 questions on the free math test, and those answers are saved. Maya can pick up from the same question until 4:15 p.m. on Monday, October 12.",
      "After that, Maya would start over with new questions. You may be asked to sign in first.",
    ], "Continue Maya's test"));
    expect(email({ kind: "continue", postal: "M5V 2T6" }).text).toContain("until 7:15 p.m. on Monday, October 12.");
    // The short phone signup gives no postal code (D-134): Pacific time.
    expect(email({ kind: "continue", postal: null }).text).toContain("until 4:15 p.m. on Monday, October 12.");
  });
  it("words one answer and no answer yet", () => {
    expect(email({ kind: "continue", answered: 1 }).text).toContain("Maya answered 1 question on the free math test, and that answer is saved. Maya can pick up");
    const none = email({ kind: "continue", answered: 0 });
    expect(none.text).toContain("\n\nMaya opened the free math test but hasn't answered a question yet. Maya can pick up from the same question until");
    expect(none.html).toContain("Maya opened the free math test but hasn&#39;t answered a question yet.");
  });
  it("never names a total, since a block test's length is not known until it ends", () => {
    for (const body of [e.text, e.html]) expect(body).not.toMatch(/answered \d+ of \d+/);
  });
});

describe("E13, the come back reminder", () => {
  const url = URL.replace("continue", "come_back");
  const e = email({ kind: "come_back", url });

  it("has the approved subject, preview and body", () => {
    expect(e.subject).toBe("Maya can start the math test fresh");
    expect(e.preview).toBe("A new set of questions, about 20 minutes.");
    expect(e.text).toBe(textOf("Hi Priya,", [
      "Maya's free math test closed before we could make a report. Maya can start fresh with a new set of questions whenever Maya is ready.",
      "It takes about 20 minutes on a laptop or tablet, and it works best when Maya answers alone. You may be asked to sign in first.",
    ], "Start again", url));
  });
});

describe("every reminder", () => {
  const kinds = ["start", "start_followup", "continue", "come_back"] as const;
  const all = kinds.map((kind) => email({ kind }));

  it("greets with \"Hi,\" when the parent's name is blank or unknown", () => {
    for (const kind of kinds) {
      for (const parentName of ["", "   ", null]) {
        const e = email({ kind, parentName });
        expect(e.text).toMatch(/^Hi,\n\n/);
        expect(e.html).toContain('<p style="margin:0 0 14px">Hi,</p>');
      }
    }
  });
  it("has nothing after the one button but the sign-off from Cedric and Savar and the footer", () => {
    for (const e of all) {
      expect(e.html.match(/<a href="[^"]*" style="display:inline-block/g)).toHaveLength(1);
      const fromButton = words(e.html.slice(e.html.lastIndexOf("<a href=", e.html.indexOf("background:#2b2622"))));
      expect(fromButton).toMatch(/^(Start Maya's test|Continue Maya's test|Start again) Thank you, Cedric and Savar Co-founders, Unica Learning Unica Learning · 16557 87A Ave, Surrey, BC V4N 5B2 · unicalearning\.com You get this reminder because you signed up for Maya's free math placement test\. Unsubscribe from reminders$/);
      expect(e.text.split(/: https:\/\/unicalearning\.com\/account\/start\/c-1\?reminder=\w+\n\n/)[1]).toBe(`${SIGN_OFF}\n\n${FOOTER}`);
      for (const body of [e.text, e.html]) {
        expect(body).not.toContain("Questions?");
        expect(body).not.toContain("The Unica Learning team");
        expect(body).not.toContain("Savar &");
      }
    }
  });
  it("spaces the button like a paragraph, with no extra gap before the sign-off (Rule 7b)", () => {
    for (const e of all) {
      // The Outlook for Windows button (#1694) wraps the paragraph in [if !mso] comments; the spacing is the same.
      expect(e.html).toMatch(/<p style="margin:18px 0;line-height:0"><a href="[^"]*"[^>]*>[^<]+<\/a><\/p>(?:<!--<!\[endif\]-->)?\n<\/td><\/tr>\n<tr><td style="padding:0 24px 32px;[^"]*">\nThank you,/);
    }
  });
  it("says the same words in the HTML as in the text", () => {
    for (const e of all) {
      const html = words(e.html);
      for (const line of e.text.split("\n\n").slice(0, -2)) expect(html).toContain(line.replace(/: https:\/\/\S+$/, ""));
      expect(html).toContain("Cedric and Savar Co-founders, Unica Learning");
    }
  });
  it("hides the inbox preview line in the HTML", () => {
    for (const e of all) expect(e.html).toContain(`<span style="display:none;max-height:0;overflow:hidden;mso-hide:all">${e.preview.replace(/'/g, "&#39;")}</span>`);
  });
  it("has a working unsubscribe link and the CASL footer, in the text and the HTML", () => {
    for (const e of all) {
      expect(e.text).toContain(`Unsubscribe from reminders: ${UNSUBSCRIBE}`);
      expect(e.html).toContain(`href="${UNSUBSCRIBE}"`);
      expect(e.html).toContain("Unica Learning · 16557 87A Ave, Surrey, BC V4N 5B2 · unicalearning.com");
      expect(e.html).toContain("You get this reminder because you signed up for Maya&#39;s free math placement test.");
      expect(e.html).toContain("background:#ff6a3d");
      expect(e.html.indexOf("Cedric and Savar")).toBeLessThan(e.html.indexOf("16557 87A Ave"));
    }
  });
  it("escapes names and links in the HTML", () => {
    const html = reminderEmail({ ...common, kind: "start", childName: "Jo & <i>", parentName: "<b>A</b>", url: "https://x.test/?a=1&b=2" }).html;
    expect(html).not.toMatch(/<b>A<\/b>|<i>/);
    expect(html).toContain("Jo &amp; &lt;i&gt;");
    expect(html).toContain('href="https://x.test/?a=1&amp;b=2"');
  });
});

describe("the admin's list of emails", () => {
  it("shows the same subject as each reminder the parent gets", async () => {
    const { EMAIL_KINDS } = await import("@/lib/admin-dashboard");
    for (const kind of ["start", "start_followup", "continue", "come_back"] as const) {
      const listed = EMAIL_KINDS.find((k) => k.kind === kind)!.subject.replace("{child}", "Maya");
      expect(listed).toBe(email({ kind }).subject);
    }
  });
});
