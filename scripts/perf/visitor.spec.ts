import { expect, test, type Locator } from "@playwright/test";

test.use({ baseURL: process.env.URL });

for (const width of [390, 1440]) {
  const mobile = width === 390;
  test.describe(`Visitor at ${width}px`, () => {
    test.use({ viewport: { width, height: mobile ? 844 : 900 }, hasTouch: mobile, isMobile: mobile });
    const activate = (control: Locator) => mobile ? control.tap() : control.press("Enter");

    test("assessment journey", async ({ page, baseURL }) => {
      if (!baseURL || !["127.0.0.1", "localhost"].includes(new URL(baseURL).hostname)) {
        throw new Error("Run this walkthrough on a local production build.");
      }
      await page.goto("/");
      await activate(page.getByRole("button", { name: "Reject optional cookies" }));
      await page.reload();
      await expect(page.locator(".hero.is-in")).toBeVisible();
      await expect(page.locator("[data-cookie-banner]")).toHaveCount(0);
      await activate(page.getByRole("button", { name: "Cookie settings" }));
      await expect(page.getByText("Optional cookies are off.")).toBeVisible();
      await activate(page.getByRole("button", { name: "Close cookie settings" }));
      if (!mobile) {
        await activate(page.locator('.nav a[href="#price"]'));
        await expect(page).toHaveURL(/#price$/);
      }
      await activate(page.getByRole("button", { name: /^Review 2 of/ }));
      await expect(page.locator(".prv-card.is-on")).toHaveAttribute("aria-label", "2 of 8");
      if (mobile) await activate(page.getByRole("button", { name: "More questions" }));
      await activate(page.locator(".faq summary").nth(6));
      await expect(page.locator(".faq details").nth(6)).toHaveAttribute("open", "");

      await activate(page.locator('.hero a[href="/whats-included"]'));
      await expect(page.locator(".wi-hero")).toBeVisible();
      const previous = page.getByRole("button", { name: "Previous page" });
      await expect(previous).toBeDisabled();
      await activate(page.getByRole("button", { name: "Next page" }));
      await expect(previous).toBeEnabled();
      await expect(page.locator(".wi-rd-body.turning")).toHaveCount(0);
      await activate(previous);
      await expect(previous).toBeDisabled();
      await activate(page.getByRole("button", { name: /Mateo/ }));
      await expect(page.locator(".wi-lvl .on")).toContainText("Mateo");
      await activate(page.getByRole("button", { name: "This week" }));
      await expect(page.locator(".wi-dv-ph img.on")).toHaveAttribute("src", /app-week.png$/);

      await activate(page.locator('.foot a[href="/curriculum"]'));
      await activate(page.locator(".curp-band summary").first());
      await expect(page.locator(".curp-level").first()).toBeVisible();
      await activate(page.locator('.foot a[href="/pricing"]'));
      await activate(page.locator('main a[href="/math-assessment"]').first());
      await activate(page.getByRole("link", { name: "Try a practice example" }));
      await expect(page).toHaveURL(/#example$/);
      await activate(page.getByRole("link", { name: "Read a sample report" }));
      await activate(page.locator(".sample-note a").first());
      await expect(page).toHaveURL(/\/start$/);
      await activate(page.getByRole("button", { name: /Create account/ }));
      await expect(page.locator("#a-name")).toBeFocused();
      await expect(page.locator("#a-email")).toHaveAttribute("aria-invalid", "true");
      await page.locator("#a-name").fill("Sample Parent");
      await activate(page.getByRole("button", { name: /Create account/ }));
      await expect(page.locator("#a-email")).toBeFocused();
      await expect(page.locator("#a-name")).toHaveValue("Sample Parent");
    });
  });
}
