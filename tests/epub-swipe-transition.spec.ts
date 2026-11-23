import { test, expect } from "@playwright/test";
import { login, mockCloud, multiChapterFixture } from "./helpers/cloud";

async function openEpub(page: import("@playwright/test").Page, animation = true) {
  await page.setViewportSize({ width: 375, height: 844 });
  await page.addInitScript(enabled => localStorage.setItem("autumn-page-turn-animation", enabled ? "on" : "off"), animation);
  await mockCloud(page, true);
  await page.goto("/");
  await login(page);
  await page.locator("#file-input").setInputFiles({ name: "Swipe.epub", mimeType: "application/epub+zip", buffer: await multiChapterFixture() });
  await expect(page.locator("#reader-content .epub-frame iframe")).toBeVisible();
}

async function storedBook(page: import("@playwright/test").Page) {
  return page.evaluate(() => new Promise<{ cfi: string | null; notes: { text: string; cfi?: string }[] }>(resolve => {
    const request = indexedDB.open("autumn-reader");
    request.onsuccess = () => {
      const db = request.result, read = db.transaction("books").objectStore("books").getAll();
      read.onsuccess = () => { const book = read.result[0]; resolve({ cfi: book.cfi, notes: book.notes ?? [] }); db.close(); };
    };
  }));
}

async function visibleWords(page: import("@playwright/test").Page, selector = "#reader-content iframe") {
  return page.locator(selector).evaluate(frame => {
    const iframe = frame as HTMLIFrameElement, doc = iframe.contentDocument!, host = iframe.closest<HTMLElement>(".epub-frame")!;
    const clip = host.getBoundingClientRect(), frameBounds = iframe.getBoundingClientRect(), words: string[] = [];
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      for (const match of (node.textContent ?? "").matchAll(/\S+/g)) {
        const range = doc.createRange(); range.setStart(node, match.index!); range.setEnd(node, match.index! + match[0].length);
        const box = range.getBoundingClientRect(), x = box.left + frameBounds.left - clip.left, y = box.top + frameBounds.top - clip.top;
        if (x >= -1 && x < clip.width - 1 && y >= -1 && y < clip.height - 1) words.push(match[0]);
      }
    }
    return words.join(" ");
  });
}

async function beginVisibleLayerAudit(page: import("@playwright/test").Page, allowed: string[]) {
  await page.evaluate(allowedPages => {
    const state = { active: true, frames: 0, failures: [] as string[], allowed: allowedPages.map(words => words.slice(0, 110)) };
    const allowedTokens = allowedPages.map(words => new Set(words.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []));
    (window as unknown as { visibleEpubTurnAudit: typeof state }).visibleEpubTurnAudit = state;
    const sample = () => {
      if (!state.active) return;
      state.frames++;
      const surface = document.querySelector<HTMLElement>("#reading-surface")!, bounds = surface.getBoundingClientRect();
      const visible = [...surface.querySelectorAll<HTMLIFrameElement>(".epub-frame iframe")].filter(frame => {
        for (let node: Element | null = frame; node && node !== surface; node = node.parentElement!) {
          if (getComputedStyle(node).visibility !== "visible") return false;
        }
        const box = frame.getBoundingClientRect();
        return box.right > bounds.left && box.left < bounds.right && box.bottom > bounds.top && box.top < bounds.bottom;
      }).map(frame => {
        const iframe = frame, doc = iframe.contentDocument!, host = iframe.closest<HTMLElement>(".epub-frame")!;
        const clip = host.getBoundingClientRect(), frameBounds = iframe.getBoundingClientRect(), words: string[] = [];
        const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          for (const match of (node.textContent ?? "").matchAll(/\S+/g)) {
            const range = doc.createRange(); range.setStart(node, match.index!); range.setEnd(node, match.index! + match[0].length);
            const box = range.getBoundingClientRect(), x = box.left + frameBounds.left - clip.left, y = box.top + frameBounds.top - clip.top;
            if (x >= -1 && x < clip.width - 1 && y >= -1 && y < clip.height - 1) words.push(match[0]);
          }
        }
        return words.join(" ");
      });
      if (visible.length > 2) state.failures.push(`More than two visible EPUB layers: ${visible.length}`);
      if (surface.classList.contains("page-turning")) {
        if (!visible.length) state.failures.push("No EPUB page layer was visible during the turn");
        for (const words of visible) {
          const tokens = words.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
          if (!allowedTokens.some(page => tokens.length > 0 && tokens.every(token => page.has(token)))) {
            state.failures.push(`Unexpected page layer: ${words.slice(0, 100)}`);
          }
        }
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  }, allowed);
}

async function swipe(page: import("@playwright/test").Page, direction: -1 | 1, release = true) {
  const bounds = (await page.locator("#reading-surface").boundingBox())!;
  const x = bounds.x + bounds.width * (direction === 1 ? .76 : .24), y = bounds.y + bounds.height * .5;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  for (const fraction of [.15, .45, .8, 1]) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x - direction * bounds.width * .3 * fraction, y }] });
  }
  if (release) await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  return { cdp, x, y, bounds };
}

