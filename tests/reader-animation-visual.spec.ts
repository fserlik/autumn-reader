import { test, expect, type Locator } from "@playwright/test";
import { mockCloud, login, epubFixture, multiChapterFixture } from "./helpers/cloud";
import { samplePdf } from "./helpers/pdf";
import { selectReaderOption } from "./helpers/reader-options";

async function epubDocumentText(frame: Locator): Promise<string> {
  return frame.evaluate((element: HTMLIFrameElement) => {
    const document = element.contentDocument;
    return document?.body.textContent?.replace(/\s+/g, " ").trim() ?? "";
  });
}

// A CSS class alone does not prove that a reader page visibly moves. Sample
// compositor transforms during the turn, including the adjacent rendered page.
for (const mode of ["epub", "pdf-text", "pdf-original"] as const) test(`${mode} page turn has visible intermediate frames`, async ({page}) => {
  const format = mode === "epub" ? "epub" : "pdf";
  await mockCloud(page, true);
  await page.goto("/"); await login(page);
  await page.locator("#file-input").setInputFiles({name:`Frames.${format}`,mimeType:format === "epub" ? "application/epub+zip" : "application/pdf",buffer:format === "epub" ? await epubFixture() : samplePdf()});
  await expect(page.locator(format === "epub" ? "#reader-content .epub-frame iframe" : ".pdf-reading-text")).toBeVisible();
  if (mode === "pdf-original") await selectReaderOption(page, "#pdf-reading-mode", "original");
  await page.evaluate(() => {
    const original = Element.prototype.animate;
    const host = window as Window & { __readerTurnAnimation?: Animation };
    Element.prototype.animate = function(...args: Parameters<typeof original>): Animation {
      const animation = original.apply(this, args);
      if ((this as HTMLElement).classList?.contains("page-turn-sheet")) {
        host.__readerTurnAnimation = animation;
        animation.pause();
      }
      return animation;
    };
  });
  await page.locator("#next-button").click();
  await expect(page.locator(".page-turn-sheet")).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => Boolean((window as Window & { __readerTurnAnimation?: Animation }).__readerTurnAnimation))).toBe(true);
  const readFrame = async (fraction: number) => page.evaluate(async fraction => {
    const animation = (window as Window & { __readerTurnAnimation?: Animation }).__readerTurnAnimation!;
    const duration = Number(animation.effect?.getTiming().duration);
    animation.currentTime = duration * fraction;
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    const target = animation.effect?.target as HTMLElement;
    const matrix = new DOMMatrix(getComputedStyle(target).transform);
    return { x: matrix.m41, bend: Math.abs(matrix.m13), visible: getComputedStyle(target).visibility === "visible", duration };
  }, fraction);
  const first = await readFrame(.2), middle = await readFrame(.6), last = await readFrame(.9);
  const width = await page.locator("#reading-surface").evaluate(node => node.clientWidth);
  expect(first.duration).toBeGreaterThan(0);
  expect(first.visible && middle.visible && last.visible).toBe(true);
  expect(Math.abs(middle.x - first.x)).toBeGreaterThan(width * .25);
  expect(Math.abs(last.x - middle.x)).toBeGreaterThan(width * .1);
  expect(middle.bend).toBeGreaterThan(.01);
  await page.evaluate(() => (window as Window & { __readerTurnAnimation?: Animation }).__readerTurnAnimation?.finish());
  await expect(page.locator(".page-turn-sheet")).toHaveCount(0);
  expect(await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches)).toBe(false);
});

test("EPUB turn remains animated when moving into the next chapter", async ({page}) => {
  await mockCloud(page,true); await page.goto("/"); await login(page);
  await page.locator("#file-input").setInputFiles({name:"Chapters.epub",mimeType:"application/epub+zip",buffer:await multiChapterFixture()});
  await expect(page.locator("#reader-content .epub-frame iframe")).toBeVisible();
  let crossed = false;
  for (let i=0; i<16; i++) {
    const before = await page.locator("#chapter-label").textContent();
    await page.locator("#next-button").click();
    await expect(page.locator(".page-turn-sheet")).toHaveCount(1);
    await expect(page.locator(".page-turn-preview")).toHaveAttribute("data-ready","true");
    await expect(page.locator(".page-turn-sheet")).toHaveCount(0);
    const after = await page.locator("#chapter-label").textContent();
    if (before === "First chapter" && after === "Second chapter") { crossed = true; break; }
  }
  expect(crossed).toBe(true);
  await expect(page.frameLocator("#reader-content .epub-frame iframe").locator("body")).toContainText("Second chapter");
});

