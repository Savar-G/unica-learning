import { expect, test } from "@playwright/test";

test.use({ baseURL: process.env.PLACEMENT_URL });
test.skip(!process.env.PLACEMENT_URL, "Requires a second local server with ASSESSMENT_V2_ENABLED=on");

for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  test(`Assessment entry @ ${viewport.width}`, async ({ page, baseURL }) => {
    if (!baseURL || !["127.0.0.1", "localhost"].includes(new URL(baseURL).hostname)) {
      throw new Error("Run this walkthrough on a local production build.");
    }
    await page.setViewportSize(viewport);
    await page.goto("/start", { waitUntil: "networkidle" });
    await expect(page).toHaveURL(/\/start\/test$/);
    await page.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += 400) {
        window.scrollTo({ top: y, behavior: "instant" });
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      window.scrollTo({ top: 0, behavior: "instant" });
      await document.fonts.ready;
    });
    await expect(page).toHaveScreenshot(`placement-${viewport.width}.png`, {
      fullPage: true, animations: "disabled", maxDiffPixelRatio: 0.001,
    });

    await page.getByRole("button", { name: "Reject optional cookies" }).click();
    const next = page.locator(".pv2-start-form button[type=submit]");
    await expect(next).toBeDisabled();
    await page.getByLabel("Child's first name").fill("Leah");
    await expect(next).toBeDisabled();
    await page.getByRole("radio", { name: "3", exact: true }).click();
    await next.click();
    await expect(page.getByText("Before you start")).toBeVisible();
    await page.getByRole("button", { name: /Back/ }).click();
    await expect(page.getByLabel("Child's first name")).toHaveValue("Leah");
    await expect(page.getByRole("radio", { name: "3", exact: true })).toBeChecked();
  });
}
