import { test, expect } from "@playwright/test";
import { login, mockCloud } from "./helpers/cloud";
import { samplePdf } from "./helpers/pdf";
import { selectReaderOption } from "./helpers/reader-options";

for (const format of ["pdf", "pdf-original"] as const) test(`${format}: manual phone drag follows while held and completes on release`, async ({ page }, info) => {
  test.skip(info.project.name !== "android", "Manual touch paging");
  await page.setViewportSize(format === "pdf-original" ? { width: 844, height: 390 } : { width: 375, height: 844 });
  await mockCloud(page, true);
  await page.goto("/"); await login(page);
  await page.locator("#file-input").setInputFiles({ name: "Manual.pdf", mimeType: "application/pdf", buffer: samplePdf() });
  await expect(page.locator(".pdf-reading-text")).toBeVisible();
  if (format === "pdf-original") {
    await selectReaderOption(page, "#pdf-reading-mode", "original");
    await expect(page.locator("#position-label")).not.toContainText("·");
  }
  const savedPosition = () => page.evaluate(() => new Promise<string>(resolve => {
    const open = indexedDB.open("autumn-reader");
    open.onsuccess = () => {
      const db = open.result, read = db.transaction("books").objectStore("books").getAll();
      read.onsuccess = () => { const b = read.result[0]; resolve(JSON.stringify([b.cfi, b.page, b.pdfTextOffset])); db.close(); };
    };
  }));
  const origin = await savedPosition();
  const originLabel = await page.locator("#position-label").innerText();
  const rect = (await page.locator("#reading-surface").boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const y = rect.y + rect.height * .5, x = rect.x + rect.width * .78;
  const drag = async (distance: number) => {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    for (const fraction of [.15, .4, .7, 1]) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + distance * fraction, y }] });
  };
  const sheet = page.locator("#reader-content");
  const displacement = () => sheet.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).m41);
  await drag(-100);
  await expect.poll(displacement).toBeCloseTo(-100, 0);
  expect(await savedPosition()).toBe(origin);
  expect(await page.locator("#position-label").innerText()).toBe(originLabel);
  await expect(page.locator(".page-turn-preview[data-ready], .page-turn-snapshot[data-ready]")).toHaveCount(1);
  await page.screenshot({ path: info.outputPath("manual-mid-drag.png") });
  await page.waitForTimeout(1800); // Holding still must never trigger the idle turn.
  await expect.poll(displacement).toBeCloseTo(-100, 0);
  // Returning below the distance threshold cancels, even after a long drag.
  await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x - 20, y }] });
  await expect.poll(displacement).toBeCloseTo(-20, 0);
  expect(await savedPosition()).toBe(origin);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(page.locator(".page-turn-preview, .page-turn-snapshot, .manual-page-hit-area")).toHaveCount(0);
  expect(await savedPosition()).toBe(origin);
  await drag(-rect.width*.3);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(page.locator(".page-turn-preview, .page-turn-snapshot")).toHaveCount(0);
  await expect(page.locator("#next-button")).toBeEnabled();
  await expect.poll(savedPosition).not.toBe(origin);
  await page.screenshot({ path: info.outputPath("manual-after-release.png") });
  // Reverse direction is also direct, and cancellation restores the committed
  // page rather than saving the partially revealed page behind it.
  const committed = await savedPosition();
  const left = rect.x + rect.width * .25;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: left, y }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: left + 40, y }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: left + rect.width*.3, y }] });
  await expect.poll(displacement).toBeCloseTo(rect.width*.3, 0);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
  await expect(page.locator(".page-turn-preview, .page-turn-snapshot")).toHaveCount(0);
  expect(await savedPosition()).toBe(committed);
  // A normal release in the reverse direction completes the previous page.
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: left, y }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: left + 40, y }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: left + rect.width*.3, y }] });
  await expect.poll(displacement).toBeCloseTo(rect.width*.3, 0);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(page.locator(".page-turn-preview, .page-turn-snapshot")).toHaveCount(0);
  await expect.poll(savedPosition).not.toBe(committed);
});
