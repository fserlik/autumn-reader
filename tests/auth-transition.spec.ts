import { expect, test } from "@playwright/test";
import { mockCloud } from "./helpers/cloud";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("autumn-language", "es"));
  await mockCloud(page, true);
  await page.goto("/");
  await expect(page.locator("#auth-entry")).toHaveAttribute("data-mode", "welcome");
});

test("welcome and sign-in share one brand and reverse without a position jump", async ({ page }, info) => {
  const forward = await page.evaluate(() => {
    const logo = document.querySelector<HTMLImageElement>("#auth-entry .auth-brand img")!;
    const name = document.querySelector<HTMLElement>("#auth-brand-name")!;
    const rect = (element: Element) => element.getBoundingClientRect().toJSON();
    const before = { logo: rect(logo), name: rect(name) };
    document.querySelector<HTMLButtonElement>("#auth-start-login")!.click();
    const after = { logo: rect(logo), name: rect(name) };
    return {
      before, after,
      sameLogo: logo === document.querySelector("#auth-entry .auth-brand img"),
      logoDuration: logo.getAnimations()[0]?.effect?.getTiming().duration,
      nameDuration: name.getAnimations()[0]?.effect?.getTiming().duration,
    };
  });
  expect(forward.sameLogo).toBe(true);
  for (const part of ["logo", "name"] as const) {
    expect(Math.abs(forward.before[part].x - forward.after[part].x)).toBeLessThan(0.5);
    expect(Math.abs(forward.before[part].y - forward.after[part].y)).toBeLessThan(0.5);
  }
  expect(forward.logoDuration).toBe(info.project.name === "android" ? 420 : 480);
  expect(forward.nameDuration).toBe(info.project.name === "android" ? 420 : 560);

  await page.waitForTimeout(160);
  const reverse = await page.evaluate(() => {
    const logo = document.querySelector<HTMLImageElement>("#auth-entry .auth-brand img")!;
    const name = document.querySelector<HTMLElement>("#auth-brand-name")!;
    const before = [logo.getBoundingClientRect(), name.getBoundingClientRect()];
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    const after = [logo.getBoundingClientRect(), name.getBoundingClientRect()];
    return {
      mode: document.querySelector<HTMLElement>("#auth-entry")!.dataset.mode,
      delta: before.map((rect, index) => Math.max(
        Math.abs(rect.x - after[index].x), Math.abs(rect.y - after[index].y),
      )),
    };
  });
  expect(reverse.mode).toBe("welcome");
  expect(Math.max(...reverse.delta)).toBeLessThan(0.5);
  await page.waitForTimeout(650);
  await expect(page.locator("#auth-welcome-actions")).toBeVisible();
  await expect(page.locator(".auth-content")).toHaveCSS("visibility", "hidden");
  await page.locator("#auth-start-login").click();
  await page.waitForTimeout(650);
  await page.locator(".auth-brand").click();
  await expect(page.locator("#auth-entry")).toHaveAttribute("data-mode", "welcome");
});

test("rapid reversal settles on the requested screen", async ({ page }) => {
  await page.evaluate(() => {
    for (let index = 0; index < 8; index++) {
      document.querySelector<HTMLButtonElement>("#auth-start-login")!.click();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    }
    document.querySelector<HTMLButtonElement>("#auth-start-login")!.click();
  });
  await expect(page.locator("#auth-entry")).toHaveAttribute("data-mode", "login");
  await page.waitForTimeout(320);
  await page.evaluate(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  await page.waitForTimeout(80);
  const opacityJump = await page.evaluate(() => {
    const heading = document.querySelector<HTMLElement>("#auth-heading")!;
    const before = Number(getComputedStyle(heading).opacity);
    document.querySelector<HTMLButtonElement>("#auth-start-login")!.click();
    return Math.abs(before - Number(getComputedStyle(heading).opacity));
  });
  expect(opacityJump).toBeLessThan(0.02);
  await page.waitForTimeout(700);
  await expect(page.locator("#auth-heading")).toBeVisible();
  expect(await page.locator("#auth-entry").evaluate(element => element.getAnimations({ subtree: true }).length)).toBe(0);
});

test("reduced motion skips brand movement", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  await expect(page.locator("#auth-entry")).toHaveAttribute("data-mode", "welcome");
  const animations = await page.evaluate(() => {
    document.querySelector<HTMLButtonElement>("#auth-start-login")!.click();
    const logo = document.querySelector<HTMLImageElement>("#auth-entry .auth-brand img")!;
    const name = document.querySelector<HTMLElement>("#auth-brand-name")!;
    return logo.getAnimations().length + name.getAnimations().length;
  });
  expect(animations).toBe(0);
});
