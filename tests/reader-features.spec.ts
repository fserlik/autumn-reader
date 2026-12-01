import { test, expect, type Page } from "@playwright/test";
import { mockCloud, login, epubFixture, multiChapterFixture, setTestOffline } from "./helpers/cloud";
import { samplePdf } from "./helpers/pdf";
import { clickReaderOption, selectReaderOption } from "./helpers/reader-options";
test.beforeEach(async ({page}) => { await page.addInitScript(() => localStorage.setItem("autumn-language", "es")); });
test.afterEach(async ({page}) => { await page.unrouteAll({behavior:"wait"}); });

async function mockDeviceSpeech(page: Page): Promise<void> {
  await page.addInitScript(() => {
    class MockUtterance {
      text: string; lang = ""; rate = 1; voice: SpeechSynthesisVoice | null = null;
      onend: (() => void) | null = null; onerror: (() => void) | null = null;
      onboundary: ((event: {charIndex:number;charLength:number;name:string}) => void) | null = null;
      constructor(text: string) { this.text = text; }
    }
    const voices = [
      { voiceURI: "local-es", name: "Lucía local", lang: "es-ES", localService: true, default: true },
      { voiceURI: "local-en", name: "Autumn English", lang: "en-US", localService: true, default: false },
    ] as SpeechSynthesisVoice[];
    const state = { speaking: false, paused: false, calls: [] as {text:string;rate:number;voice:string|null}[], utterances: [] as MockUtterance[] };
    const synthesis = new EventTarget();
    Object.defineProperties(synthesis, {
      speaking: { get: () => state.speaking }, paused: { get: () => state.paused },
      getVoices: { value: () => voices },
      speak: { value: (utterance: MockUtterance) => {
        state.speaking = true; state.paused = false;
        state.calls.push({ text: utterance.text, rate: utterance.rate, voice: utterance.voice?.voiceURI ?? null });
        state.utterances.push(utterance);
      } },
      cancel: { value: () => { state.speaking = false; state.paused = false; } },
      pause: { value: () => { state.paused = true; } },
      resume: { value: () => { state.paused = false; } },
    });
    Object.defineProperty(window, "SpeechSynthesisUtterance", { configurable: true, value: MockUtterance });
    Object.defineProperty(window, "speechSynthesis", { configurable: true, value: synthesis });
    Object.defineProperty(window, "__ttsMock", { value: state });
  });
}

async function epubSpeechHighlight(page: Page): Promise<string> {
  return page.frameLocator("#reader-content .epub-frame iframe").locator("body").evaluate(() => {
    const registry = (CSS as typeof CSS & {highlights?: {get(name:string): Iterable<Range> | undefined}}).highlights;
    return [...(registry?.get("autumn-tts-current") ?? [])].map(range => range.toString()).join(" ");
  });
}

async function pageSpeechHighlight(page: Page): Promise<string> {
  return page.evaluate(() => {
    const registry = (CSS as typeof CSS & {highlights?: {get(name:string): Iterable<Range> | undefined}}).highlights;
    return [...(registry?.get("autumn-tts-current") ?? [])].map(range => range.toString()).join(" ");
  });
}

async function firstVisibleEpubPassage(page: Page): Promise<string> {
  return page.frameLocator("#reader-content .epub-frame iframe").locator("body").evaluate(() => {
    const frame = window.frameElement as HTMLElement | null;
    const frameRect = frame?.getBoundingClientRect();
    const clipRect = frame?.closest<HTMLElement>("#reader-content .epub-frame")?.getBoundingClientRect();
    const scaleX = frameRect?.width ? innerWidth / frameRect.width : 1;
    const scaleY = frameRect?.height ? innerHeight / frameRect.height : 1;
    const bounds = frameRect && clipRect ? {
      left: Math.max(0, clipRect.left - frameRect.left) * scaleX,
      top: Math.max(0, clipRect.top - frameRect.top) * scaleY,
      right: Math.min(frameRect.width, clipRect.right - frameRect.left) * scaleX,
      bottom: Math.min(frameRect.height, clipRect.bottom - frameRect.top) * scaleY,
    } : { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    const visible = (rect: DOMRect) => rect.right > bounds.left + 1 && rect.left < bounds.right - 1
      && rect.bottom > bounds.top + 1 && rect.top < bounds.bottom - 1;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let current = walker.nextNode(); current; current = walker.nextNode()) {
      const node = current as Text;
      if (!node.data.trim() || node.parentElement?.closest("script,style,noscript,[hidden],[aria-hidden='true']")) continue;
      const range = document.createRange();
      for (let offset = 0; offset < node.data.length; offset += 1) {
        if (/\s/u.test(node.data[offset])) continue;
        range.setStart(node, offset); range.setEnd(node, offset + 1);
        if (!visible(range.getBoundingClientRect())) continue;
        let end = offset;
        while (end < node.data.length && end - offset < 54) end += 1;
        return node.data.slice(offset, end).replace(/\s+/g, " ").trim();
      }
    }
    return "";
  });
}

test("TTS catalogs local voices, keeps book controls in the reader, and plays offline", async ({page,context}, info) => {
  await mockDeviceSpeech(page);
  const cloud = await mockCloud(page, true); cloud.setPlan("premium");
  await page.goto("/"); await login(page);
  if (info.project.name === "android") await page.setViewportSize({ width: 375, height: 667 });
  await page.locator('.nav-button[data-view="settings"]').click();
  await page.locator("#settings-tts-tab").click();
  await expect(page.locator("#tts-engine-manager .tts-engine-card")).toHaveCount(info.project.name === "android" ? 1 : 3);
  await expect(page.locator('#tts-engine-manager [data-engine="system"]')).toBeEnabled();
  await expect(page.locator('#tts-engine-manager [data-tts-action="install-package"]')).toHaveCount(0);
  await expect(page.locator('#tts-voice-library .tts-voice-entry[data-engine="system"]')).toHaveCount(2);
  await expect(page.locator('#tts-voice-library .tts-voice-entry[data-engine="piper"], #tts-voice-library .tts-voice-entry[data-engine="kokoro"]')).toHaveCount(0);
  await expect(page.locator('#tts-voice-catalog')).toHaveCount(0);
  await expect(page.locator('[data-tts-action="install"], [data-tts-action="cancel"]')).toHaveCount(0);
  await expect(page.locator('[data-tts-action="preview"]')).toHaveCount(2);
  await expect(page.locator("#settings-tts-panel #tts-rate-reader")).toHaveCount(0);
  await page.locator('button[data-tts-action="default"][data-voice-id="local-es"]').click();
  await page.screenshot({ path: info.outputPath("tts-settings.png"), fullPage: true });
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  await page.screenshot({ path: info.outputPath("tts-settings-dark.png"), fullPage: true });
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await page.locator("#tts-import-dialog").evaluate((dialog: HTMLDialogElement) => dialog.showModal());
  await expect(page.locator("#tts-import-pick")).toBeVisible();
  await expect(page.locator("#tts-import-fields")).toBeHidden();
  await expect(page.locator("#tts-import-speaker")).toHaveCount(0);
  await expect(page.locator("#tts-import-submit")).toBeVisible();
  await page.screenshot({ path: info.outputPath("tts-import-dialog.png") });
  await page.locator("#tts-import-dialog").evaluate((dialog: HTMLDialogElement) => dialog.close());
  expect(await page.evaluate(() => {
    const value = localStorage.getItem("autumn-tts-preferences-v2");
    const mock = (window as unknown as {__ttsMock:{calls:{rate:number;voice:string|null}[]}}).__ttsMock;
    return { saved: value && JSON.parse(value), previewCalls: mock.calls.length };
  })).toMatchObject({ saved: { engine: "system", voices: { system: "local-es" } }, previewCalls: 0 });

  await page.locator("#file-input").setInputFiles({name:"Narración.epub",mimeType:"application/epub+zip",buffer:await epubFixture("narration", "Narración")});
  await expect(page.locator("#reader-content .epub-frame iframe")).toBeVisible();
  const speechEntry = page.locator(info.project.name === "desktop" ? "#reader-tts-tab" : "#speech-toggle");
  await expect(speechEntry).toBeVisible();
  await speechEntry.click();
  await expect(page.locator("#tts-active-voice")).toContainText("Lucía local");
  await expect(page.locator('#tts-reader-voice option:not([value^="cloud:"])')).toHaveCount(2);
  await expect(page.locator('#tts-reader-voice option[value^="cloud:"]')).toHaveCount(0);
  await expect(page.locator("#speech-panel [data-tts-engine], #speech-panel [data-tts-action]")).toHaveCount(0);
  await page.locator("#tts-rate-reader").fill("1.3");
  await page.locator("#tts-rate-reader").dispatchEvent("change");
  await page.locator("#tts-pitch-reader").fill("1.2");
  await page.locator("#tts-pitch-reader").dispatchEvent("change");
  if (info.project.name === "desktop") {
    const sidebar = (await page.locator("#reader-sidebar").boundingBox())!;
    const rate = (await page.locator("#tts-rate-reader-value").boundingBox())!;
    expect(rate.x + rate.width).toBeLessThanOrEqual(sidebar.x + sidebar.width + 1);
  }
  await page.screenshot({ path: info.outputPath("tts-player.png") });
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  await page.screenshot({ path: info.outputPath("tts-player-dark.png") });
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  expect(await page.evaluate(() => Object.entries(localStorage).find(([key]) => key.startsWith("autumn-tts-book:"))?.[1] ?? "")).toContain('"rate":1.3');
  await setTestOffline(page,true);
  await page.locator("#tts-play-pause").click();
  await expect(page.locator("#tts-player-status")).toHaveText("Leyendo esta página");
  await expect.poll(() => page.evaluate(() => (window as unknown as {__ttsMock:{calls:unknown[]}}).__ttsMock.calls.length)).toBeGreaterThan(0);
  await expect.poll(() => epubSpeechHighlight(page)).toBe("Cloud");
  await page.evaluate(() => {
    const mock = (window as unknown as {__ttsMock:{utterances:{onboundary:((event:{charIndex:number;charLength:number;name:string})=>void)|null}[]}}).__ttsMock;
    mock.utterances.at(-1)?.onboundary?.({ charIndex: 6, charLength: 7, name: "word" });
  });
  await expect.poll(() => epubSpeechHighlight(page)).toBe("chapter");
  await page.locator("#tts-play-pause").click();
  await expect(page.locator("#tts-player-status")).toHaveText("Lectura en pausa");
  expect(await page.evaluate(() => (window as unknown as {__ttsMock:{paused:boolean}}).__ttsMock.paused)).toBe(true);
  await expect.poll(() => epubSpeechHighlight(page)).toBe("chapter");
  await page.screenshot({ path: info.outputPath("tts-paused-highlight.png") });
  if (info.project.name === "desktop") {
    await page.evaluate(() => document.querySelector<HTMLButtonElement>('[data-book-theme="dark"]')!.click());
    await expect(page.locator("#view-reader")).toHaveAttribute("data-book-theme", "dark");
    await page.screenshot({ path: info.outputPath("tts-paused-highlight-dark.png") });
    await page.evaluate(() => document.querySelector<HTMLButtonElement>('[data-book-theme="light"]')!.click());
  }
  await page.locator("#tts-play-pause").click();
  await expect(page.locator("#tts-player-status")).toHaveText("Leyendo esta página");
  expect(await page.evaluate(() => (window as unknown as {__ttsMock:{paused:boolean}}).__ttsMock.paused)).toBe(false);
  await expect(page.locator("#tts-next")).toBeEnabled();
  const beforeNext = await page.evaluate(() => (window as unknown as {__ttsMock:{calls:unknown[]}}).__ttsMock.calls.length);
  await page.locator("#tts-next").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as {__ttsMock:{calls:unknown[]}}).__ttsMock.calls.length)).toBeGreaterThan(beforeNext);
  await expect.poll(() => epubSpeechHighlight(page)).not.toBe("");
  await page.locator("#tts-stop").click();
  await expect.poll(() => epubSpeechHighlight(page)).toBe("");
  if (info.project.name === "android") {
    await page.setViewportSize({ width: 667, height: 375 });
    await expect(page.locator("#speech-panel")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath("tts-player-landscape.png") });
  }
});

