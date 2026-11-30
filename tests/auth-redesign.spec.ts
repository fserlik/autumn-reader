import { test, expect } from "@playwright/test";
import { mockCloud } from "./helpers/cloud";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("autumn-language", "es"));
});

test("approved auth layouts remain usable in both themes", async ({ page }, info) => {
  await mockCloud(page, true);
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-connectivity", "online");
  await expect(page.locator("#auth-welcome-actions")).toBeVisible();
  const capture = async (mode: string) => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const controls = page.locator("#auth-entry button:visible");
    expect(await controls.count()).toBeGreaterThan(0);
    for (const theme of ["light", "dark"] as const) {
      await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
      await page.mouse.move(0, 0);
      await page.waitForTimeout(220);
      await page.screenshot({ path: info.outputPath(`${mode}-${theme}.png`), fullPage: true });
      const colors = await page.locator("#auth-entry").evaluate(element => {
        const root = getComputedStyle(document.documentElement);
        return { background: getComputedStyle(element).backgroundColor, ink: root.getPropertyValue("--ink").trim() };
      });
      expect(colors.background).not.toBe("");
      expect(colors.ink).not.toBe("");
    }
  };
  await capture("welcome");
  await page.locator("#auth-start-offline").click();
  await expect(page.locator("#auth-offline-confirm")).toBeVisible();
  await capture("offline-dialog");
  await page.locator("#auth-offline-back").click();
  await page.locator("#auth-start-login").click();
  await expect(page.locator("#auth-heading")).toHaveText("Iniciar sesión");
  await expect(page.locator("#auth-google .auth-google-label")).toHaveText("Continuar con Google");
  await capture("login");
  await page.locator("#auth-register-tab").click();
  await expect(page.locator("#auth-username-label")).toBeVisible();
  await capture("register");
  await page.locator("#auth-login-tab").click();
  await page.locator("#auth-recover").click();
  await expect(page.locator("#auth-heading")).toHaveText("Recupera tu contraseña");
  await capture("recover");
  await page.locator("#auth-back").click();
  await page.locator("#auth-register-tab").click();
  await page.locator('#account-form [name="username"]').fill("autumn_user");
  await page.locator('#account-form [name="email"]').fill("a@example.org");
  await page.locator('#account-form [name="password"]').fill("test-password");
  await page.locator("#auth-submit").click();
  await expect(page.locator("#email-token-form")).toBeVisible();
  await capture("verify");
  await page.locator('#email-token-form [name="token"]').fill("123456");
  await page.locator('#email-token-form button[type="submit"]').click();
  await expect(page.locator("#auth-heading")).toHaveText("Correo verificado");
  await capture("done");
});

test("desktop auth panels keep the approved 1100 px container and 430 px form", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop");
  await mockCloud(page, true);
  await page.goto("/");
  const proportions = async () => {
    const sizes = await page.evaluate(() => {
      const width = (selector: string) => Math.round(document.querySelector(selector)!.getBoundingClientRect().width);
      return {
        container: width("#auth-entry"),
        form: width("#auth-entry .auth-card"),
        logo: width("#auth-entry .auth-brand img"),
      };
    });
    expect(sizes).toEqual({ container: 1100, form: 430, logo: 88 });
  };
  await proportions();
  await page.locator("#auth-start-login").click();
  await proportions();
  await expect(page.locator("#auth-submit")).toHaveCSS("min-height", "56px");
  await page.locator("#auth-register-tab").click();
  await proportions();
  await page.locator("#auth-login-tab").click();
  await page.locator("#auth-recover").click();
  await proportions();
  await page.locator("#auth-back").click();
  await page.locator("#auth-register-tab").click();
  await page.locator('#account-form [name="username"]').fill("autumn_user");
  await page.locator('#account-form [name="email"]').fill("a@example.org");
  await page.locator('#account-form [name="password"]').fill("test-password");
  await page.locator("#auth-submit").click();
  await expect(page.locator("#email-token-form")).toBeVisible();
  await proportions();
  await page.locator('#email-token-form [name="token"]').fill("123456");
  await page.locator('#email-token-form button[type="submit"]').click();
  await expect(page.locator("#auth-heading")).toHaveText("Correo verificado");
  await proportions();
});

test("desktop proportions adapt across supported languages and themes", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop");
  await mockCloud(page, true);
  for (const locale of ["en", "es", "it", "fr"]) {
    await page.addInitScript(value => localStorage.setItem("autumn-language", value), locale);
    await page.goto("/");
    await page.locator("#auth-start-login").click();
    for (const theme of ["light", "dark"] as const) {
      await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
      for (const width of [781, 960, 1200, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        const geometry = await page.evaluate(() => {
          const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
          const entry = box("#auth-entry");
          const brandArea = box("#auth-entry .auth-brand-area");
          const brand = box("#auth-entry .auth-brand");
          const content = box("#auth-entry .auth-content");
          const card = box("#auth-entry .auth-card");
          return {
            container: Math.round(entry.width),
            form: Math.round(card.width),
            brandFits: brand.left >= brandArea.left && brand.right <= brandArea.right,
            formFits: card.left >= content.left && card.right <= content.right,
            pageFits: document.documentElement.scrollWidth <= innerWidth,
          };
        });
        expect(geometry.container).toBe(Math.min(1100, width - 64));
        if (width >= 960) expect(geometry.form).toBe(width >= 1051 ? 430 : 400);
        else expect(geometry.form).toBeGreaterThanOrEqual(300);
        expect(geometry.brandFits, `${locale} ${theme} ${width}: logo`).toBe(true);
        expect(geometry.formFits, `${locale} ${theme} ${width}: form`).toBe(true);
        expect(geometry.pageFits, `${locale} ${theme} ${width}: page`).toBe(true);
      }
    }
  }
});

test("auth navigation and long translations fit compact Android viewports", async ({ page }, info) => {
  test.skip(info.project.name !== "android");
  await mockCloud(page, true);
  await page.goto("/");
  await page.locator("#auth-start-login").click();
  for (const viewport of [{ width: 390, height: 844 }, { width: 375, height: 667 }, { width: 667, height: 375 }]) {
    await page.setViewportSize(viewport);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.locator("#auth-submit").scrollIntoViewIfNeeded();
    await expect(page.locator("#auth-submit")).toBeInViewport();
  }
  await page.locator("#auth-submit").focus();
  expect(await page.evaluate(() => document.activeElement?.id)).toBe("auth-submit");
});

test("all supported languages fit welcome, sign in, registration and recovery", async ({ page }) => {
  await mockCloud(page, true);
  for (const locale of ["en", "es", "it", "fr"]) {
    await page.addInitScript(value => localStorage.setItem("autumn-language", value), locale);
    await page.goto("/");
    await expect(page.locator("#auth-welcome-actions")).toBeVisible();
    await expect(page.locator("#auth-start-offline")).toHaveText({ en: "Continue offline", es: "Continuar sin conexión", it: "Continua offline", fr: "Continuer hors ligne" }[locale]);
    const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await fits();
    await page.locator("#auth-start-login").click();
    await fits();
    await page.locator("#auth-register-tab").click();
    await fits();
    await page.locator("#auth-login-tab").click();
    await page.locator("#auth-recover").click();
    await fits();
  }
});

test("reduced motion leaves auth panels still", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mockCloud(page, true);
  await page.goto("/");
  await page.locator("#auth-start-login").click();
  expect(await page.locator(".auth-card").evaluate(element => element.getAnimations().length)).toBe(0);
  await page.locator("#auth-register-tab").click();
  expect(await page.locator(".auth-card").evaluate(element => element.getAnimations().length)).toBe(0);
});
