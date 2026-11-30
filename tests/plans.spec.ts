import { expect, test } from "@playwright/test";
import { epubFixture, login, mockCloud, mockDeviceRegistry } from "./helpers/cloud";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("autumn-language", "es"));
});

test("Account shows server plan, byte quota, devices, and a read-only localized comparison", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "android", "Paddle checkout is not offered on Android.");
  const cloud = await mockCloud(page, true);
  await page.goto("/"); await login(page);
  await page.locator('.nav-button[data-view="settings"]').click();
  await page.locator("#settings-account-tab").click();
  await expect(page.locator(".plan-name")).toHaveText("Gratis");
  await expect(page.locator(".plan-storage")).toContainText("500 MB");
  await expect(page.locator(".plan-devices")).toContainText("1 de 2");
  await expect(page.locator("#settings-sync")).toHaveCount(0);
  await expect(page.locator("#settings-account-panel .plan-feature")).toHaveCount(1);
  await expect(page.locator(".plan-feature .plan-manage-devices")).toBeVisible();
  await expect(page.locator(".plan-feature .plan-percent")).toHaveText(/\d+\s*%/);
  await expect(page.locator("#sidebar-plans, #view-plans")).toHaveCount(0);
  await expect(page.locator("#settings-account-panel .plan-compare")).toContainText("Administrar mi plan");
  await expect(page.locator(".plan-comparison-dialog")).not.toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("account-manage-plan.png"), fullPage: true });
  if (page.viewportSize()!.width < 800) {
    const card = await page.locator(".plan-feature").boundingBox();
    expect(card).not.toBeNull();
    expect(card!.x + card!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    const positions = await page.locator(".plan-identity, .plan-usage, .plan-actions")
      .evaluateAll(elements => elements.map(element => element.getBoundingClientRect().top));
    expect(positions[0]).toBeLessThan(positions[1]);
    expect(positions[1]).toBeLessThan(positions[2]);
  }
  await page.locator(".plan-compare").click();
  const comparison = page.locator(".plan-comparison-dialog");
  await expect(comparison).toBeVisible();
  await expect(comparison.locator(".note-close")).toBeFocused();
  await expect(comparison.locator(".plan-card")).toHaveCount(2);
  if (page.viewportSize()!.width >= 800) {
    const boxes = await comparison.locator(".plan-card").evaluateAll(cards => cards.map(card => card.getBoundingClientRect().left));
    expect(boxes[0]).toBeLessThan(boxes[1]);
  } else {
    const boxes = await comparison.locator(".plan-card").evaluateAll(cards => cards.map(card => card.getBoundingClientRect()));
    expect(Math.max(...boxes.map(box => box.right))).toBeLessThanOrEqual(page.viewportSize()!.width);
    const premiumTop = (await comparison.locator('.plan-card[data-plan="premium"]').boundingBox())!.y;
    const freeTop = (await comparison.locator('.plan-card[data-plan="free"]').boundingBox())!.y;
    expect(premiumTop).toBeLessThan(freeTop);
  }
  await expect(comparison.locator(".plan-card-featured")).toContainText("Autumn Pro");
  await expect(comparison.locator(".plan-card-featured")).toContainText("US$3.99");
  await expect(comparison.locator(".plan-card-featured")).toContainText("US$34.99");
  await expect(comparison.locator(".plan-savings")).toContainText("27%");
  await expect(comparison.locator(".plan-card-featured")).toContainText("10 GB");
  await expect(comparison.locator(".plan-card-featured")).toContainText("20.000");
  await expect(comparison.locator(".plan-card button").first()).toBeDisabled();
  await page.screenshot({ path: testInfo.outputPath("plan-comparison-dialog.png"), fullPage: true });
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  await page.screenshot({ path: testInfo.outputPath("plan-comparison-dialog-dark.png"), fullPage: true });
  await comparison.locator(".plan-cards").evaluate(element => { element.scrollTop = element.scrollHeight; });
  const purchaseAction = comparison.locator('.plan-card[data-plan="premium"] .plan-purchase-actions button');
  await purchaseAction.scrollIntoViewIfNeeded();
  await expect(purchaseAction).toBeVisible();
  expect((await purchaseAction.boundingBox())!.height).toBeGreaterThanOrEqual(page.viewportSize()!.width < 800 ? 48 : 44);
  await page.screenshot({ path: testInfo.outputPath("plan-comparison-dialog-bottom.png"), fullPage: true });
  if (testInfo.project.name === "android") {
    await page.setViewportSize({ width: 375, height: 812 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await page.setViewportSize({ width: 812, height: 375 });
    await expect(comparison.locator(".note-close")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(comparison).not.toBeVisible();
  cloud.setPlan("premium");
  await page.reload();
  await page.locator('.nav-button[data-view="settings"]').click();
  await page.locator("#settings-account-tab").click();
  await expect(page.locator(".plan-name")).toHaveText("Autumn Pro");
  await expect(page.locator(".plan-storage")).toContainText("10 GB");
  await expect(page.locator(".plan-devices")).toContainText("Ilimitados");
  await expect(page.locator("#account-logout")).toHaveCount(1);
  await expect(page.locator("#settings-account-panel #account-logout")).toBeVisible();
  await page.locator("#settings-interface-tab").click();
  await page.locator('[data-theme-choice="dark"]').click();
  await page.locator("#settings-account-tab").click();
  await expect(page.locator(".plan-subscription-detail")).toContainText("Mensual");
  await expect(page.locator(".plan-compare")).toContainText("Administrar mi plan");
  await page.locator(".plan-compare").click();
  const manageSubscription = page.locator(".plan-comparison-dialog .plan-manage-subscription");
  await expect(manageSubscription).toContainText("Administrar suscripción");
  await page.evaluate(() => {
    Object.defineProperty(window, "open", {
      configurable: true,
      value: (url?: string | URL) => {
        (window as typeof window & { __billingPortalUrl?: string }).__billingPortalUrl = String(url ?? "");
        return window;
      },
    });
  });
  await manageSubscription.click();
  await expect.poll(() => page.evaluate(() =>
    (window as typeof window & { __billingPortalUrl?: string }).__billingPortalUrl,
  )).toBe("https://customer-portal.paddle.com/test-session");
  await expect(manageSubscription).toBeEnabled();
  await expect(page.locator(".plan-message")).toBeEmpty();
  await page.locator(".plan-dialog .note-close").click();
  await page.locator("#settings-interface-tab").click();
  await page.locator('[data-theme-choice="light"]').click();
  await page.locator("#settings-account-tab").click();
  const light = await page.locator(".plan-feature").evaluate(el => getComputedStyle(el).backgroundColor);
  expect(light).toBeTruthy();
  cloud.setPlan("premium");
  await page.reload();
  await page.locator('.nav-button[data-view="settings"]').click();
  await page.locator("#settings-account-tab").click();
  await expect(page.locator(".plan-name")).toHaveText("Autumn Pro");
  await expect(page.locator(".plan-storage")).toContainText("10 GB");
});

test("administrative Premium with delayed provider metadata does not expose a checkout portal", async ({ page }) => {
  const cloud = await mockCloud(page, true);
  cloud.setPlan("premium");
  cloud.setPlanProvider("manual");
  await page.goto("/");
  await login(page);
  await page.locator('.nav-button[data-view="settings"]').click();
  await page.locator("#settings-account-tab").click();
  await page.locator(".plan-compare").click();

  await expect(page.locator(".plan-name")).toHaveText("Autumn Pro");
  await expect(page.locator(".plan-comparison-dialog")).toContainText("Este plan se administra con el proveedor de pago original.");
  await expect(page.locator(".plan-comparison-dialog .plan-manage-subscription")).toHaveCount(0);
});

test("Windows recognizes Google Play Premium from shared entitlements without starting another purchase", async ({ page }) => {
  const cloud = await mockCloud(page, true);
  cloud.setPlan("premium");
  cloud.setPlanProvider("google_play");
  await page.goto("/");
  await login(page);
  await page.locator('.nav-button[data-view="settings"]').click();
  await page.locator("#settings-account-tab").click();
  await expect(page.locator(".plan-name")).toHaveText("Autumn Pro");
  await expect(page.locator(".plan-storage")).toContainText("10 GB");
  await page.locator(".plan-compare").click();
  const premium = page.locator('.plan-comparison-dialog [data-plan="premium"]');
  await expect(premium.locator(".plan-purchase-actions button")).toBeDisabled();
  await expect(page.locator(".plan-comparison-dialog .plan-legacy-manage")).toBeVisible();
  await expect(page.locator(".plan-comparison-dialog .plan-manage-subscription")).toHaveCount(0);
  expect(cloud.billingCheckoutRequests).toHaveLength(0);
});

test("Android Tauri uses Google Play offers and purchase flow without calling Paddle", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "android", "Android-only platform check.");
  await page.addInitScript(() => {
    const testWindow = window as typeof window & {
      __TAURI_INTERNALS__?: { invoke(command: string, args?: Record<string, unknown>): Promise<unknown> };
      __autumnPlayCommands?: Array<{ command: string; args?: Record<string, unknown> }>;
    };
    testWindow.__autumnPlayCommands = [];
    Object.defineProperty(window, "isTauri", { value: true, configurable: false });
    Object.defineProperty(navigator, "userAgent", {
      value: "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36",
      configurable: true,
    });
    testWindow.__TAURI_INTERNALS__ = {
      invoke: async (command, args = {}) => {
        testWindow.__autumnPlayCommands!.push({ command, args });
        if (command === "google_play_query_subscriptions") return { available: true, offers: [
          { productId: "autumn_pro", basePlanId: "monthly", offerToken: "monthly-offer", pricingPhases: [{ formattedPrice: "US$3.99", currencyCode: "USD", priceAmountMicros: 3_990_000, billingPeriod: "P1M" }] },
          { productId: "autumn_pro", basePlanId: "annual", offerToken: "annual-offer", pricingPhases: [{ formattedPrice: "US$34.99", currencyCode: "USD", priceAmountMicros: 34_990_000, billingPeriod: "P1Y" }] },
        ] };
        if (command === "google_play_query_purchases" || command === "google_play_restore_purchases")
          return { available: true, purchases: [] };
        if (command === "google_play_purchase") return { purchases: [{
          products: ["autumn_pro"], purchaseToken: "opaque-annual-token", purchaseState: 1,
          isAcknowledged: false, isAutoRenewing: true, purchaseTime: 1_790_000_000_000,
          obfuscatedAccountId: args.obfuscatedAccountId ?? null,
        }] };
        if (command === "google_play_manage_subscription") return {};
        throw new Error(`unexpected native command: ${command}`);
      },
    };
  });
  const paddleRequests: string[] = [];
  page.on("request", request => { if (request.url().includes("/functions/v1/paddle-")) paddleRequests.push(request.url()); });
  const cloud = await mockCloud(page, true);
  await page.goto("/"); await login(page);
  await page.locator('.nav-button[data-view="settings"]').click();
  await page.locator("#settings-account-tab").click();
  await page.locator(".plan-compare").click();
  await expect(page.locator(".plan-dialog-intro")).toContainText("Google Play");
  await expect(page.locator(".plan-dialog-intro")).not.toContainText("Paddle");
  const premium = page.locator('.plan-card[data-plan="premium"]');
  await expect(premium.locator(".plan-price-choice").first()).toContainText("US$3.99");
  await expect(premium.locator(".plan-price-choice").last()).toContainText("US$34.99");
  await expect(page.locator(".plan-comparison-dialog .plan-restore")).toBeVisible();
  await premium.locator(".plan-price-choice").last().click();
  const purchase = premium.locator(".plan-purchase-actions button");
  await expect(purchase).toBeEnabled();
  await purchase.click();
  await expect(page.locator(".plan-name")).toHaveText("Autumn Pro");
  await expect(page.locator(".plan-message")).toContainText("Compra verificada");
  await expect(page.locator(".plan-message")).not.toContainText("Paddle");
  const nativeCalls = await page.evaluate(() =>
    (window as typeof window & { __autumnPlayCommands?: Array<{ command: string; args?: Record<string, unknown> }> }).__autumnPlayCommands ?? [],
  );
  expect(nativeCalls.map(call => call.command)).toContain("google_play_query_subscriptions");
  expect(nativeCalls.find(call => call.command === "google_play_purchase")?.args?.basePlanId).toBe("annual");
  expect(cloud.billingCheckoutRequests).toHaveLength(0);
  expect(paddleRequests).toHaveLength(0);
});

test("Windows monthly and annual choices fail closed until the Paddle catalog is configured", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "android", "Paddle checkout is not offered on Android.");
  const cloud = await mockCloud(page, true);
  cloud.setPlanCatalogResponse([
    { code: "free", monthly_usd_cents: 0, cloud_bytes: 500_000_000, max_devices: 2, advanced_themes: false, advanced_stats: false },
    { code: "premium", monthly_usd_cents: 399, annual_usd_cents: 3499, cloud_bytes: 10_000_000_000, max_devices: null, advanced_themes: true, advanced_stats: true },
  ]);
  await page.goto("/"); await login(page);
  await page.locator('.nav-button[data-view="settings"]').click(); await page.locator("#settings-account-tab").click(); await page.locator(".plan-compare").click();
  await expect(page.locator(".plan-comparison-dialog .plan-card")).toHaveCount(2);
  await expect(page.locator(".plan-comparison-dialog")).not.toContainText("NaN");
  await expect(page.locator(".plan-card-featured .plan-price-choice")).toHaveCount(2);
  await expect(page.locator(".plan-card-featured .plan-price-choice").first()).toContainText("mes");
  await expect(page.locator(".plan-card-featured .plan-price-choice").first()).toContainText("US$3.99");
  await expect(page.locator(".plan-card-featured .plan-price-choice").first()).toBeEnabled();
  await expect(page.locator(".plan-card-featured .plan-price-choice").last()).toContainText("US$34.99");
  await expect(page.locator(".plan-card-featured .plan-price-choice").last()).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".plan-card-featured .plan-purchase-actions button")).toBeDisabled();
  await expect(page.locator(".plan-message")).toContainText("Paddle");
  cloud.setCheckoutAvailable(true);
  await page.locator(".plan-dialog .note-close").click();
  await page.locator(".plan-compare").click();
  await page.locator(".plan-card-featured .plan-price-choice").last().click();
  await expect(page.locator(".plan-card-featured .plan-price-choice").last()).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".plan-card-featured .plan-purchase-actions button")).toContainText("Anual");
  await page.evaluate(() => {
    Object.defineProperty(window, "open", {
      configurable: true,
      value: (url?: string | URL) => {
        (window as typeof window & { __checkoutUrl?: string }).__checkoutUrl = String(url ?? "");
        return window;
      },
    });
  });
  await page.locator(".plan-card-featured .plan-purchase-actions button").click();
  await expect.poll(() => cloud.billingCheckoutRequests.at(-1)?.billingPeriod).toBe("annual");
  await expect.poll(() => page.evaluate(() =>
    (window as typeof window & { __checkoutUrl?: string }).__checkoutUrl,
  )).toContain("https://autumnreader.lat/sandbox-checkout.html?_ptxn=txn_test");
  expect(cloud.billingCheckoutRequests.at(-1)).toEqual({ plan: "premium", billingPeriod: "annual" });
  await page.locator(".plan-card-featured .plan-price-choice").first().click();
  await page.locator(".plan-card-featured .plan-purchase-actions button").click();
  await expect.poll(() => cloud.billingCheckoutRequests.at(-1)?.billingPeriod).toBe("monthly");
  expect(cloud.billingCheckoutRequests.at(-1)).toEqual({ plan: "premium", billingPeriod: "monthly" });
});