test("voice import dialog remains usable on an Android landscape viewport", async ({page}, info) => {
  test.skip(info.project.name !== "android");
  await mockDeviceSpeech(page);
  await mockCloud(page, true);
  await page.setViewportSize({ width: 667, height: 375 });
  await page.goto("/"); await login(page);
  await page.locator('.nav-button[data-view="settings"]').click();
  await page.locator("#settings-tts-tab").click();
  await page.locator("#tts-import-dialog").evaluate((dialog: HTMLDialogElement) => dialog.showModal());
  await expect(page.locator("#tts-import-submit")).toBeVisible();
  await expect(page.locator("#tts-import-cancel")).toBeVisible();
  expect(await page.locator("#tts-import-dialog").evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath("tts-import-dialog-landscape.png") });
});

test("Free plan shows the same local reader controls without premium speech", async ({page}, info) => {
  await mockDeviceSpeech(page);
  await mockCloud(page, true);
  await page.goto("/");
  await login(page);
  if (info.project.name === "android") await page.setViewportSize({ width: 375, height: 667 });
  await page.locator("#file-input").setInputFiles({
    name: "Lectura.epub",
    mimeType: "application/epub+zip",
    buffer: await epubFixture("free-speech", "Lectura"),
  });
  await expect(page.locator("#reader-content .epub-frame iframe")).toBeVisible();
  const speechEntry = page.locator(info.project.name === "desktop" ? "#reader-tts-tab" : "#speech-toggle");
  await expect(speechEntry).toBeVisible();
  await speechEntry.click();
  await expect(page.locator("#speech-panel .tts-engine-choice")).toHaveCount(0);
  await expect(page.locator("#tts-engine-premium, #tts-premium-options")).toHaveCount(0);
  await expect(page.locator("#tts-reader-voice")).toBeVisible();
  await expect(page.locator("#tts-active-voice")).toContainText(/^Voz:/);
  await expect(page.locator("#tts-active-voice")).not.toContainText(/premium/i);
  await page.screenshot({ path: info.outputPath("tts-free-plan.png") });
  if (info.project.name === "desktop") {
    await page.evaluate(() => document.documentElement.classList.add("windows-desktop"));
    await expect(page.locator("#app-titlebar")).toBeVisible();
    await expect(page.locator("#app-titlebar")).toHaveCSS("height", "34px");
    await expect(page.locator(".app-window-control")).toHaveCount(3);
    const viewport = page.viewportSize()!;
    const sidebarTabs = (await page.locator(".reader-sidebar-tabs").boundingBox())!;
    const readerBottom = (await page.locator(".reader-bottom").boundingBox())!;
    expect(sidebarTabs.y + sidebarTabs.height).toBeLessThanOrEqual(viewport.height + 1);
    expect(readerBottom.y + readerBottom.height).toBeLessThanOrEqual(viewport.height + 1);
    await expect(page.locator("#reader-contents-tab")).toBeInViewport();
    await expect(page.locator("#reader-notes-tab")).toBeInViewport();
    await page.screenshot({ path: info.outputPath("tts-free-windows-frame.png") });
    await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
    await page.screenshot({ path: info.outputPath("tts-free-windows-frame-dark.png") });
  }
});

test("TTS highlight marks and retains the current PDF passage while paused", async ({page}, info) => {
  await mockDeviceSpeech(page);
  await mockCloud(page, true);
  await page.goto("/");
  await login(page);
  if (info.project.name === "android") await page.setViewportSize({ width: 375, height: 667 });
  await page.locator("#file-input").setInputFiles({ name: "Narrated.pdf", mimeType: "application/pdf", buffer: samplePdf() });
  await expect(page.locator(".pdf-reading-text")).toBeVisible();
  await page.locator(info.project.name === "desktop" ? "#reader-tts-tab" : "#speech-toggle").click();
  await page.locator("#tts-play-pause").click();
  await expect.poll(() => pageSpeechHighlight(page)).toBe("Chapter");
  await page.evaluate(() => {
    const mock = (window as unknown as {__ttsMock:{utterances:{onboundary:((event:{charIndex:number;charLength:number;name:string})=>void)|null}[]}}).__ttsMock;
    mock.utterances.at(-1)?.onboundary?.({ charIndex: 10, charLength: 4, name: "word" });
  });
  await expect.poll(() => pageSpeechHighlight(page)).toBe("Line");
  const playingHighlight = await pageSpeechHighlight(page);
  await page.locator("#tts-play-pause").click();
  await expect.poll(() => pageSpeechHighlight(page)).toBe(playingHighlight);
  await page.screenshot({ path: info.outputPath("tts-pdf-paused-highlight.png") });
  await page.locator("#tts-stop").click();
  await expect.poll(() => pageSpeechHighlight(page)).toBe("");
});

test("PDF TTS reads extracted text in original mode and resumes the selected provider", async ({page}, info) => {
  await mockDeviceSpeech(page);
  await mockCloud(page, true);
  await page.goto("/");
  await login(page);
  if (info.project.name === "android") await page.setViewportSize({ width: 375, height: 667 });
  await page.locator("#file-input").setInputFiles({ name: "Narrated original.pdf", mimeType: "application/pdf", buffer: samplePdf() });
  await expect(page.locator(".pdf-reading-text")).toBeVisible();
  await selectReaderOption(page, "#pdf-reading-mode", "original");
  await expect(page.locator(".pdf-text-layer span").first()).toBeAttached();
  await page.locator(info.project.name === "desktop" ? "#reader-tts-tab" : "#speech-toggle").click();
  await expect(page.locator("#tts-passage")).toContainText("Chapter 1");
  await page.locator("#tts-play-pause").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as {__ttsMock:{calls:{text:string}[]}}).__ttsMock.calls.at(-1)?.text ?? "")).toContain("Chapter 1");
  await page.locator("#tts-play-pause").click();
  expect(await page.evaluate(() => (window as unknown as {__ttsMock:{paused:boolean}}).__ttsMock.paused)).toBe(true);
  await page.locator("#tts-play-pause").click();
  expect(await page.evaluate(() => (window as unknown as {__ttsMock:{paused:boolean}}).__ttsMock.paused)).toBe(false);
  await expect(page.locator("#tts-play-pause")).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: info.outputPath("tts-pdf-original-source.png") });
});

test("EPUB TTS starts at the first text visible on the current reading page", async ({page}, info) => {
  await mockDeviceSpeech(page);
  await mockCloud(page, true);
  await page.addInitScript(()=>localStorage.setItem("autumn-page-turn-animation","off"));
  await page.goto("/");
  await login(page);
  if (info.project.name === "android") await page.setViewportSize({ width: 375, height: 667 });
  await page.locator("#file-input").setInputFiles({ name: "Visible.epub", mimeType: "application/epub+zip", buffer: await epubFixture("visible", "Visible") });
  await expect(page.locator("#reader-content .epub-frame iframe")).toBeVisible();
  const nextPage = page.locator("#next-button");
  for (let turn = 0; turn < 2; turn += 1) {
    await expect(nextPage).toBeEnabled();
    const before = await saved(page);
    await nextPage.click();
    await expect.poll(async () => (await saved(page)).cfi, { timeout: 10000 }).not.toBe(before.cfi);
    await expect(nextPage).toBeEnabled();
  }
  await page.locator(info.project.name === "desktop" ? "#reader-tts-tab" : "#speech-toggle").click();
  const expected = await firstVisibleEpubPassage(page);
  expect(expected.length).toBeGreaterThan(12);
  await page.locator("#tts-play-pause").click();
  await expect.poll(() => page.evaluate(() => {
    const mock = (window as unknown as {__ttsMock:{calls:{text:string}[]}}).__ttsMock;
    return mock.calls.at(-1)?.text ?? "";
  })).not.toBe("");
  const spoken = await page.evaluate(() => {
    const mock = (window as unknown as {__ttsMock:{calls:{text:string}[]}}).__ttsMock;
    return mock.calls.at(-1)?.text ?? "";
  });
  expect(spoken.startsWith(expected)).toBe(true);
  expect(spoken).not.toContain("Cloud chapter");
});

