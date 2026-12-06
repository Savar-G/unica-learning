import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import Privacy from "./privacy/page";
import Terms from "./terms/page";

it.each([["privacy", Privacy, "6 December 2026"], ["terms", Terms, "30 November 2026"]] as const)("shows the approved chat wording and date on %s", (_name, Page, updated) => {
  const html = renderToStaticMarkup(createElement(Page)).replace(/&#x27;/g, "'");
  expect(html).toContain("Chat with Maya opens when your family's plan starts.");
  expect(html).not.toMatch(/We open chat[^.]*in\s+stages/);
  expect(html).toContain(`Updated ${updated}`);
});

it("describes the signup form and the emailed placement report as separate ways to make an account", () => {
  const html = renderToStaticMarkup(createElement(Privacy)).replace(/&#x27;/g, "'");
  expect(html).toContain("If you create an account through the assessment signup form");
  expect(html).toContain("If the placement report link creates your account, we ask for your first name.");
  expect(html).toContain("During the placement test, their first name stays on their device.");
  expect(html).toContain("We keep only a scrambled copy of the link.");
});
