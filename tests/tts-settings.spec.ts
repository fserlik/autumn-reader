import { test, expect } from "@playwright/test";
import { mockCloud, login } from "./helpers/cloud";
import { localTtsTranslations } from "../src/i18n-local-tts";

test("TTS voices pane keeps its fixed frame while only the voice list scrolls", async ({ page }, testInfo) => {
  await mockCloud(page, true);
  await page.addInitScript(() => {
    if (!localStorage.getItem("autumn-language")) localStorage.setItem("autumn-language", "en");
    if (!localStorage.getItem("autumn-theme")) localStorage.setItem("autumn-theme", "dark");
  });
  await page.goto("/");
  await login(page);
  await page.locator('.nav-button[data-view="settings"]').click();
  await page.locator("#settings-tts-tab").click();
  if (testInfo.project.name === "desktop") await page.setViewportSize({ width: 1487, height: 1058 });
  await expect(page.locator("#settings-tts-panel")).toBeVisible();
  await expect(page.locator("#tts-voice-search")).toBeVisible();

  const frame = page.locator(".tts-voices-panel");
  const playback = page.locator(".tts-playback-panel");
  const initialHeight = (await frame.boundingBox())!.height;
  const playbackBounds = await playback.boundingBox();
  const playbackTop = playbackBounds!.y;
  const expectedEngineCards = testInfo.project.name === "android" ? 1 : 3;
  await expect(page.locator(".tts-engine-card")).toHaveCount(expectedEngineCards);
  for (const locale of ["en", "es", "it", "fr"] as const) {
    expect(localTtsTranslations[locale].ttsEngineSystemHelp).toBeTruthy();
    expect(localTtsTranslations[locale].ttsEngineSystemWindowsHelp).toBeTruthy();
    expect(localTtsTranslations[locale].ttsEnginePiperHelp).toBeTruthy();
    expect(localTtsTranslations[locale].ttsEngineKokoroHelp).toBeTruthy();
    expect(localTtsTranslations[locale].ttsVoiceLibrary).toBeTruthy();
    expect(localTtsTranslations[locale].ttsChooseVoiceHelp).toBeTruthy();
    expect(localTtsTranslations[locale].ttsPlaybackSettings).toBeTruthy();
  }

  for (const count of [0, 1, 5, 20, 100]) {
    await page.locator("#tts-voice-library").evaluate((root, total) => {
      if (total === 0) {
        const empty = document.createElement("p");
        empty.className = "tts-catalog-empty";
        empty.textContent = "No voices match your search or filters.";
        root.replaceChildren(empty);
        return;
      }
      root.replaceChildren(...Array.from({ length: total }, (_, index) => {
        const row = document.createElement("article");
        row.className = "tts-voice-entry";
        row.innerHTML = `<button class="tts-voice-preview" aria-label="Preview voice ${index + 1}"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor"><path d="m8 5 11 7-11 7V5z"/></svg></button><div class="tts-voice-identity"><h4>Voice ${index + 1}</h4><p>English · United States</p></div><div class="tts-voice-details"><span class="tts-voice-state is-installed">Installed</span></div><div class="tts-voice-actions"><button class="tts-voice-select" aria-pressed="${index === 0}"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor"><path d="m5 12 4 4 10-10"/></svg></button></div>`;
        return row;
      }));
    }, count);
    if (count === 0) await expect(page.locator(".tts-catalog-empty")).toBeVisible();
    expect((await frame.boundingBox())!.height).toBeCloseTo(initialHeight, 1);
    expect((await playback.boundingBox())!.height).toBeCloseTo(playbackBounds!.height, 1);
    const scroll = page.locator("#tts-voice-scroll");
    const dimensions = await scroll.evaluate(element => ({ client: element.clientHeight, full: element.scrollHeight }));
    expect(dimensions.full).toBeGreaterThanOrEqual(dimensions.client);
    if (count === 100) expect(dimensions.full).toBeGreaterThan(dimensions.client);
  }

  const header = page.locator(".tts-catalog-heading");
  const headerTop = (await header.boundingBox())!.y;
  await page.locator("#tts-voice-scroll").evaluate(element => { element.scrollTop = element.scrollHeight; });
  expect((await header.boundingBox())!.y).toBe(headerTop);
  expect((await playback.boundingBox())!.y).toBe(playbackTop);
  expect(await page.locator("#tts-voice-search").isVisible()).toBeTruthy();
  await page.locator("#tts-voice-scroll").evaluate(element => { element.scrollTop = 0; });
  await page.screenshot({ path: testInfo.outputPath("tts-settings-dark.png"), fullPage: true });
  await page.locator("#settings-interface-tab").click();
  await page.locator('[data-theme-choice="light"]').click();
  await page.locator("#settings-tts-tab").click();
  await expect(page.locator("#settings-tts-panel")).toHaveCSS("color", "rgb(48, 37, 33)");
  await page.screenshot({ path: testInfo.outputPath("tts-settings-light.png"), fullPage: true });

  for (const locale of ["es", "it", "fr"] as const) {
    await page.evaluate(value => localStorage.setItem("autumn-language", value), locale);
    await page.reload();
    await expect(page.locator(".shell")).toBeVisible();
    await page.locator('.nav-button[data-view="settings"]').click();
    await page.locator("#settings-tts-tab").click();
    await expect(page.locator("#tts-voices-title")).toHaveText(localTtsTranslations[locale].ttsVoiceLibrary);
    await expect(page.locator("#tts-voices-title + p")).toHaveText(localTtsTranslations[locale].ttsChooseVoiceHelp);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBeTruthy();
  }
});
