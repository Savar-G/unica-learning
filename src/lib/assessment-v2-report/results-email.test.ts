import { describe, expect, it } from "vitest";
import { renderResultsEmail } from "./results-email";

const reportUrl = "https://example.invalid/account/report/test?src=email";
const words = "Sam's math placement report is ready. It shows where Sam should start, what Sam is already strong at, and what to work on next.";

describe("the results email", () => {
  it.each([["Pat Example", "Hi Pat,"], [null, "Hi,"], ["  ", "Hi,"]])("renders one report button with the approved greeting for %j", (parentName, greeting) => {
    const message = renderResultsEmail({ parentName, childName: "Sam", reportUrl });
    expect(message.subject).toBe("Sam's math results are ready");
    expect(message.text).toContain(`${greeting}\n\n${words}\n\nSee Sam's report: ${reportUrl}\n\nThank you,\nCedric and Savar\nCo-founders, Unica Learning`);
    expect(message.html).toMatch(/<a [^>]*>See Sam&#39;s report<\/a><\/p><!--<!\[endif\]-->\s*<\/td><\/tr>\s*<tr><td[^>]*>\s*Thank you,/);
    expect([...message.html.matchAll(/href="([^"]+)"/g)].map((match) => match[1])).toEqual([reportUrl, reportUrl]); // Outlook for Windows, then every other app
  });

  it("contains user names safely in all formats", () => {
    const message = renderResultsEmail({ parentName: "<b>Pat</b>", childName: "Sam\r\nLee & Jo", reportUrl });
    expect(message.subject).toBe("Sam Lee & Jo's math results are ready");
    expect(message.html).toContain("Sam Lee &amp; Jo");
    expect(message.html).toContain("Hi &lt;b&gt;Pat&lt;/b&gt;,");
    expect(message.html).not.toContain("<b>Pat</b>");
    expect(message.text).toContain("Hi <b>Pat</b>,");
  });
});