test("EPUB turn keeps its current-page cover hidden until typography is stable", async ({page}) => {
  await mockCloud(page,true);
  // Install the font gate before app startup: on coarse pointers the adjacent
  // rendition is preloaded shortly after opening a book, before the first turn.
  await page.addInitScript(() => {
    type Gate = { promise: Promise<FontFaceSet>; release: (fonts: FontFaceSet) => void };
    const topWindow = window.top as (Window & { __readerFontGate?: Gate }) | null;
    if (topWindow && !topWindow.__readerFontGate) {
      let release!: (fonts: FontFaceSet) => void;
      const promise = new Promise<FontFaceSet>(resolve => { release = resolve; });
      Object.defineProperty(topWindow, "__readerFontGate", { configurable: true, value: { promise, release } });
    }
    const gate = topWindow?.__readerFontGate;
    if (gate) Object.defineProperty(document, "fonts", { configurable: true, value: { ready: gate.promise } });
  });
  await page.goto("/"); await login(page);
  await page.locator("#file-input").setInputFiles({name:"Stable type.epub",mimeType:"application/epub+zip",buffer:await epubFixture()});
  await expect(page.locator("#reader-content .epub-frame iframe")).toBeVisible();
  await page.locator("#next-button").click();
  const preview = page.locator(".page-turn-preview");
  await expect(preview).toBeAttached();
  await expect(preview).not.toHaveAttribute("data-ready", "true");
  await expect(preview).toHaveCSS("visibility", "hidden");

  await page.evaluate(() => {
    const gate = (window as Window & { __readerFontGate?: { release: (fonts: FontFaceSet) => void } }).__readerFontGate;
    gate?.release(document.fonts);
  });
  await expect(preview).toHaveAttribute("data-ready", "true");
  await expect(preview).toHaveCSS("visibility", "visible");
  const typography = await page.locator("#reader-content .epub-frame iframe, .page-turn-preview .epub-frame iframe").evaluateAll(frames => frames.map(frame => {
    const body = (frame as HTMLIFrameElement).contentDocument!.body;
    const style = getComputedStyle(body);
    return { fontSize: style.fontSize, textSizeAdjust: style.textSizeAdjust };
  }));
  expect(typography).toHaveLength(2);
  expect(new Set(typography.map(value => value.fontSize)).size).toBe(1);
  expect(typography.every(value => value.textSizeAdjust === "100%")).toBe(true);
  await expect(page.locator(".page-turn-sheet")).toHaveCount(0);
});

test("EPUB turn reveals only the settled real destination", async ({page}) => {
  await mockCloud(page,true); await page.goto("/"); await login(page);
  await page.locator("#file-input").setInputFiles({name:"Continuous turn.epub",mimeType:"application/epub+zip",buffer:await multiChapterFixture()});
  const realFrame = page.locator("#reader-content .epub-frame iframe");
  await expect(realFrame).toBeVisible();
  let crossedChapter = false;
  let settledDestination = "";
  for (let turn = 0; turn < 16; turn++) {
    const beforeChapter = (await page.locator("#chapter-label").textContent()) ?? "";
    const beforePosition = (await page.locator("#position-label").textContent()) ?? "";
    const beforeDocument = await epubDocumentText(realFrame);
    expect(beforeDocument).not.toBe("");

    await page.locator("#next-button").click();
    const cover = page.locator(".page-turn-preview");
    await expect(cover).toHaveAttribute("data-ready", "true");
    // The animated layer must remain the page/chapter the reader is leaving.
    // A speculative adjacent rendition fails this assertion at a spine edge.
    expect(await epubDocumentText(cover.locator("iframe"))).toBe(beforeDocument);

    await expect(cover).toHaveAttribute("data-destination-ready", "true");
    const hiddenDestinationDocument = await epubDocumentText(realFrame);
    await expect(cover).toHaveClass(/page-turn-sheet/);
    await expect(cover).toHaveCount(0);
    const settledChapter = (await page.locator("#chapter-label").textContent()) ?? "";
    settledDestination = (await page.locator("#position-label").textContent()) ?? "";
    expect(`${settledChapter}|${settledDestination}`).not.toBe(`${beforeChapter}|${beforePosition}`);
    if (beforeChapter === "First chapter" && settledChapter === "Second chapter") {
      expect(hiddenDestinationDocument).not.toBe(beforeDocument);
      expect(hiddenDestinationDocument).toContain("Second chapter");
      crossedChapter = true;
      break;
    }
  }
  expect(crossedChapter).toBe(true);
  await page.waitForTimeout(900);
  expect(await page.locator("#position-label").textContent()).toBe(settledDestination);
  expect(await page.locator("#chapter-label").textContent()).toBe("Second chapter");
});
