// @vitest-environment happy-dom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { SignupPause } from "./signup-pause";

it("ends signup with the approved message and only home links in the top bar", () => {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(createElement(SignupPause));

  expect(host.querySelector(".look-root")?.getAttribute("data-look")).toBe("warm");
  expect(host.querySelector("header .logo")?.textContent).toBe("Unica Learning");
  expect(Array.from(host.querySelectorAll("header a"), (link) => link.getAttribute("href"))).toEqual(["/", "/"]);
  expect(Array.from(host.querySelectorAll("main h1, main p"), (element) => element.textContent)).toEqual([
    "Thanks for signing up!",
    "We're revamping our workbooks to give your child the best learning we can. We'll be back in 2 to 3 weeks, and we'll message you as soon as we're live.",
  ]);
  expect(host.querySelector("main :is(a, button, input, form), footer")).toBeNull();
});

it("shows the exact saved-discount line after the confirmation message", () => {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(createElement(SignupPause, { discountSaved: true }));
  expect(host.querySelector("main p:last-child")?.textContent)
    .toBe("Your St. Matthew's discount is saved: 50% off your first month.");
  expect(host.querySelectorAll("main p")).toHaveLength(2);
  expect(host.querySelector("main :is(a, button, input, form), footer")).toBeNull();
});