test("PDF adaptable uses an editorial reading inset instead of spanning the canvas", async ({page}, info) => {
  await mockCloud(page, true);
  await page.goto("/");
  await login(page);
  if (info.project.name === "android") await page.setViewportSize({ width: 375, height: 667 });
  await page.locator("#file-input").setInputFiles({ name: "Editorial.pdf", mimeType: "application/pdf", buffer: samplePdf() });
  await expect(page.locator(".pdf-reading-text")).toBeVisible();
  const surface = (await page.locator("#reading-surface").boundingBox())!;
  const sheet = (await page.locator(".pdf-reading-sheet").boundingBox())!;
  const viewport = (await page.locator(".pdf-reading-viewport").boundingBox())!;
  expect(sheet.x).toBeGreaterThan(surface.x);
  expect(sheet.width).toBeLessThan(surface.width);
  expect(viewport.x - surface.x).toBeGreaterThan(info.project.name === "android" ? 20 : 70);
  expect(viewport.y - surface.y).toBeGreaterThan(info.project.name === "android" ? 15 : 40);
  await page.screenshot({ path: info.outputPath("pdf-editorial-reflow.png") });
});
async function saved(page: Page) {
  return page.evaluate(() => new Promise<{page:number;cfi:string|null;pdfTextOffset:number;percentage:number}>(resolve => {
    const request = indexedDB.open("autumn-reader"); request.onsuccess = () => {
      const db=request.result,tx=db.transaction("books"),all=tx.objectStore("books").getAll();
      all.onsuccess=()=>resolve(all.result.find((b:{deletedAt?:number})=>!b.deletedAt));tx.oncomplete=()=>db.close();
    };
  }));
}
test("folder tiles contain books offline, support moving out, survive reload, and deleting one preserves its library",async({page,context},info)=>{
  await mockCloud(page,true);await page.goto("/");await login(page);
  await setTestOffline(page,true);
  await page.locator("#file-input").setInputFiles({name:"Philosophy.epub",mimeType:"application/epub+zip",buffer:await epubFixture("philosophy", "Philosophy")});
  await expect(page.locator("#reader-content .epub-frame iframe")).toBeVisible();await page.locator("#desktop-reader-back:visible, #back-button:visible").click();
  await page.locator('.nav-button[data-view="library"]').click();
  await page.locator("#folder-new").click();await page.locator("#folder-name").fill("Filosofía");await page.locator('#folder-form [type="submit"]').click();
  const tile=page.locator(".folder-tile");
  await expect(tile).toHaveCount(1);await expect(page.locator("#folder-filter")).toHaveCount(0);
  const id=await tile.getAttribute("data-folder-id");
  await expect(tile.locator(".folder-title")).toHaveText("Filosofía");
  await expect(tile.locator(".folder-count")).toHaveText("0 libros");
  await page.locator(".book-folder").selectOption(id!);
  await expect(page.locator("#library-list .book-title")).toHaveCount(0);
  await expect(tile.locator(".folder-count")).toHaveText("1 libro");
  await page.locator("#library-search").fill("Philosophy");await expect(page.locator("#library-list .book-title")).toHaveCount(1);
  await page.locator("#library-search").fill("");await expect(page.locator("#library-list .book-title")).toHaveCount(0);
  await tile.click();await expect(page.locator("#library-list .book-title")).toHaveCount(1);
  await expect(page.locator("#folder-books-heading")).toContainText("Filosofía");
  await expect(page.locator("#folder-back")).toBeVisible();
  await page.locator("#library-grid-button").click();
  await expect(page.locator("#folder-actions summary")).toBeVisible();
  await page.screenshot({ path: info.outputPath(`folder-grid-${info.project.name}-light.png`) });
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  await page.screenshot({ path: info.outputPath(`folder-grid-${info.project.name}-dark.png`) });
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await page.locator("#folder-actions summary").click();
  await expect(page.locator("#folder-rename")).toBeVisible();
  await page.screenshot({ path: info.outputPath(`folder-actions-${info.project.name}.png`) });
  await page.locator("#folder-actions summary").press("Escape");
  await expect(page.locator("#folder-rename")).toBeHidden();
  await page.locator("#library-list-button").click();
  await page.screenshot({ path: info.outputPath(`folder-list-${info.project.name}.png`) });
  expect(await page.locator("#view-library").evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBeTruthy();
  await page.locator(".book-folder").selectOption("");await expect(page.locator("#library-list .book-title")).toHaveCount(0);
  await expect(page.locator("#library-list")).toContainText("Esta carpeta está vacía");
  await page.locator("#folder-back").click();await expect(page.locator("#library-list .book-title")).toHaveCount(1);
  await page.locator(".book-folder").selectOption(id!);await expect(tile.locator(".folder-count")).toHaveText("1 libro");await tile.click();
  await page.locator("#folder-actions summary").click();await page.locator("#folder-rename").click();await page.locator("#folder-name").fill("Universidad");await page.locator('#folder-form [type="submit"]').click();
  await expect(page.locator("#folder-books-heading")).toContainText("Universidad");
  await page.reload();await page.locator('.nav-button[data-view="library"]').click();
  await expect(page.locator("#library-list .book-title")).toHaveCount(0);
  await expect(tile.locator(".folder-title")).toHaveText("Universidad");
  await page.screenshot({path:info.outputPath("folder-root.png")});await tile.click();
  await expect(page.locator("#library-list .book-title")).toHaveCount(1);
  await page.locator("#folder-actions summary").click();await page.locator("#folder-delete").click();await page.locator("#confirm-accept").click();
  await expect(tile).toHaveCount(0);await expect(page.locator("#library-list .book-title")).toHaveCount(1);
  await page.locator("#library-list .book-title").click();await expect(page.locator("#reader-content .epub-frame iframe")).toBeVisible();
});
test("EPUB search supports a phrase and history without overwriting offline reading CFI",async({page,context})=>{
  await mockCloud(page,true);await page.goto("/");await login(page);
  await page.locator("#file-input").setInputFiles({name:"Search.epub",mimeType:"application/epub+zip",buffer:await epubFixture()});
  await expect(page.locator("#reader-content .epub-frame iframe")).toBeVisible();await setTestOffline(page,true);
  const start=await saved(page);await page.locator("#next-button").click();await expect.poll(async()=>(await saved(page)).cfi).not.toBe(start.cfi);
  const first=await saved(page);await page.locator("#next-button").click();await expect.poll(async()=>(await saved(page)).cfi).not.toBe(first.cfi);
  const anchor=await saved(page);await clickReaderOption(page, "#book-search-button");await page.locator("#book-search-input").fill("PARAGRAPH 0: autumn reading");
  await expect(page.locator("#book-search-status")).toHaveText("1 resultados");await expect(page.locator("#reading-return")).toBeVisible();
  expect((await saved(page)).cfi).toBe(anchor.cfi);
  await page.locator("#book-search-input").fill("AUTUMN reading");await expect(page.locator("#book-search-status")).toHaveText("60 resultados");
  await page.locator("#search-next").click();await expect(page.locator("#search-index")).toHaveText("2 de 60");
  await page.locator("#search-previous").click();await expect(page.locator("#search-index")).toHaveText("1 de 60");
  await page.locator("#book-search-close").click();await page.locator("#reading-return").click();await expect(page.locator("#reader-history")).toBeHidden();
  expect((await saved(page)).cfi).toBe(anchor.cfi);
});
test("PDF search can return to or adopt its temporary position without losing reading progress",async({page},info)=>{
  await mockCloud(page,true);await page.goto("/");await login(page);
  await page.locator("#file-input").setInputFiles({name:"Search.pdf",mimeType:"application/pdf",buffer:samplePdf()});
  await expect(page.locator(".pdf-reading-text")).toBeVisible();await selectReaderOption(page, "#pdf-reading-mode", "original");
  await page.locator("#next-button").click();await expect(page.locator("#position-label")).toContainText("2");
  await expect.poll(async()=>(await saved(page)).page).toBe(2);
  await clickReaderOption(page, "#book-search-button");await page.locator("#book-search-input").fill("CHAPTER 1");
  await expect(page.locator("#book-search-status")).toHaveText("1 resultados");await expect(page.locator("#reading-return")).toHaveText("← Volver a página 2");
  expect((await saved(page)).page).toBe(2);
  await page.locator("#reading-return").click();await expect(page.locator("#position-label")).toContainText("2");
  expect((await saved(page)).page).toBe(2);
  await page.locator("#search-next").click();await expect(page.locator("#position-label")).toContainText("1");
  await expect(page.locator("#reading-adopt")).toBeVisible();await page.locator("#reading-adopt").click();
  await expect(page.locator("#reader-history")).toBeHidden();await expect.poll(async()=>(await saved(page)).page).toBe(1);
  await page.locator("#book-search-close").click();
  await page.locator(info.project.name==="desktop"?"#desktop-reader-back":"#back-button").click();await page.locator("#library-list .book-title").click();await expect(page.locator("#position-label")).toContainText("1");
});
test("spacing persists in PDF reflow and EPUB, while the original PDF canvas stays unchanged",async({page},info)=>{
  await mockCloud(page,true);await page.goto("/");await login(page);
  await page.locator('.nav-button[data-view="settings"]').click();await page.locator("#settings-page-tab").click();
  await page.locator("#line-spacing").fill("2");await page.locator("#line-spacing").dispatchEvent("change");
  await page.locator("#paragraph-spacing").fill("1.3");await page.locator("#paragraph-spacing").dispatchEvent("change");
  await page.locator("#file-input").setInputFiles({name:"SpacingPDF.pdf",mimeType:"application/pdf",buffer:samplePdf()});
  await expect(page.locator(".pdf-reading-text")).toHaveCSS("line-height","36px");
  await expect(page.locator(".pdf-reading-text p").first()).toHaveCSS("margin-bottom","23.4px");
  await selectReaderOption(page, "#pdf-reading-mode", "original");const before=await page.locator(".pdf-page").boundingBox();
  await page.locator(info.project.name === "desktop" ? "#desktop-reader-back" : "#back-button").click();
  await page.locator('.nav-button[data-view="settings"]').click();await page.locator("#spacing-reset").click();
  await page.locator("#file-input").setInputFiles({name:"SpacingEPUB.epub",mimeType:"application/epub+zip",buffer:await epubFixture()});
  await expect(page.locator("#reader-content .epub-frame iframe")).toBeVisible();
  expect(await page.frameLocator("#reader-content .epub-frame iframe").locator("#autumn-spacing").textContent()).toContain("1.6");
  await page.locator(info.project.name === "desktop" ? "#desktop-reader-back" : "#back-button").click();await page.locator('.nav-button[data-view="library"]').click();await page.locator("#library-list").getByRole("button",{name:"SpacingPDF",exact:true}).click();
  await expect(page.locator(".pdf-page")).toBeVisible();expect(Math.abs((await page.locator(".pdf-page").boundingBox())!.width-before!.width)).toBeLessThan(8);
  await page.reload();await page.locator('.nav-button[data-view="settings"]').click();await page.locator("#settings-page-tab").click();await expect(page.locator("#line-spacing")).toHaveValue("1.6");
});
for (const format of ["pdf","epub"] as const) test(`${format} with movement disabled, mobile swipe waits for release, turns once, and preserves selection and vertical scroll`,async({page},info)=>{
  test.skip(info.project.name!=="android","Touch WebView viewport");
  await page.addInitScript(() => localStorage.setItem("autumn-page-turn-animation", "off"));
  await mockCloud(page,true);await page.goto("/");await login(page);
  await page.locator("#file-input").setInputFiles({name:`Swipe.${format}`,mimeType:format==="pdf"?"application/pdf":"application/epub+zip",buffer:format==="pdf"?samplePdf():await epubFixture()});
  await expect(page.locator(format==="pdf"?".pdf-reading-text":"#reader-content .epub-frame iframe")).toBeVisible();
  const cdp=await page.context().newCDPSession(page),rect=(await page.locator("#reading-surface").boundingBox())!;
  const x=rect.x+rect.width*.7,y=rect.y+rect.height*.5;
  const touch=async(type:"touchStart"|"touchMove"|"touchEnd",tx=x,ty=y)=>cdp.send("Input.dispatchTouchEvent",{type,touchPoints:type==="touchEnd"?[]:[{x:tx,y:ty}]});
  const position=await page.locator("#position-label").textContent(),anchor=await saved(page);
  await touch("touchStart");await touch("touchMove",x-17);
  await touch("touchMove",x-20);await expect(page.locator("#position-label")).toHaveText(position!);
  await expect(page.locator(".page-turn-snapshot, .page-turn-preview")).toHaveCount(0);
  expect((await saved(page)).page).toBe(anchor.page);expect((await saved(page)).cfi).toBe(anchor.cfi);
  await touch("touchEnd");await expect(page.locator(".page-turn-snapshot")).toHaveCount(0);await expect(page.locator("#position-label")).toHaveText(position!);
  await touch("touchStart");await touch("touchMove",x-20);await touch("touchMove",x-55);
  await expect(page.locator(".page-turn-snapshot, .page-turn-preview")).toHaveCount(0);
  await expect(page.locator("#reader-content")).toHaveCSS("transform","none");
  await page.screenshot({path:info.outputPath(`${format}-gesture-detected.png`)});
  await touch("touchEnd");
  await expect(page.locator(".page-turn-snapshot")).toHaveCount(0);await expect(page.locator("#position-label")).not.toHaveText(position!);
  const after=await page.locator("#position-label").textContent();
  expect(Number(after!.match(/(\d+)\/\d+$/)?.[1])).toBe(Number(position!.match(/(\d+)\/\d+$/)?.[1])+1);
  await page.waitForTimeout(450);await expect(page.locator("#position-label")).toHaveText(after!);
  await touch("touchStart");await touch("touchMove",x-10,y+80);await touch("touchEnd");await expect(page.locator("#position-label")).toHaveText(after!);
  const select=()=>{const node=document.querySelector(".pdf-reading-text p span")?.firstChild??document.querySelector("p")?.firstChild;if(node){const range=document.createRange();range.selectNodeContents(node);window.getSelection()!.removeAllRanges();window.getSelection()!.addRange(range);}};
  if(format==="pdf")await page.evaluate(select);else await page.frameLocator("#reader-content .epub-frame iframe").locator("body").evaluate(select);
  await touch("touchStart");await touch("touchMove",x-130);await touch("touchEnd");await expect(page.locator("#position-label")).toHaveText(after!);
});
test("With movement disabled, Android PDF never replaces a page during drag, so a lost touchend leaves it usable",async({page},info)=>{
  test.skip(info.project.name!=="android","Touch WebView viewport");
  await page.addInitScript(() => localStorage.setItem("autumn-page-turn-animation", "off"));
  await mockCloud(page,true);await page.goto("/");await login(page);
  await page.locator("#file-input").setInputFiles({name:"Interrupted.pdf",mimeType:"application/pdf",buffer:samplePdf()});
  await expect(page.locator(".pdf-reading-text")).toBeVisible();
  // Reach the last reflow sheet, the boundary that previously detached the
  // touched PDF.js target while the finger was still down.
  let lastSheet=false;
  for(let i=0;i<20;i++){
    const label=await page.locator("#position-label").textContent()??"";
    const sheets=label.match(/(\d+)\/(\d+)$/);
    if(sheets&&sheets[1]===sheets[2]){lastSheet=true;break;}
    await page.locator("#next-button").click();
    await expect(page.locator(".page-turn-sheet")).toHaveCount(0);
  }
  expect(lastSheet).toBe(true);
  const before=await page.locator("#position-label").textContent();
  const cdp=await page.context().newCDPSession(page),rect=(await page.locator("#reading-surface").boundingBox())!;
  const x=rect.x+rect.width*.7,y=rect.y+rect.height*.5;
  await cdp.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x,y}]});
  await cdp.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:x-40,y}]});
  await expect(page.locator("#reading-surface")).not.toHaveClass(/page-turning/);
  await expect(page.locator(".page-turn-snapshot, .page-turn-sheet")).toHaveCount(0);
  await cdp.send("Input.dispatchTouchEvent",{type:"touchCancel",touchPoints:[]});
  await expect(page.locator("#position-label")).toHaveText(before!);
  await expect(page.locator("#next-button")).toBeEnabled();
  await page.locator("#next-button").click();
  await expect(page.locator("#position-label")).not.toHaveText(before!);
});
test("With movement disabled, Android right swipe crosses a PDF boundary only on release and a lost touchend cannot leave a half page",async({page},info)=>{
  test.skip(info.project.name!=="android","Touch WebView viewport");
  await page.addInitScript(() => localStorage.setItem("autumn-page-turn-animation", "off"));
  await mockCloud(page,true);await page.goto("/");await login(page);
  await page.locator("#file-input").setInputFiles({name:"Backwards.pdf",mimeType:"application/pdf",buffer:samplePdf()});
  await expect(page.locator(".pdf-reading-text")).toBeVisible();
  for(let i=0;i<20 && (await saved(page)).page===1;i++){
    await page.locator("#next-button").click();
    await expect(page.locator(".page-turn-sheet")).toHaveCount(0);
    await expect(page.locator("#next-button")).toBeEnabled();
  }
  await expect.poll(async()=>(await saved(page)).page).toBe(2);
  await expect(page.locator("#reader-content")).toHaveCSS("touch-action","pan-y");
  await expect(page.locator("#previous-button")).toBeEnabled();
  const cdp=await page.context().newCDPSession(page),rect=(await page.locator("#reading-surface").boundingBox())!;
  const x=rect.x+rect.width*.3,y=rect.y+rect.height*.5;
  const touch=async(type:"touchStart"|"touchMove"|"touchEnd"|"touchCancel",tx=x,ty=y)=>cdp.send("Input.dispatchTouchEvent",{type,touchPoints:type==="touchEnd"||type==="touchCancel"?[]:[{x:tx,y:ty}]});
  await touch("touchStart");await touch("touchMove",x+24);await touch("touchMove",x+145,y+28);
  await expect(page.locator(".page-turn-snapshot")).toHaveCount(0);
  await touch("touchEnd");
  await expect(page.locator(".page-turn-snapshot")).toHaveCount(0);
  await expect.poll(async()=>(await saved(page)).page).toBe(1);
  // Return to page 2, then omit touchend to reproduce a detached WebView target.
  await page.locator("#next-button").click();
  await expect(page.locator(".page-turn-sheet")).toHaveCount(0);
  await expect.poll(async()=>(await saved(page)).page).toBe(2);
  await touch("touchStart");await touch("touchMove",x+25);await touch("touchMove",x+145);
  await expect(page.locator(".page-turn-snapshot")).toHaveCount(0);
  await expect(page.locator("#reading-surface")).not.toHaveClass(/page-turning/);
  await touch("touchCancel");
  await expect.poll(async()=>(await saved(page)).page).toBe(2);
  await expect(page.locator("#previous-button")).toBeEnabled();
});
test("With movement disabled, Android right swipe also returns to the previous original-layout PDF page",async({page},info)=>{
  test.skip(info.project.name!=="android","Touch WebView viewport");
  await page.addInitScript(() => localStorage.setItem("autumn-page-turn-animation", "off"));
  await mockCloud(page,true);await page.goto("/");await login(page);
  await page.locator("#file-input").setInputFiles({name:"OriginalBack.pdf",mimeType:"application/pdf",buffer:samplePdf()});
  await selectReaderOption(page,"#pdf-reading-mode","original");
  await expect(page.locator(".pdf-page")).toBeVisible();
  await page.locator("#next-button").click();
  await expect(page.locator(".page-turn-sheet")).toHaveCount(0);
  await expect.poll(async()=>(await saved(page)).page).toBe(2);
  const cdp=await page.context().newCDPSession(page),rect=(await page.locator("#reading-surface").boundingBox())!;
  const x=rect.x+rect.width*.3,y=rect.y+rect.height*.5;
  const touch=async(type:"touchStart"|"touchMove"|"touchEnd",tx=x)=>cdp.send("Input.dispatchTouchEvent",{type,touchPoints:type==="touchEnd"?[]:[{x:tx,y}]});
  await touch("touchStart");await touch("touchMove",x+25);await touch("touchMove",x+145);await touch("touchEnd");
  await expect(page.locator(".page-turn-snapshot")).toHaveCount(0);
  await expect.poll(async()=>(await saved(page)).page).toBe(1);
  await expect(page.locator(".pdf-page")).toBeVisible();
});
test("PDF turn releases the reader if WebView never resolves its animation",async({page})=>{
  await mockCloud(page,true);await page.goto("/");await login(page);
  await page.locator("#file-input").setInputFiles({name:"Suspended.pdf",mimeType:"application/pdf",buffer:samplePdf()});
  await expect(page.locator(".pdf-reading-text")).toBeVisible();
  await page.evaluate(()=>{Element.prototype.animate=function(){return {finished:new Promise<void>(()=>{}),cancel(){}} as Animation;};});
  await page.locator("#next-button").click();
  await expect(page.locator(".page-turn-sheet")).toHaveCount(0,{timeout:5000});
  await expect(page.locator("#reading-surface")).not.toHaveClass(/page-turning/);
  await expect(page.locator("#next-button")).toBeEnabled();
});
for(const format of ["pdf","epub"] as const)test(`${format} page turn animates buttons and keyboard, can be disabled and respects reduced motion`,async({page},info)=>{
  await mockCloud(page,true);await page.addInitScript(()=>localStorage.setItem("autumn-language","es"));await page.goto("/");await login(page);
  await page.locator("#file-input").setInputFiles({name:`Turn.${format}`,mimeType:format==="pdf"?"application/pdf":"application/epub+zip",buffer:format==="pdf"?samplePdf():await multiChapterFixture()});
  await expect(page.locator(format==="pdf"?".pdf-reading-text":"#reader-content .epub-frame iframe")).toBeVisible();
  const initial=await saved(page);
  await page.locator("#next-button").click();
  await expect(page.locator(".page-turn-sheet")).toHaveCount(1);
  await expect(page.locator(".page-turn-sheet")).toHaveAttribute("data-turn-direction","1");
  await page.screenshot({path:info.outputPath(`${format}-page-turn.png`)});
  await expect(page.locator(".page-turn-sheet")).toHaveCount(0);
  await expect.poll(async()=>{const position=await saved(page);return format==="pdf"?position.pdfTextOffset:position.cfi;}).not.toBe(format==="pdf"?initial.pdfTextOffset:initial.cfi);
  if (info.project.name === "desktop") {
    await page.keyboard.press("ArrowLeft");await expect(page.locator(".page-turn-sheet")).toHaveCount(1);await expect(page.locator(".page-turn-sheet")).toHaveCount(0);
  }
  await page.locator(info.project.name === "desktop" ? "#desktop-reader-back" : "#back-button").click();
  await page.locator('.nav-button[data-view="settings"]').click();await page.locator("#settings-interface-tab").click();
  await expect(page.locator("#page-turn-animation")).toBeChecked();await page.locator("#page-turn-animation").uncheck();
  await expect(page.locator("#page-turn-animation-status")).toHaveText("Desactivada");
  expect(await page.evaluate(()=>localStorage.getItem("autumn-page-turn-animation"))).toBe("off");
  await page.locator('.nav-button[data-view="library"]').click();await page.locator("#library-list .book-title").click();
  await expect(page.locator(format==="pdf"?".pdf-reading-text":"#reader-content .epub-frame iframe")).toBeVisible();
  const beforeInstant=await saved(page);await page.locator("#next-button").click();
  await expect(page.locator(".page-turn-sheet")).toHaveCount(0);
  await expect.poll(async()=>{const position=await saved(page);return format==="pdf"?position.pdfTextOffset:position.cfi;}).not.toBe(format==="pdf"?beforeInstant.pdfTextOffset:beforeInstant.cfi);
  await page.reload();await page.locator('.nav-button[data-view="settings"]').click();await page.locator("#settings-interface-tab").click();
  await expect(page.locator("#page-turn-animation")).not.toBeChecked();
  await page.locator("#page-turn-animation").check();await page.emulateMedia({reducedMotion:"reduce"});
  await expect(page.locator("#page-turn-animation-status")).toHaveText("Reducida por el sistema");
  await page.locator('.nav-button[data-view="library"]').click();
  if(format==="epub"){
    // The restored CFI may land on a page boundary. Reset only this test's
    // fixture so the reduced-motion turn starts at the known first page.
    await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
      const request=indexedDB.open("autumn-reader");
      request.onerror=()=>reject(request.error);
      request.onsuccess=()=>{
        const db=request.result,tx=db.transaction("books","readwrite"),store=tx.objectStore("books"),all=store.getAll();
        all.onsuccess=()=>{for(const book of all.result as Array<{format:string;cfi?:string;percentage?:number}>)if(book.format==="epub"){book.cfi=undefined;book.percentage=0;store.put(book);}};
        tx.oncomplete=()=>{db.close();resolve();};tx.onerror=()=>reject(tx.error);
      };
    }));
    await page.reload();
    await page.locator('.nav-button[data-view="library"]').click();
  }
  await page.locator("#library-list .book-title").click();
  await expect(page.locator(format==="pdf"?".pdf-reading-text":"#reader-content .epub-frame iframe")).toBeVisible();
  const beforeReduced=await saved(page);
  await page.locator("#next-button").click();
  await expect(page.locator(".page-turn-sheet")).toHaveCount(0);
  await expect.poll(async()=>{const position=await saved(page);return format==="pdf"?position.pdfTextOffset:position.cfi;}).not.toBe(format==="pdf"?beforeReduced.pdfTextOffset:beforeReduced.cfi);
});
test("Android swipe still changes the reading page when animation is disabled",async({page},info)=>{
  test.skip(info.project.name!=="android","Touch WebView viewport");
  await mockCloud(page,true);await page.addInitScript(()=>localStorage.setItem("autumn-page-turn-animation","off"));await page.goto("/");await login(page);
  await page.locator("#file-input").setInputFiles({name:"InstantSwipe.pdf",mimeType:"application/pdf",buffer:samplePdf()});
  await expect(page.locator(".pdf-reading-text")).toBeVisible();const before=await saved(page);
  const cdp=await page.context().newCDPSession(page),rect=(await page.locator("#reading-surface").boundingBox())!;
  const x=rect.x+rect.width*.7,y=rect.y+rect.height*.5;
  const touch=async(type:"touchStart"|"touchMove"|"touchEnd",tx=x)=>cdp.send("Input.dispatchTouchEvent",{type,touchPoints:type==="touchEnd"?[]:[{x:tx,y}]});
  await touch("touchStart");await touch("touchMove",x-20);await touch("touchMove",x-140);
  await expect(page.locator(".page-turn-sheet, .page-turn-snapshot")).toHaveCount(0);
  await touch("touchEnd");
  await expect.poll(async()=>(await saved(page)).pdfTextOffset).not.toBe(before.pdfTextOffset);
});
test("cloud folder organization survives a fresh device without a second book download",async({page})=>{
  const cloud=await mockCloud(page);await page.goto("/");await login(page);await expect(page.locator("#library-list .book-title")).toHaveCount(1);
  await page.locator("#folder-new").click();await page.locator("#folder-name").fill("Sincronizada");await page.locator("#folder-custom-color").fill("#326fca");await page.locator('#folder-form [type="submit"]').click();
  await expect(page.locator(".folder-tile")).toHaveCount(1);const id=await page.locator(".folder-tile").getAttribute("data-folder-id");
  await expect(page.locator(".folder-tile")).toHaveCSS("--folder-color","#326fca");
  await page.locator(".book-folder").selectOption(id!);await expect.poll(()=>cloud.folderMembers.size).toBe(1);
  await expect.poll(()=>cloud.folderRows.get(id!)?.color).toBe("#326fca");
  await page.evaluate(()=>new Promise<void>(resolve=>{const request=indexedDB.open("autumn-reader");request.onsuccess=()=>{const db=request.result,tx=db.transaction(["library_folders","folder_memberships"],"readwrite");tx.objectStore("library_folders").clear();tx.objectStore("folder_memberships").clear();tx.oncomplete=()=>{db.close();resolve();};};}));
  await page.reload();await page.locator('.nav-button[data-view="library"]').click();await expect(page.locator(".folder-title")).toHaveText("Sincronizada");
  await expect(page.locator(".folder-tile")).toHaveCSS("--folder-color","#326fca");
  await expect(page.locator("#library-list .book-title")).toHaveCount(0);await page.getByRole("button",{name:"Abrir carpeta Sincronizada, 1 libro",exact:true}).click();
  await expect(page.locator(".book-folder")).toHaveValue(id!);
  await expect.poll(() => cloud.downloads).toBe(1);
  await page.locator('.nav-button[data-view="settings"]').click();await page.locator("#settings-account-tab").click();await page.locator("#account-logout").click();await login(page,"b@example.org");
  await expect(page.locator("#folder-filter")).toHaveCount(0);await expect(page.locator(".folder-tile")).toHaveCount(0);
});
test("folder colour can be customised or changed to a preset offline",async({page,context},info)=>{
  await mockCloud(page,true);await page.goto("/");await login(page);await setTestOffline(page,true);
  await page.locator("#folder-new").click();await page.locator("#folder-name").fill("Lecturas azules");await page.locator('#folder-form [type="submit"]').click();
  const tile=page.locator(".folder-tile");
  await tile.click();await page.locator("#folder-actions summary").click();await page.locator("#folder-rename").click();await page.locator("#folder-custom-color").fill("#e6eafb");
  await page.locator('#folder-form [type="submit"]').click();await page.locator("#folder-back").click();
  await expect(tile).toHaveCSS("--folder-color","#e6eafb");await expect(tile.locator(".folder-label")).toHaveCSS("color","rgb(0, 0, 0)");
  await page.screenshot({path:info.outputPath("custom-folder-colour.png")});
  await page.reload();await page.locator('.nav-button[data-view="library"]').click();await expect(tile).toHaveCSS("--folder-color","#e6eafb");
  await tile.click();await page.locator("#folder-actions summary").click();await page.locator("#folder-rename").click();await expect(page.locator("#folder-custom-color")).toHaveValue("#e6eafb");
  await page.locator('[data-color="#C49A3A"]').click();await page.locator('#folder-form [type="submit"]').click();await page.locator("#folder-back").click();
  await expect(tile).toHaveCSS("--folder-color","#c49a3a");
});
test("folder popup matches the approved layout and edits real memberships inline",async({page},info)=>{
  await mockCloud(page);await page.goto("/");await login(page);
  await expect(page.locator("#library-list .book-title")).toHaveCount(1);
  await page.locator("#folder-new").click();
  const dialog=page.locator("#folder-dialog");await expect(dialog).toBeVisible();
  await expect(dialog).toHaveCSS("outline-style","none");
  await expect(dialog).toHaveCSS("border-top-width","1px");
  await page.keyboard.press("Tab");
  await expect(page.locator("#folder-cancel")).toBeFocused();
  await expect(page.locator("#folder-cancel")).toHaveCSS("outline-style","solid");
  await expect(page.locator("#folder-book-picker")).toHaveCount(0);
  await expect(page.locator(".folder-color-swatch")).toHaveCount(6);
  await expect(page.locator(".folder-custom-color")).toBeVisible();
  await expect(page.locator("#folder-create-submit")).toBeDisabled();
  await expect(page.locator("#folder-selected-count")).toHaveText("0 seleccionados");
  const geometry=await dialog.evaluate(element=>({width:element.getBoundingClientRect().width,height:element.getBoundingClientRect().height,columns:getComputedStyle(document.querySelector(".folder-dialog-layout")!).gridTemplateColumns}));
  if(info.project.name==="desktop")expect(geometry).toMatchObject({width:720,height:548});
  else expect(geometry.width).toBeLessThanOrEqual(370);
  await page.waitForTimeout(200);
  await page.screenshot({path:info.outputPath("folder-dialog-approved-layout.png")});
  await page.locator("#folder-name").fill("Sincronizada");
  await page.locator("#folder-book-search").fill("Author");
  const result=page.locator(".folder-book-result");await expect(result).toHaveCount(1);await result.click();
  await expect(result).toHaveAttribute("aria-pressed","true");
  await expect(page.locator("#folder-selected-count")).toHaveText("1 seleccionado");
  await page.locator("#folder-custom-color").fill("#138abc");
  await expect(page.locator("#folder-live-preview")).toHaveCSS("--folder-color","#138abc");
  await page.locator('#folder-form [type="submit"]').click();
  const tile=page.locator(".folder-tile");await expect(tile).toHaveCount(1);await expect(tile).toHaveCSS("--folder-color","#138abc");
  await expect(tile.locator(".folder-count")).toHaveText("1 libro");
  await tile.click();await page.locator("#folder-actions summary").click();await page.locator("#folder-rename").click();
  await expect(page.locator("#folder-dialog-title")).toHaveText("Editar carpeta");
  const selected=page.locator(".folder-book-result");await expect(selected).toHaveAttribute("aria-pressed","true");
  await selected.click();await expect(page.locator("#folder-selected-count")).toHaveText("0 seleccionados");
  await page.locator('#folder-form [type="submit"]').click();await page.locator("#folder-back").click();
  await expect(page.locator("#library-list .book-title")).toHaveCount(1);
  await expect(page.locator(".folder-count")).toHaveText("0 libros");
  await page.locator('.nav-button[data-view="settings"]').click();await page.locator("#settings-interface-tab").click();await page.locator('[data-theme-choice="dark"]').click();
  await page.locator('.nav-button[data-view="library"]').click();await tile.click();await page.locator("#folder-actions summary").click();await page.locator("#folder-rename").click();
  await expect(dialog).toBeVisible();
  const darkSurface=await dialog.evaluate(element=>getComputedStyle(element).backgroundColor);
  expect(darkSurface).not.toBe("rgb(255, 255, 255)");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  await dialog.locator("#folder-cancel").click();
});
test("folder dialog only offers unassigned books and the folder being edited",async({page})=>{
  const cloud=await mockCloud(page);
  await cloud.addCloudBook("cloud-second","Second Cloud",await epubFixture("second-cloud","Second Cloud"));
  await cloud.addCloudBook("cloud-third","Third Cloud",await epubFixture("third-cloud","Third Cloud"));
  await page.goto("/");await login(page);await expect(page.locator("#library-list .book-title")).toHaveCount(3);

  await page.locator("#folder-new").click();await expect(page.locator(".folder-book-result")).toHaveCount(3);
  await page.locator(".folder-book-result").filter({hasText:"Cloud EPUB"}).click();
  await page.locator("#folder-name").fill("Primera");await page.locator('#folder-form [type="submit"]').click();

  await page.locator("#folder-new").click();await expect(page.locator(".folder-book-result")).toHaveCount(2);
  await page.locator("#folder-book-search").fill("Cloud EPUB");
  await expect(page.locator(".folder-book-result")).toHaveCount(0);
  await expect(page.locator("#folder-book-results")).toHaveText("No se encontraron libros");
  await page.locator("#folder-book-search").fill("");
  await page.locator(".folder-book-result").filter({hasText:"Second Cloud"}).click();
  await page.locator("#folder-name").fill("Segunda");await page.locator('#folder-form [type="submit"]').click();

  const firstFolder=page.locator(".folder-tile").filter({hasText:"Primera"});
  await firstFolder.click();await page.locator("#folder-actions summary").click();await page.locator("#folder-rename").click();
  const ownBook=page.locator(".folder-book-result").filter({hasText:"Cloud EPUB"});
  const unassignedBook=page.locator(".folder-book-result").filter({hasText:"Third Cloud"});
  await expect(page.locator(".folder-book-result")).toHaveCount(2);
  await expect(ownBook).toHaveAttribute("aria-pressed","true");
  await expect(unassignedBook).toHaveAttribute("aria-pressed","false");
  await expect(page.locator(".folder-book-result").filter({hasText:"Second Cloud"})).toHaveCount(0);
  await page.locator("#folder-cancel").click();await page.locator("#folder-back").click();

  await page.locator("#folder-new").click();await page.locator(".folder-book-result").filter({hasText:"Third Cloud"}).click();
  await page.locator("#folder-name").fill("Tercera");await page.locator('#folder-form [type="submit"]').click();
  await page.locator("#folder-new").click();
  await expect(page.locator(".folder-book-result")).toHaveCount(0);
  await expect(page.locator("#folder-book-results")).toHaveText("No hay libros sin asignar a una carpeta");
  await page.locator("#folder-book-search").fill("Cloud");
  await expect(page.locator("#folder-book-results")).toHaveText("No hay libros sin asignar a una carpeta");
  await page.locator("#folder-cancel").click();
});
test("folder book checks keep their gutter and alignment as the list scrollbar changes",async({page})=>{
  const cloud=await mockCloud(page);
  for(let index=2;index<=20;index++){
    const title=`Scroll Book ${String(index).padStart(2,"0")}`;
    await cloud.addCloudBook(`scroll-book-${index}`,title,await epubFixture(`scroll-book-${index}`,title));
  }
  await page.goto("/");await login(page);await page.locator("#folder-new").click();
  await expect.poll(async()=>page.locator(".folder-book-result").count()).toBeGreaterThanOrEqual(19);
  const metrics=()=>page.locator("#folder-book-results").evaluate(element=>{
    const list=element as HTMLElement;
    const checks=[...list.querySelectorAll<HTMLElement>(".folder-book-check")].map(check=>check.getBoundingClientRect());
    const centers=checks.map(rect=>rect.x+rect.width/2);
    const gutterEdge=list.getBoundingClientRect().left+list.clientLeft+list.clientWidth;
    return {scrollHeight:list.scrollHeight,clientHeight:list.clientHeight,gutter:getComputedStyle(list).scrollbarGutter,
      paddingInlineEnd:getComputedStyle(list).paddingInlineEnd,centers,gap:gutterEdge-checks.at(-1)!.right};
  });
  const overflow=await metrics();
  expect(overflow.scrollHeight).toBeGreaterThan(overflow.clientHeight);
  expect(overflow.gutter).toBe("stable");expect(overflow.paddingInlineEnd).toBe("4px");
  expect(Math.max(...overflow.centers)-Math.min(...overflow.centers)).toBeLessThan(1);
  expect(overflow.gap).toBeGreaterThanOrEqual(8);expect(overflow.gap).toBeLessThanOrEqual(12);
  await page.locator("#folder-book-search").fill("Scroll Book 20");
  await expect(page.locator(".folder-book-result")).toHaveCount(1);
  const single=await metrics();
  expect(single.scrollHeight).toBeLessThanOrEqual(single.clientHeight);
  expect(single.centers[0]).toBeCloseTo(overflow.centers[0],0);
  await page.locator("#folder-cancel").click();
});
test("named folder tiles support keyboard access, long names, safe text and both themes",async({page},info)=>{
  await mockCloud(page,true);await page.goto("/");await login(page);
  const names=["Filosofía","Ciencia ficción","Universidad","Lecturas pendientes","Historia","Poesía","Arte <img src=x>","Una carpeta con un nombre muy largo para organizar mis próximos libros de literatura y filosofía"];
  for(const [index,name] of names.entries()){
    await page.locator("#folder-new").click();await page.locator("#folder-name").fill(name);await page.locator('#folder-form [type="submit"]').click();
    await expect(page.locator(".folder-tile")).toHaveCount(index+1);
  }
  await expect(page.locator(".folder-title")).toHaveText([...names].sort((a,b)=>a.localeCompare(b)));
  await expect(page.locator(".folder-tile img")).toHaveCount(0);
  const colors=await page.locator(".folder-tile").evaluateAll(tiles=>tiles.map(tile=>(tile as HTMLElement).style.getPropertyValue("--folder-color")));
  const contrasts=await page.locator(".folder-tile").evaluateAll(tiles=>{
    const luminance=(color:string)=>{const rgb=color.match(/\d+/g)!.slice(0,3).map(Number).map(value=>value/255).map(value=>value<=.04045?value/12.92:((value+.055)/1.055)**2.4);return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;};
    return tiles.map(tile=>{const text=luminance(getComputedStyle(tile.querySelector(".folder-label")!).color),fill=luminance(getComputedStyle(tile.querySelector(".folder-front")!).fill);return (Math.max(text,fill)+.05)/(Math.min(text,fill)+.05);});
  });
  for(const contrast of contrasts)expect(contrast).toBeGreaterThanOrEqual(4.5);
  await expect(page.locator("#library-list")).toBeHidden();
  await page.screenshot({path:info.outputPath("folders-light.png"),fullPage:true});
  await page.locator("#library-search").fill("CIENCIA");await expect(page.locator(".folder-title")).toHaveText("Ciencia ficción");
  await page.locator(".folder-tile").press("Enter");await expect(page.locator("#folder-books-heading")).toContainText("Ciencia ficción");
  await expect(page.locator("#library-list")).toContainText("Esta carpeta está vacía");
  await page.locator("#folder-back").click();await page.locator("#library-search").fill("");
  await page.reload();await page.locator('.nav-button[data-view="library"]').click();await expect(page.locator(".folder-tile")).toHaveCount(8);
  expect(await page.locator(".folder-tile").evaluateAll(tiles=>tiles.map(tile=>(tile as HTMLElement).style.getPropertyValue("--folder-color")))).toEqual(colors);
  await page.locator('.nav-button[data-view="settings"]').click();await page.locator("#settings-interface-tab").click();await page.locator('[data-theme-choice="dark"]').click();
  await page.locator('.nav-button[data-view="library"]').click();await page.screenshot({path:info.outputPath("folders-dark.png"),fullPage:true});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  if(info.project.name==="android"){
    await page.setViewportSize({width:320,height:640});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
    expect(await page.locator(".folder-count").evaluateAll(counts=>counts.every(count=>{
      const label=count.getBoundingClientRect(),tile=count.closest(".folder-tile")!.getBoundingClientRect();
      return label.bottom<=tile.bottom&&label.right<=tile.right;
    }))).toBe(true);
    await page.screenshot({path:info.outputPath("folders-narrow.png")});
  }
});
test("scanned PDF search explains that there is no text layer",async({page})=>{
  await mockCloud(page,true);await page.goto("/");await login(page);await page.locator("#file-input").setInputFiles({name:"Scanned.pdf",mimeType:"application/pdf",buffer:samplePdf(false)});
  await expect(page.locator(".pdf-page")).toBeVisible();await clickReaderOption(page, "#book-search-button");await page.locator("#book-search-input").fill("freedom");
  await expect(page.locator("#book-search-status")).toHaveText("No se encontró texto buscable en este documento.");await expect(page.locator("#search-next")).toBeDisabled();
});
for(const format of ["pdf","epub"] as const)test(`${format} selection translates only the fragment, changes target, and handles offline/provider errors`,async({page,context},info)=>{
  await mockCloud(page,true);const calls:{text:string;targetLanguage:string}[]=[];let failed=false;
  await page.route("**/functions/v1/translate-text",async route=>{const body=route.request().postDataJSON() as {action?:string;text:string;targetLanguage:string};
    if(body.action==="usage"){await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({plan:"free",includedCharacters:2000,usedCharacters:0,remainingCharacters:2000,cycleStartsAt:new Date().toISOString(),resetsAt:new Date(Date.now()+86400000).toISOString(),serviceAvailable:true,globalLimitReached:false,providerUsageVerified:true})});return;}
    calls.push({text:body.text,targetLanguage:body.targetLanguage});
    await route.fulfill({status:failed?503:200,contentType:"application/json",body:JSON.stringify(failed?{code:"provider_unavailable"}:{text:body.targetLanguage==="FR"?"Bonjour":"Ser o no ser",detectedSourceLanguage:"EN",targetLanguage:body.targetLanguage})});});
  await page.goto("/");await login(page);await page.locator("#file-input").setInputFiles({name:`Translate.${format}`,mimeType:format==="pdf"?"application/pdf":"application/epub+zip",buffer:format==="pdf"?samplePdf():await epubFixture()});
  const selectText=(element:Element)=>{const node=element.querySelector("span")?.firstChild??element.firstChild;const range=document.createRange();range.selectNodeContents(node!);window.getSelection()!.removeAllRanges();window.getSelection()!.addRange(range);element.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,clientX:80,clientY:80}));};
  if(format==="pdf"){await expect(page.locator(".pdf-reading-text")).toBeVisible();await page.locator(".pdf-reading-text p").first().evaluate(selectText);}
  else{await expect(page.locator("#reader-content .epub-frame iframe")).toBeVisible();await page.frameLocator("#reader-content .epub-frame iframe").locator("p").first().evaluate(selectText);}
  await expect(page.locator("#selection-highlight")).toHaveCount(0);await expect(page.locator("#note-add")).toBeVisible();await page.locator("#selection-translate").click();
  // Let the mobile selection debounce elapse: it must not reopen a menu over translation.
  if(info.project.name==="android")await page.waitForTimeout(450);
  await expect(page.locator("#note-menu")).toBeHidden();
  const selected=await page.locator("#translation-original").textContent();await page.locator("#translation-submit").click();await expect(page.locator("#translation-result")).toHaveText("Ser o no ser");
  expect(calls[0]).toEqual({text:selected!.trim(),targetLanguage:"ES"});
  await page.locator("#translation-target").selectOption("FR");await expect(page.locator("#translation-result")).toHaveText("Bonjour");await expect(page.locator("#translation-language")).toContainText("inglés");
  await setTestOffline(page,true);await page.locator("#translation-submit").click();await expect(page.locator("#translation-status")).toHaveText("Necesitas conexión para traducir.");
  expect(calls).toHaveLength(2);await setTestOffline(page,false);failed=true;await page.locator("#translation-submit").click();await expect(page.locator("#translation-status")).toContainText("proveedor no está disponible");
  await page.locator("#translation-close").click();await expect(page.locator("#translation-panel")).toBeHidden();
});
test("PDF internal link and outline use temporary history and restore the true reading page",async({page})=>{
  await mockCloud(page,true);await page.goto("/");await login(page);await page.locator("#file-input").setInputFiles({name:"References.pdf",mimeType:"application/pdf",buffer:samplePdf(true,true)});
  await expect(page.locator(".pdf-reading-text")).toBeVisible();await selectReaderOption(page, "#pdf-reading-mode", "original");await page.locator("#next-button").click();
  await expect.poll(async()=>(await saved(page)).page).toBe(2);await page.locator(".pdf-internal-link").click();await expect(page.locator("#reading-return")).toHaveText("← Volver a página 2");
  expect((await saved(page)).page).toBe(2);await page.locator("#reading-return").click();await expect(page.locator("#position-label")).toContainText("2");
  await selectReaderOption(page, "#reader-toc", {label:"Chapter One"});await expect(page.locator("#reading-return")).toBeVisible();expect((await saved(page)).page).toBe(2);await page.locator("#reading-return").click();
});
test("EPUB searches across inline markup and chapters; internal links/TOC and iframe keyboard preserve the reading anchor",async({page},info)=>{
  await mockCloud(page,true);await page.goto("/");await login(page);await page.locator("#file-input").setInputFiles({name:"Chapters.epub",mimeType:"application/epub+zip",buffer:await multiChapterFixture()});
  await expect(page.locator("#reader-content .epub-frame iframe")).toBeVisible();await expect.poll(async()=>(await saved(page)).cfi).toBeTruthy();const anchor=await saved(page);
  if (info.project.name === "android") await expect(page.locator(".reader-toolbar")).toBeHidden({ timeout: 10_000 });
  await page.frameLocator("#reader-content .epub-frame iframe").getByText("Consultar segundo capítulo").click();await expect(page.locator("#reading-return")).toBeVisible();expect((await saved(page)).cfi).toBe(anchor.cfi);
  await page.locator("#reading-return").click();await selectReaderOption(page, "#reader-toc", {label:"Second chapter"});await expect(page.locator("#reading-return")).toBeVisible();
  await page.locator("#reading-return").click();
  if (info.project.name === "desktop") await page.frameLocator("#reader-content .epub-frame iframe").locator("body").press("Control+f");
  else await page.locator("#book-search-button").evaluate(element => (element as HTMLButtonElement).click());
  await expect(page.locator("#book-search-panel")).toBeVisible();
  await page.locator("#book-search-input").fill("FREEDOM ACROSS CHAPTERS");await expect(page.locator("#book-search-status")).toHaveText("2 resultados");
  await page.locator("#search-next").click();await expect(page.locator("#chapter-label")).toHaveText("Second chapter");expect((await saved(page)).cfi).toBe(anchor.cfi);
  await page.locator("#book-search-close").click();await page.locator("#reading-return").click();
  await expect(page.locator("#reader-toc")).toBeEnabled();await clickReaderOption(page, "#book-search-button");await page.locator("#book-search-input").fill("Second chapter with freedom");
  await expect(page.locator("#book-search-status")).toHaveText("1 resultados");await expect(page.locator("#reading-adopt")).toBeVisible();await page.locator("#reading-adopt").click();
  await expect.poll(async()=>(await saved(page)).cfi).not.toBe(anchor.cfi);expect((await saved(page)).percentage).toBeGreaterThanOrEqual(.5);
});

