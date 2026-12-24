import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import Privacy from "./privacy/page";
import Terms from "./terms/page";

it.each([
  ["privacy", Privacy, "Updated 20 December 2026", "When you agree to the Maya notice, memory is on by default for each child in Grade 3 or higher."],
  ["terms", Terms, "Updated 22 December 2026", "One agreement covers all the children in the family. It includes Maya’s memory for each child in Grade 3 and up."],
] as const)("shows the approved chat and memory wording and date on %s", (_name, Page, updated, memory) => {
  const html = renderToStaticMarkup(createElement(Page)).replace(/&#x27;/g, "'");
  expect(html).toContain("Chat with Maya opens when your family's plan starts.");
  expect(html).not.toMatch(/We open chat[^.]*in\s+stages/);
  expect(html).toContain(updated);
  expect(html).toContain(memory);
  expect(html).toMatch(/turn it off for (each|an individual) child in Notes from Maya/);
});
