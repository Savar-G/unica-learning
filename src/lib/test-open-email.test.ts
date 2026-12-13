import { expect, it } from "vitest";
import { testOpenEmail } from "@/lib/founder-emails";

const options = {
  parentName: "Jordan Example",
  url: "https://unicalearning.com/start",
  unsubscribeUrl: "mailto:contact@example.invalid",
};

it.each([7, 8] as const)("renders the approved Grade %i opening email", (grade) => {
  const email = testOpenEmail({ ...options, grade });
  const body = `You asked us to let you know when our test opened for Grade ${grade}. It's open now. Your child can take it at home, and you'll get their report when they finish.`;
  const signOff = "Thank you,\nCedric and Savar\nCo-founders, Unica Learning";
  const subject = `Grade ${grade} is now open in the Unica test`;
  expect(email.subject).toBe(subject);
  expect(email.html).toContain(`<title>${subject}</title>`);
  expect(email.html).toContain('mso-hide:all">Your child can take it at home now.</span>');
  expect(email.text.split("\n\n").slice(0, 4)).toEqual(["Hi Jordan,", body, `Start the test: ${options.url}`, signOff]);
  expect(email.html).toContain(`<p style="margin:0 0 14px">Hi Jordan,</p>\n<p style="margin:0 0 14px">${body.replaceAll("'", "&#39;")}</p>`);
  expect(email.text.match(/you asked us/gi)).toHaveLength(1);
  expect(email.html.match(/you asked us/gi)).toHaveLength(1);
  expect(email.html).toMatch(/Start the test<\/a><\/p><!--<!\[endif\]-->\s*<\/td><\/tr>\s*<tr><td style="padding:0 24px 32px;[^"]*">\s*Thank you,/);
  expect(email.html).toMatch(/\[if mso\]><table[^]*?<v:roundrect [^>]*href="https:\/\/unicalearning\.com\/start"[^]*?>Start the test<\/center><\/v:roundrect>/);
  expect(email.html).toContain(`href="${options.unsubscribeUrl}"`);
});

it("uses the standard unnamed greeting for an email-only waitlist entry", () => {
  expect(testOpenEmail({ ...options, grade: 8, parentName: null }).text).toMatch(/^Hi,\n\nYou asked us /);
});

it.each([3, 6, 9, 10, 11, 12])("rejects grade %i at runtime", (grade) => {
  expect(() => testOpenEmail({ ...options, grade: grade as 7 | 8 })).toThrow(/Grade 7 or 8/);
});
