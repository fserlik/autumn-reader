import { expect, test } from "@playwright/test";

test("terms page opens directly, switches complete languages and preserves its public links", async ({ page }) => {
  const response = await page.goto("/docs/terms/");
  expect(response?.ok()).toBeTruthy();
  await expect(page).toHaveTitle(/Terms and Conditions|Términos y condiciones/);
  await page.getByRole("button", { name: "ES" }).click();
  await expect(page.locator('[data-language="es"] h1')).toBeVisible();
  await expect(page.locator('[data-language="es"] .terms-content section')).toHaveCount(15);
  await expect(page.locator('a[href="../privacidad.html"]').first()).toHaveAttribute("href", "../privacidad.html");
  await expect(page.locator('a[href="mailto:contact@autumnreader.lat"]').first()).toBeVisible();

  const tocLinks = await page.locator("[data-language=es] .policy-toc a").evaluateAll(links =>
    links.map(link => (link as HTMLAnchorElement).hash),
  );
  const spanishIds = await page.locator("[data-language=es] .policy-content section").evaluateAll(sections =>
    sections.map(section => `#${section.id}`),
  );
  expect(tocLinks).toEqual(spanishIds);

  await page.getByRole("button", { name: "EN" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page).toHaveTitle("Terms and Conditions · Autumn Reader");
  await expect(page.locator('[data-language="en"]')).toBeVisible();
  await expect(page.locator('[data-language="es"]')).toBeHidden();
  await expect(page.locator("main")).toContainText("Payments, renewals, cancellation, and refunds");
  await expect(page.locator('[data-language="es"] #es-pagos')).toBeHidden();
  const englishToc = await page.locator("[data-language=en] .policy-toc a").evaluateAll(links =>
    links.map(link => (link as HTMLAnchorElement).hash),
  );
  const englishIds = await page.locator("[data-language=en] .policy-content section").evaluateAll(sections =>
    sections.map(section => `#${section.id}`),
  );
  expect(englishToc).toEqual(englishIds);

  await page.getByRole("button", { name: "ES" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  await expect(page.locator('[data-language="es"]')).toBeVisible();
  await expect(page.locator('[data-language="en"]')).toBeHidden();
  await expect(page.locator("main")).toContainText("Pagos, renovación, cancelación y reembolsos");

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test("terms navigation and colors work in both themes", async ({ page }) => {
  await page.goto("/docs/terms/");
  await page.getByRole("button", { name: "ES" }).click();
  const background = () => page.locator("body").evaluate(element => getComputedStyle(element).backgroundColor);
  const light = await background();
  await page.locator("[data-language=es] .policy-toc").getByRole("link", { name: "Planes" }).click();
  await expect(page).toHaveURL(/#es-planes$/);

  await page.getByRole("button", { name: "Usar tema oscuro" }).click();
  await expect.poll(background).not.toBe(light);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  await page.getByRole("button", { name: "Usar tema claro" }).click();
  await expect.poll(background).toBe(light);
});

test("terms page fits narrow, tablet, and desktop widths", async ({ page }, testInfo) => {
  for (const width of [375, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/docs/terms/");
    await page.getByRole("button", { name: "ES" }).click();
    await expect(page.locator('[data-language="es"] h1')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(1);
    if (width === 375 || width === 1280) await page.screenshot({ path: testInfo.outputPath(`terms-${width}.png`), fullPage: true });
  }
});