async function observeSheetAnimation(page: import("@playwright/test").Page) {
  await page.evaluate(() => {
    const state = { calls: [] as number[], delays: [] as number[] };
    (window as unknown as { pageTurnAnimationCalls: typeof state }).pageTurnAnimationCalls = state;
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (keyframes, options) {
      if (this instanceof HTMLElement && this.classList.contains("page-turn-sheet")) {
        const duration = typeof options === "number" ? options : Number(options?.duration ?? 0);
        state.calls.push(duration);
        const touchEnd = (window as unknown as { touchEndMeasurement?: number }).touchEndMeasurement;
        if (touchEnd !== undefined) state.delays.push(performance.now() - touchEnd);
      }
      return animate.call(this, keyframes, options);
    };
  });
}

test("Android EPUB swipe holds the page still, then uses the desktop automatic turn once in either direction", async ({ page }, info) => {
  test.skip(info.project.name !== "android");
  await openEpub(page);
  await observeSheetAnimation(page);

  const position = () => page.locator("#position-label").innerText();
  const originLabel = await position();
  await expect(page.locator("#bookmark-button")).toBeHidden();
  await page.locator("#bookmark-button").evaluate(element => (element as HTMLButtonElement).click());
  await expect(page.locator("#bookmark-button")).toHaveAttribute("aria-pressed", "true");
  const origin = await storedBook(page);
  const savedBookmark = origin.notes.find(note => note.text.includes("autumn-reader:bookmark:v1"));
  expect(savedBookmark?.cfi).toBeTruthy();
  const originWords = await visibleWords(page);

  // Establish the exact neighboring position using the existing desktop action.
  await page.locator("#next-button").click();
  await expect.poll(position).not.toBe(originLabel);
  const next = await storedBook(page);
  const nextLabel = await position();
  const nextWords = await visibleWords(page);
  expect(nextWords).not.toBe(originWords);
  await page.locator("#previous-button").click();
  await expect.poll(position).toBe(originLabel);
  await expect.poll(async () => (await storedBook(page)).cfi).toBe(origin.cfi);
  await page.evaluate(() => {
    const state = (window as unknown as { pageTurnAnimationCalls: { calls: number[]; delays: number[] } }).pageTurnAnimationCalls;
    state.calls.length = 0; state.delays.length = 0;
  });

  await beginVisibleLayerAudit(page, [originWords, nextWords]);
  const first = await swipe(page, 1, false);
  expect(await position()).toBe(originLabel);
  expect(await storedBook(page)).toMatchObject({ cfi: origin.cfi });
  await expect(page.locator("#reading-surface")).not.toHaveClass(/page-turning/);
  await expect(page.locator("#reading-surface .page-turn-sheet")).toHaveCount(0);
  await expect(page.locator("#reader-content iframe")).toHaveCount(1);
  await page.evaluate(() => { (window as unknown as { touchEndMeasurement?: number }).touchEndMeasurement = performance.now(); });
  await first.cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(page.locator("#reading-surface")).toHaveClass(/page-turning/);
  await expect(page.locator("#reading-surface .page-turn-sheet")).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => (window as unknown as { pageTurnAnimationCalls: { calls: number[] } }).pageTurnAnimationCalls.calls.some(duration => duration > 0))).toBe(true);
  const initialDelay = await page.evaluate(() => (window as unknown as { pageTurnAnimationCalls: { delays: number[] } }).pageTurnAnimationCalls.delays[0]);
  console.log(`Android EPUB swipe forward: ${initialDelay.toFixed(1)} ms to animation start`);
  expect(initialDelay, "Android swipe should start the existing animation promptly").toBeLessThan(120);
  expect(await page.evaluate(() => (window as unknown as { pageTurnAnimationCalls: { calls: number[] } }).pageTurnAnimationCalls.calls)).toEqual([360]);
  await expect.poll(position).toBe(nextLabel);
  await expect.poll(async () => (await storedBook(page)).cfi).toBe(next.cfi);
  await expect(page.locator("#reading-surface.page-turning")).toHaveCount(0);
  const audit = await page.evaluate(() => {
    const state = (window as unknown as { visibleEpubTurnAudit: { active: boolean; frames: number; failures: string[] } }).visibleEpubTurnAudit;
    state.active = false; return state;
  });
  expect(audit.frames).toBeGreaterThan(5);
  expect(audit.failures, `Allowed page signatures: ${JSON.stringify(audit.allowed)}`).toEqual([]);
  expect((await storedBook(page)).notes.find(note => note.text.includes("autumn-reader:bookmark:v1"))?.cfi).toBe(savedBookmark?.cfi);

  const beforeBack = await storedBook(page);
  const back = await swipe(page, -1, false);
  expect(await storedBook(page)).toMatchObject({ cfi: beforeBack.cfi });
  await expect(page.locator("#reader-content iframe")).toHaveCount(1);
  await page.evaluate(() => { (window as unknown as { touchEndMeasurement?: number }).touchEndMeasurement = performance.now(); });
  await back.cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect.poll(() => page.evaluate(() => (window as unknown as { pageTurnAnimationCalls: { calls: number[] } }).pageTurnAnimationCalls.calls.length)).toBe(2);
  const backDelay = await page.evaluate(() => (window as unknown as { pageTurnAnimationCalls: { delays: number[] } }).pageTurnAnimationCalls.delays[1]);
  console.log(`Android EPUB swipe backward: ${backDelay.toFixed(1)} ms to animation start`);
  expect(backDelay, "Reverse Android swipe should start the existing animation promptly").toBeLessThan(120);
  expect(await page.evaluate(() => (window as unknown as { pageTurnAnimationCalls: { calls: number[] } }).pageTurnAnimationCalls.calls)).toEqual([360, 360]);
  await expect.poll(position).toBe(originLabel);
  await expect.poll(async () => (await storedBook(page)).cfi).toBe(origin.cfi);
  await expect(page.locator("#reading-surface .page-turn-sheet")).toHaveCount(0);
  await expect(page.locator("#reader-content iframe")).toHaveCount(1);
});