test("desktop refreshes Paddle entitlements when returning from checkout", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "android", "Paddle checkout is not offered on Android.");
  const cloud = await mockCloud(page, true);
  cloud.setCheckoutAvailable(true);
  await page.goto("/"); await login(page);
  await page.locator('.nav-button[data-view="settings"]').click();
  await page.locator("#settings-account-tab").click();
  await expect(page.locator(".plan-name")).toHaveText("Gratis");
  await page.locator(".plan-compare").click();
  await page.evaluate(() => {
    Object.defineProperty(window, "open", { configurable: true, value: () => window });
  });
  await page.locator(".plan-card-featured .plan-purchase-actions button").click();
  await expect.poll(() => cloud.billingCheckoutRequests.length).toBe(1);

  // Paddle's signed webhook updates the server while the desktop app is in the browser.
  cloud.setPlan("premium");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));

  await expect(page.locator(".plan-name")).toHaveText("Autumn Pro");
  await expect(page.locator(".plan-storage")).toContainText("10 GB");
  await expect(page.locator(".plan-devices")).toContainText("Ilimitados");
});

test("desktop prices never fall back to the static catalog when Paddle pricing fails", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "android", "Paddle checkout is not offered on Android.");
  const cloud = await mockCloud(page, true);
  cloud.setCheckoutAvailable(true);
  cloud.setPaddlePricingAvailable(false);
  await page.goto("/"); await login(page);
  await page.locator('.nav-button[data-view="settings"]').click();
  await page.locator("#settings-account-tab").click();
  await page.locator(".plan-compare").click();

  const premium = page.locator('.plan-card[data-plan="premium"]');
  await expect(premium.locator(".plan-price-choice").first()).toContainText("Precio no disponible");
  await expect(premium.locator(".plan-price-choice").last()).toContainText("Precio no disponible");
  const displayedPrices = (await premium.locator(".plan-price-choice").allTextContents()).join(" ");
  expect(displayedPrices).not.toContain("3.99");
  expect(displayedPrices).not.toContain("34.99");
  await expect(premium.locator(".plan-purchase-actions button")).toBeDisabled();
});