test("EPUB spacing survives a new chapter, theme/font changes and reopening",async({page})=>{
  await mockCloud(page,true);await page.goto("/");await login(page);
  await page.locator('.nav-button[data-view="settings"]').click();await page.locator("#settings-page-tab").click();
  await page.locator("#line-spacing").fill("2.2");await page.locator("#line-spacing").dispatchEvent("change");
  await page.locator("#paragraph-spacing").fill("1.5");await page.locator("#paragraph-spacing").dispatchEvent("change");
  await page.locator("#file-input").setInputFiles({name:"Chapter spacing.epub",mimeType:"application/epub+zip",buffer:await multiChapterFixture()});
  const spacing=async()=>page.frameLocator("#reader-content .epub-frame iframe").locator("p").first().evaluate(element=>{
    const style=getComputedStyle(element),ratio=(value:string)=>Math.round(parseFloat(value)/parseFloat(style.fontSize)*1000)/1000;return {line:ratio(style.lineHeight),paragraph:ratio(style.marginBottom)};
  });
  await expect.poll(spacing).toEqual({line:2.2,paragraph:1.5});
  await selectReaderOption(page, "#reader-toc", {label:"Second chapter"});await expect(page.locator("#reading-return")).toBeEnabled();await expect.poll(spacing).toEqual({line:2.2,paragraph:1.5});
  await clickReaderOption(page, "#larger-button");await expect.poll(spacing).toEqual({line:2.2,paragraph:1.5});
  await page.locator("#desktop-reader-back:visible, #back-button:visible").click();
  await page.locator('.nav-button[data-view="settings"]').click();await page.locator("#settings-interface-tab").click();await page.locator('[data-theme-choice="dark"]').click();
  await page.locator('.nav-button[data-view="library"]').click();await page.locator("#library-list .book-title").click();await expect.poll(spacing).toEqual({line:2.2,paragraph:1.5});
  await expect(page.frameLocator("#reader-content .epub-frame iframe").locator("body")).toHaveCSS("background-color","rgb(36, 31, 29)");
});