test("Android EPUB cancelled swipe does not move the page or leave an animation layer", async ({ page }, info) => {
  test.skip(info.project.name !== "android");
  await openEpub(page);
  const origin = await storedBook(page);
  const { cdp, x, y } = await swipe(page, 1, false);
  await expect(page.locator("#reading-surface")).not.toHaveClass(/page-turning/);
  await expect(page.locator("#reading-surface .page-turn-sheet")).toHaveCount(0);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
  await expect.poll(async () => (await storedBook(page)).cfi).toBe(origin.cfi);
  await expect(page.locator("#reader-content iframe")).toHaveCount(1);
  expect(await page.locator("#reader-content").evaluate(el => getComputedStyle(el).transform)).toBe("none");
  expect(x).toBeGreaterThan(0); expect(y).toBeGreaterThan(0);
});

test("Android EPUB transition setting off keeps swipe navigation but skips page animation", async ({ page }, info) => {
  test.skip(info.project.name !== "android");
  await openEpub(page, false);
  await observeSheetAnimation(page);
  const before = await storedBook(page);
  const { cdp } = await swipe(page, 1, false);
  await expect(page.locator("#reading-surface")).not.toHaveClass(/page-turning/);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect.poll(async () => (await storedBook(page)).cfi).not.toBe(before.cfi);
  await expect(page.locator("#reading-surface .page-turn-sheet")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { pageTurnAnimationCalls: { calls: number[] } }).pageTurnAnimationCalls.calls)).toEqual([]);
  await expect(page.locator("#reader-content iframe")).toHaveCount(1);
});