test("the two-plan comparison fits every supported language in light and dark themes", async ({ browser }, testInfo) => {
  const android = testInfo.project.name === "android";
  const labels = {
    en: { free: "Free", monthly: "/month", annual: "/year", premium: "Autumn Pro", unavailable: "Price unavailable" },
    es: { free: "Gratis", monthly: "/mes", annual: "/año", premium: "Autumn Pro", unavailable: "Precio no disponible" },
    it: { free: "Gratuito", monthly: "/mese", annual: "/anno", premium: "Autumn Pro", unavailable: "Prezzo non disponibile" },
    fr: { free: "Gratuit", monthly: "/mois", annual: "/an", premium: "Autumn Pro", unavailable: "Prix indisponible" },
  };
  for (const [locale, expected] of Object.entries(labels)) {
    const context = await browser.newContext({
      viewport: android ? { width: 390, height: 844 } : { width: 1200, height: 800 },
      isMobile: android, hasTouch: android,
      ...(android ? { userAgent: "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36" } : {}),
    });
    try {
      await context.addInitScript(value => localStorage.setItem("autumn-language", value), locale);
      if (android) await context.addInitScript(() => {
        Object.defineProperty(window, "isTauri", { value: true, configurable: false });
        (window as typeof window & { __TAURI_INTERNALS__?: { invoke(command: string): Promise<unknown> } }).__TAURI_INTERNALS__ = {
          invoke: async command => {
            if (command === "google_play_query_subscriptions") return { available: true, offers: [
              { productId: "autumn_pro", basePlanId: "monthly", offerToken: "monthly", pricingPhases: [{ formattedPrice: "US$3.99", currencyCode: "USD", priceAmountMicros: 3_990_000, billingPeriod: "P1M" }] },
              { productId: "autumn_pro", basePlanId: "annual", offerToken: "annual", pricingPhases: [{ formattedPrice: "US$34.99", currencyCode: "USD", priceAmountMicros: 34_990_000, billingPeriod: "P1Y" }] },
            ] };
            if (command === "google_play_restore_purchases" || command === "google_play_query_purchases") return { available: true, purchases: [] };
            throw new Error(`unexpected native command: ${command}`);
          },
        };
      });
      const page = await context.newPage();
      const cloud = await mockCloud(page, true);
      await page.goto("/"); await login(page);
      await page.locator('.nav-button[data-view="settings"]').click();
      await page.locator("#settings-account-tab").click();
      await page.locator(".plan-compare").click();
      const dialog = page.locator(".plan-comparison-dialog");
      await expect(dialog.locator('[data-plan="free"] h3')).toHaveText(expected.free);
      await expect(dialog.locator('[data-plan="premium"] h3')).toHaveText(expected.premium);
      await expect(dialog.locator('[data-plan="premium"] .plan-price-choice').nth(0)).toContainText(expected.monthly);
      await expect(dialog.locator('[data-plan="premium"] .plan-price-choice').nth(1)).toContainText(expected.annual);
      await expect(dialog.locator('[data-plan="premium"] .plan-price-choice').nth(0)).toContainText("US$");
      await expect(dialog.locator(".plan-savings")).toContainText("27");
      const light = await dialog.evaluate(el => getComputedStyle(el).backgroundColor);
      const bounds = await dialog.boundingBox();
      expect(bounds).not.toBeNull();
      expect(bounds!.x).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`plans-${locale}-light.png`), fullPage: true });
      await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
      const dark = await dialog.evaluate(el => getComputedStyle(el).backgroundColor);
      expect(dark).not.toBe(light);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`plans-${locale}-dark.png`), fullPage: true });
      if (!android) {
        await dialog.locator(".note-close").click();
        cloud.setCheckoutAvailable(true);
        cloud.setPaddlePricingAvailable(false);
        await page.locator(".plan-compare").click();
        const unavailable = page.locator('[data-plan="premium"] .plan-price-choice');
        await expect(unavailable.nth(0)).toContainText(expected.unavailable);
        await expect(unavailable.nth(1)).toContainText(expected.unavailable);
        await expect(page.locator('[data-plan="premium"] .plan-purchase-actions button')).toBeDisabled();
        const unavailableBounds = await page.locator(".plan-comparison-dialog").boundingBox();
        expect(unavailableBounds).not.toBeNull();
        expect(unavailableBounds!.x + unavailableBounds!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
      }
    } finally { await context.close(); }
  }
});

