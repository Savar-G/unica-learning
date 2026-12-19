import { expect, test } from "@playwright/test";

const pages = ["/", "/whats-included", "/curriculum", "/pricing", "/math-assessment", "/sample-report", "/start"];
const viewports = [{ width: 390, height: 844 }, { width: 1440, height: 900 }];

test.use({ baseURL: process.env.URL });
test.describe.configure({ mode: "parallel" });

for (const path of pages) {
  for (const viewport of viewports) {
    test(`${path} @ ${viewport.width}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const response = await page.goto(path, { waitUntil: "networkidle" });
      expect(response?.status()).toBe(200);
      await page.evaluate(async () => {
        for (let y = 0; y < document.body.scrollHeight; y += 400) {
          window.scrollTo({ top: y, behavior: "instant" });
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        window.scrollTo({ top: 0, behavior: "instant" });
        await document.fonts.ready;
        // Hidden responsive variants never enter the lazy loading viewport.
        await Promise.all(Array.from(document.images, (img) => {
          if (!img.complete) img.loading = "eager";
          return img.decode();
        }));
      });
      await expect(page).toHaveScreenshot(`${path.slice(1) || "home"}-${viewport.width}.png`, {
        fullPage: true,
        animations: "disabled",
        maxDiffPixelRatio: 0.001,
      });
    });
  }
}
