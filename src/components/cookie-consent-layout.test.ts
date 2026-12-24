// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Hero } from "@/components/sections";

it("moves the cookie banner away from the home hero button on laptops", () => {
  const css = readFileSync("src/components/cookie-consent.css", "utf8");
  const pages = css.match(/body:has\((.+)\) \.ck \{ left: auto; right: 24px; \}/)?.[1];
  document.body.innerHTML = renderToStaticMarkup(createElement(Hero));
  expect(document.querySelector(pages!)?.querySelector('a[href^="/start"]')).toBeTruthy();
});