test("a third Free installation can revoke an old device and then register", async ({ page }) => {
  await mockCloud(page, true);
  await page.goto("/"); await login(page);
  await page.locator('.nav-button[data-view="settings"]').click();
  await page.locator("#settings-account-tab").click();
  await expect(page.locator(".plan-devices")).toContainText("1 de 2");
  await page.evaluate(() => localStorage.setItem("autumn-installation-id", crypto.randomUUID()));
  await page.locator("#account-logout").click();
  await login(page);
  await page.locator('.nav-button[data-view="settings"]').click();
  await page.locator("#settings-account-tab").click();
  await expect(page.locator(".plan-devices")).toContainText("2 de 2");
  await page.evaluate(() => localStorage.setItem("autumn-installation-id", crypto.randomUUID()));
  await page.locator("#account-logout").click();
  await login(page,"a@example.org",false);
  await expect(page.locator(".devices-dialog")).toBeVisible();
  await expect(page.locator(".device-row")).toHaveCount(2);
  page.once("dialog", dialog => dialog.accept());
  await page.locator(".device-row button").first().click();
  await expect(page.locator(".device-limit-message")).toBeEmpty();
  await expect(page.locator(".device-row")).toHaveCount(2);
});

test("revoking a PC session blocks cloud access, signs it out, and cannot restore it after restart", async ({ page, browser }) => {
  const registry = mockDeviceRegistry();
  await mockCloud(page, true, undefined, registry);
  await page.goto("/"); await login(page);
  await page.locator("#file-input").setInputFiles({name:"Kept.epub",mimeType:"application/epub+zip",buffer:await epubFixture("kept","Kept locally")});
  await expect(page.locator("#reader-content .epub-frame iframe")).toBeVisible();
  await page.locator("#desktop-reader-back:visible, #back-button:visible").click();
  const phoneContext = await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  try {
    const phone = await phoneContext.newPage();
    await mockCloud(phone, true, undefined, registry);
    await phone.goto("/"); await login(phone);
    const revokePc = async () => {
      await phone.locator('.nav-button[data-view="settings"]').click();
      await phone.locator("#settings-account-tab").click();
      await phone.locator(".plan-manage-devices").click();
      await expect(phone.locator(".device-row")).toHaveCount(2);
      phone.once("dialog", dialog => dialog.accept());
      await phone.locator(".device-row button").first().click();
      await expect(phone.locator(".device-row")).toHaveCount(1);
      await phone.locator(".devices-dialog .note-close").click();
    };
    await revokePc();
    const status = await page.evaluate(async () => {
      const token = JSON.parse(localStorage.getItem("autumn-auth-staging-autumn-test")!).access_token as string;
      const response = await fetch("https://autumn-test.supabase.co/rest/v1/rpc/cloud_book_identities",{
        method:"POST",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:"{}",
      });
      return response.status;
    });
    expect(status).toBe(403);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(page.locator("#auth-entry")).toBeVisible();
    await page.reload();
    await expect(page.locator("#auth-entry")).toBeVisible();
    await login(page);
    await expect(page.locator("#library-list")).toContainText("Kept locally");
    await revokePc();
    await page.reload();
    await expect(page.locator("#auth-entry")).toBeVisible();
    await login(page);
    await expect(page.locator("#library-list")).toContainText("Kept locally");
  } finally { await phoneContext.close(); }
});