test("Android EPUB horizontal swipe clears accidental selection while long press selection remains available", async ({ page, context }, info) => {
  test.skip(info.project.name !== "android");
  await openEpub(page);
  const origin = await storedBook(page);
  const bounds = (await page.locator("#reading-surface").boundingBox())!;
  const x = bounds.x + bounds.width * .65, y = bounds.y + bounds.height * .5;
  const cdp = await context.newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  await page.waitForTimeout(430);
  await page.locator("#reader-content iframe").evaluate(frame => {
    const doc = (frame as HTMLIFrameElement).contentDocument!, node = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    const text = node.nextNode()!; const range = doc.createRange(); range.setStart(text, 0); range.setEnd(text, Math.min(22, text.textContent!.length));
    doc.getSelection()!.removeAllRanges(); doc.getSelection()!.addRange(range);
  });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x - 100, y }] });
  await expect.poll(() => page.locator("#reader-content iframe").evaluate(frame => (frame as HTMLIFrameElement).contentDocument!.getSelection()!.isCollapsed)).toBe(true);
  await expect(page.locator("#reading-surface")).not.toHaveClass(/page-turning/);
  await expect.poll(async () => (await storedBook(page)).cfi).toBe(origin.cfi);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect.poll(async () => (await storedBook(page)).cfi).not.toBe(origin.cfi);
  await expect.poll(() => page.locator("#reader-content iframe").evaluate(frame => getComputedStyle((frame as HTMLIFrameElement).contentDocument!.documentElement).userSelect)).not.toBe("none");

  const selection = await page.locator("#reader-content iframe").evaluate(frame => {
    const doc = (frame as HTMLIFrameElement).contentDocument!, node = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    const text = node.nextNode()!; const range = doc.createRange(); range.setStart(text, 0); range.setEnd(text, Math.min(22, text.textContent!.length));
    doc.getSelection()!.removeAllRanges(); doc.getSelection()!.addRange(range); return doc.getSelection()!.toString();
  });
  expect(selection.length).toBeGreaterThan(0);
  await page.locator("#reader-content iframe").evaluate(frame => (frame as HTMLIFrameElement).contentDocument!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 80, clientY: 80 })));
  await expect(page.locator("#note-menu")).toBeVisible();
});

test("Android EPUB long press without a swipe leaves intentional text selection available", async ({ page, context }, info) => {
  test.skip(info.project.name !== "android");
  await openEpub(page);
  const origin = await page.locator("#position-label").innerText();
  const bounds = (await page.locator("#reading-surface").boundingBox())!;
  const x = bounds.x + bounds.width * .5, y = bounds.y + bounds.height * .5;
  const cdp = await context.newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  await page.waitForTimeout(430);
  const selected = await page.locator("#reader-content iframe").evaluate(frame => {
    const doc = (frame as HTMLIFrameElement).contentDocument!, node = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    const text = node.nextNode()!; const range = doc.createRange(); range.setStart(text, 0); range.setEnd(text, Math.min(22, text.textContent!.length));
    doc.getSelection()!.removeAllRanges(); doc.getSelection()!.addRange(range);
    doc.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 80, clientY: 80 }));
    return doc.getSelection()!.toString();
  });
  expect(selected.length).toBeGreaterThan(0);
  await expect.poll(() => page.locator("#reader-content iframe").evaluate(frame => getComputedStyle((frame as HTMLIFrameElement).contentDocument!.documentElement).userSelect)).not.toBe("none");
  await expect(page.locator("#reading-surface")).not.toHaveClass(/page-turning/);
  await expect(page.locator("#position-label")).toHaveText(origin);
  await expect(page.locator("#note-menu")).toBeVisible();
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
});

test("desktop EPUB controls retain the automatic page-turn animation", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop");
  await openEpub(page);
  await observeSheetAnimation(page);
  const initial = await page.locator("#position-label").innerText();
  await page.locator("#next-button").click();
  await expect.poll(() => page.locator("#position-label").innerText()).not.toBe(initial);
  await expect.poll(() => page.evaluate(() => (window as unknown as { pageTurnAnimationCalls: { calls: number[] } }).pageTurnAnimationCalls.calls.length)).toBeGreaterThan(0);
  expect(await page.evaluate(() => (window as unknown as { pageTurnAnimationCalls: { calls: number[] } }).pageTurnAnimationCalls.calls)).toContain(360);
});