for(const format of ["pdf","epub"] as const)test(`${format} adding a note preserves its highlight, progress and return navigation`,async({page},info)=>{
  await mockCloud(page,true);await page.goto("/");await login(page);
  await page.locator("#file-input").setInputFiles({name:`Highlight.${format}`,mimeType:format==="pdf"?"application/pdf":"application/epub+zip",buffer:format==="pdf"?samplePdf():await epubFixture()});
  const select=(element:Element)=>{const node=element.querySelector("span")?.firstChild??element.firstChild;const range=document.createRange();range.selectNodeContents(node!);window.getSelection()!.removeAllRanges();window.getSelection()!.addRange(range);element.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,clientX:80,clientY:80}));};
  if(format==="pdf"){await expect(page.locator(".pdf-reading-text")).toBeVisible();await page.locator(".pdf-reading-text p").first().evaluate(select);}
  else{await expect(page.locator("#reader-content .epub-frame iframe")).toBeVisible();await page.frameLocator("#reader-content .epub-frame iframe").locator("p").first().evaluate(select);}
  await expect(page.locator("#selection-highlight")).toHaveCount(0);await page.locator("#note-add").click();
  await page.locator("#note-text").fill("Mi nota sobre este fragmento");await page.locator("#note-save").click();await expect(page.locator("#notes-count")).toHaveText("1");
  if(format==="pdf")await selectReaderOption(page,"#pdf-reading-mode","original");
  for(let i=0;i<(format==="pdf"?1:2);i++){const before=await saved(page);await page.locator("#next-button").click();await expect.poll(async()=>{const after=await saved(page);return format==="epub"?after.cfi!==before.cfi:after.page!==before.page||after.pdfTextOffset!==before.pdfTextOffset;}).toBe(true);}
  const anchor=await saved(page);await clickReaderOption(page, "#all-notes-button");await page.locator("#all-notes-list .notes-go-button").click();await expect(page.locator("#reading-return")).toBeEnabled();
  await expect(page.locator("#reading-return")).toBeVisible();await expect(page.locator("#reading-adopt")).toBeVisible();
  if(info.project.name==="desktop"&&format==="pdf")await page.screenshot({path:info.outputPath("note-return-actions.png")});
  const readingAnchor={page:anchor.page,cfi:anchor.cfi,percentage:anchor.percentage,...(format==="pdf"?{pdfTextOffset:anchor.pdfTextOffset}:{})};
  expect(await saved(page)).toMatchObject(readingAnchor);await expect(page.locator(".note-marker")).toHaveCount(1);await page.locator("#reading-return").click();await expect(page.locator("#reader-history")).toBeHidden();
  expect(await saved(page)).toMatchObject(readingAnchor);await page.locator(info.project.name==="desktop"?"#desktop-reader-back":"#back-button").click();await page.locator('.nav-button[data-view="library"]').click();await page.locator("#library-list .book-title").click();await expect(page.locator("#notes-count")).toHaveText("1");
  // Existing standalone highlights used the same note schema. Removing their menu action must not delete them.
  await page.locator(info.project.name==="desktop"?"#desktop-reader-back":"#back-button").click();
  // Unload the app before restoring legacy data so pending in-memory reader writes cannot replace the fixture.
  await page.route("**/__legacy-highlight-fixture",route=>route.fulfill({contentType:"text/html",body:"<html><body>Legacy fixture</body></html>"}));
  await page.goto("/__legacy-highlight-fixture");
  await page.evaluate(()=>new Promise<void>(resolve=>{const request=indexedDB.open("autumn-reader");request.onsuccess=()=>{
    const db=request.result,tx=db.transaction("books","readwrite"),store=tx.objectStore("books"),read=store.getAll();
    read.onsuccess=()=>{for(const book of read.result)if(book.notes?.length){book.notes[0].text="Resaltado";store.put(book);}};
    tx.oncomplete=()=>{db.close();resolve();};
  };}));
  await page.goto("/");await page.locator('.nav-button[data-view="library"]').click();await page.locator("#library-list .book-title").click();
  await expect(page.locator("#notes-count")).toHaveText("1");await clickReaderOption(page, "#all-notes-button");
  await expect(page.locator("#all-notes-list")).toContainText("Resaltado");
});
for(const format of ["pdf","epub"] as const)test(`saved note appearance is selected in settings and applied to ${format.toUpperCase()} notes`,async({page},info)=>{
  await mockCloud(page,true);await page.addInitScript(()=>{localStorage.setItem("autumn-language","es");localStorage.setItem("autumn-note-style","strikethrough");});await page.goto("/");await login(page);
  await page.locator('.nav-button[data-view="settings"]').click();await page.locator("#settings-interface-tab").click();
  await expect(page.locator('[data-note-style="strikethrough"]')).toHaveAttribute("aria-pressed","true");
  await page.locator("#file-input").setInputFiles({name:`Note style.${format}`,mimeType:format==="pdf"?"application/pdf":"application/epub+zip",buffer:format==="pdf"?samplePdf():await epubFixture()});
  const select=(element:Element)=>{const node=element.querySelector("span")?.firstChild??element.firstChild;const range=document.createRange();range.selectNodeContents(node!);window.getSelection()!.removeAllRanges();window.getSelection()!.addRange(range);element.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,clientX:80,clientY:80}));};
  if(format==="pdf"){await expect(page.locator(".pdf-reading-text")).toBeVisible();await page.locator(".pdf-reading-text p").first().evaluate(select);}
  else{await expect(page.locator("#reader-content .epub-frame iframe")).toBeVisible();await page.frameLocator("#reader-content .epub-frame iframe").locator("p").first().evaluate(select);}
  await page.locator("#note-add").click();await page.locator("#note-text").fill("Nota con estilo");await page.locator("#note-save").click();
  const noteMark=page.locator(format==="pdf"?'.note-highlight[data-note-style="strikethrough"]':'g[ref="autumn-note-strikethrough"]');
  await expect.poll(async()=>noteMark.count()).toBeGreaterThan(0);
  if(info.project.name==="desktop"){
    await page.locator("#reader-settings-toggle").click();await expect(page.locator("#reader-show-notes")).toBeChecked();
    await page.locator("#reader-show-notes").uncheck();await expect(noteMark).toHaveCount(0);await expect(page.locator(".note-marker")).toHaveCount(0);
    expect(await page.evaluate(()=>Object.entries(localStorage).find(([key])=>key.startsWith("autumn-reader-notes:"))?.[1])).toBe("hidden");
    await page.locator("#reader-settings-toggle").click();await page.locator("#desktop-reader-back").click();await page.locator('.nav-button[data-view="library"]').click();
    await page.locator("#library-list .book-title").click();await page.locator("#reader-settings-toggle").click();
    await expect(page.locator("#reader-show-notes")).not.toBeChecked();await expect(noteMark).toHaveCount(0);
    await page.locator("#reader-show-notes").check();await expect.poll(async()=>noteMark.count()).toBeGreaterThan(0);
  }
});
for(const format of ["pdf","epub"] as const)test(`${format} note accepts blue and custom colours, edits and reopens with its saved colour`,async({page},info)=>{
  await mockCloud(page,true);await page.goto("/");await login(page);
  await page.locator("#file-input").setInputFiles({name:`Colour.${format}`,mimeType:format==="pdf"?"application/pdf":"application/epub+zip",buffer:format==="pdf"?samplePdf():await epubFixture()});
  const select=(element:Element)=>{const node=element.querySelector("span")?.firstChild??element.firstChild;const range=document.createRange();range.selectNodeContents(node!);window.getSelection()!.removeAllRanges();window.getSelection()!.addRange(range);element.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,clientX:80,clientY:80}));};
  if(format==="pdf"){await expect(page.locator(".pdf-reading-text")).toBeVisible();await page.locator(".pdf-reading-text p").first().evaluate(select);}
  else{await expect(page.locator("#reader-content .epub-frame iframe")).toBeVisible();await page.frameLocator("#reader-content .epub-frame iframe").locator("p").first().evaluate(select);}
  await page.locator("#note-add").click();await page.locator(".note-color").nth(7).click();
  await expect(page.locator(".note-color").nth(7)).toHaveAttribute("aria-pressed","true");
  await page.locator("#note-custom-color").fill("#61b7f3");await page.locator("#note-text").fill("Color propio");
  await page.screenshot({path:info.outputPath(`${format}-note-colours.png`)});
  await page.locator("#note-save").click();await expect(page.locator("#notes-count")).toHaveText("1");
  const colour=()=>page.evaluate(()=>new Promise<string>(resolve=>{const request=indexedDB.open("autumn-reader");request.onsuccess=()=>{const db=request.result,tx=db.transaction("books"),all=tx.objectStore("books").getAll();all.onsuccess=()=>resolve(all.result.find((book:{notes?:{color:string}[]})=>book.notes?.length)?.notes[0].color??"");tx.oncomplete=()=>db.close();};}));
  const markerColour=()=>page.locator(".note-marker").evaluate(element=>getComputedStyle(element).getPropertyValue("--note-marker-color").trim());
  await expect.poll(colour).toBe("#61b7f3");await expect.poll(markerColour).toBe("#61b7f3");
  await page.locator(".note-marker").click();await expect(page.locator("#note-custom-color")).toHaveValue("#61b7f3");
  await page.locator(".note-color").nth(9).click();await page.locator("#note-save").click();await expect.poll(colour).toBe("#8854ba");
  await page.locator("#desktop-reader-back:visible, #back-button:visible").click();await page.locator('.nav-button[data-view="library"]').click();await page.locator("#library-list .book-title").click();
  await expect.poll(markerColour,{timeout:10_000}).toBe("#8854ba");
});