test("a downgraded account shows over-quota without removing its existing cloud books", async ({ page }) => {
  const cloud = await mockCloud(page, true);
  cloud.setQuota({used_books:68,used_bytes:2*500000000,max_bytes:500000000,active_pending_uploads:0,reserved_bytes:0});
  await page.goto("/"); await login(page);
  await page.locator('.nav-button[data-view="settings"]').click();
  await page.locator("#settings-account-tab").click();
  await expect(page.locator(".plan-warning")).toContainText("Superaste el límite de almacenamiento");
  await page.locator(".cloud-storage-manage").click();
  await expect(page.locator(".cloud-storage-dialog-usage")).toContainText("68 libros en la nube");
  await expect(page.locator(".plan-storage")).toContainText("1 GB de 500 MB");
});

test("the unified account card keeps its actions in all four languages", async ({ browser }) => {
  const labels = {
    en: ["Your plan", "Manage cloud storage"],
    es: ["Tu plan", "Administrar libros en la nube"],
    it: ["Il tuo piano", "Gestisci i libri nel cloud"],
    fr: ["Votre offre", "Gérer les livres dans le cloud"],
  };
  for (const [locale, [heading, manage]] of Object.entries(labels)) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    try {
      await context.addInitScript(value => localStorage.setItem("autumn-language", value), locale);
      const localized = await context.newPage();
      await mockCloud(localized, true);
      await localized.goto("/"); await login(localized);
      await localized.locator('.nav-button[data-view="settings"]').click();
      await localized.locator("#settings-account-tab").click();
      await expect(localized.locator(".plan-identity h3")).toHaveText(heading);
      await expect(localized.locator(".plan-feature .cloud-storage-manage")).toContainText(manage);
      await expect(localized.locator("#settings-sync")).toHaveCount(0);
      const card = await localized.locator(".plan-feature").boundingBox();
      expect(card).not.toBeNull();
      expect(card!.x).toBeGreaterThanOrEqual(0);
      expect(card!.x + card!.width).toBeLessThanOrEqual(390);
    } finally { await context.close(); }
  }
});

