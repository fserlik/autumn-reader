import { expect, test } from "@playwright/test";
import { epubFixture, login, mockCloud } from "./helpers/cloud";

test("reader toast stays above the bottom controls in portrait and landscape", async ({ page }, info) => {
  test.skip(info.project.name !== "android", "Reader footer overlay is mobile-specific");
  await mockCloud(page, true);
  await page.goto("/");
  await login(page);
  await page.locator("#file-input").setInputFiles({
    name: "Toast layout.epub",
    mimeType: "application/epub+zip",
    buffer: await epubFixture("toast-layout", "Toast layout"),
  });
  await expect(page.locator("#reader-content .epub-frame iframe")).toBeVisible();

  for (const viewport of [{ width: 375, height: 812 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(viewport);
    await page.locator("#toast").evaluate(element => {
      element.textContent = "A reader error that must remain visible above navigation.";
      element.removeAttribute("hidden");
    });
    const geometry = await page.evaluate(() => {
      const toast = document.querySelector<HTMLElement>("#toast")!;
      const footer = document.querySelector<HTMLElement>(".reader-bottom")!;
      const workspace = document.querySelector<HTMLElement>(".workspace")!;
      const toastBox = toast.getBoundingClientRect();
      const footerBox = footer.getBoundingClientRect();
      return {
        toastBottom: toastBox.bottom,
        footerTop: footerBox.top,
        footerVisible: getComputedStyle(footer).display !== "none",
        workspaceBottom: workspace.getBoundingClientRect().bottom,
        pointerEvents: getComputedStyle(toast).pointerEvents,
      };
    });
    expect(geometry.footerVisible).toBe(true);
    expect(geometry.toastBottom).toBeLessThanOrEqual(geometry.footerTop - 8);
    expect(geometry.toastBottom).toBeLessThan(geometry.workspaceBottom);
    expect(geometry.pointerEvents).toBe("none");
    await page.screenshot({ path: info.outputPath(`reader-toast-${viewport.width}x${viewport.height}.png`) });
  }
});