test("the sidebar collapse control uses one localized word while its accessible action follows state", async ({ browser }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Desktop-only control; mobile navigation does not expose the collapse button.");
  const labels = {
    en: ["Collapse", "Expand sidebar"],
    es: ["Contraer", "Expandir barra lateral"],
    it: ["Comprimi", "Espandi barra laterale"],
    fr: ["Réduire", "Développer la barre latérale"],
  } as const;
  for (const [locale, [collapse, expand]] of Object.entries(labels)) {
    const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
    try {
      await context.addInitScript(value => {
        localStorage.setItem("autumn-language", value);
        localStorage.setItem("autumn-sidebar-collapsed", "false");
      }, locale);
      const localized = await context.newPage();
      await mockCloud(localized, true);
      await localized.goto("/");
      await login(localized);
      const control = localized.locator("#sidebar-collapse");
      await expect(localized.locator(".shell")).toHaveClass(/sidebar-collapsed/);
      await expect(control).toHaveAttribute("aria-label", expand);
      await expect(control.locator("span")).toHaveText(collapse);
      await control.click();
      await expect(localized.locator(".shell")).not.toHaveClass(/sidebar-collapsed/);
      await expect(control).toHaveAttribute("aria-label", collapse);
      await expect(control.locator("span")).toHaveText(collapse);
    } finally { await context.close(); }
  }
});
