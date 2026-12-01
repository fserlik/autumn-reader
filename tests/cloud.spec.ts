import { test, expect } from "@playwright/test";
import { mockCloud, login, bookId, epubFixture, setTestOffline } from "./helpers/cloud";
test.beforeEach(async ({ page }) => { await page.addInitScript(() => localStorage.setItem("autumn-language", "es")); });

test("welcome confirms local access and keeps its library after restart", async ({ page }) => {
  const cloud = await mockCloud(page, true);
  await page.goto("/");
  await expect(page.locator("#auth-welcome-actions")).toBeVisible();
  await expect(page.locator("#auth-heading")).toBeHidden();
  await page.locator("#auth-start-offline").click();
  const dialog = page.locator("#auth-offline-confirm");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("h2")).toHaveText("No podrás sincronizar tus libros entre dispositivos. ¿Quieres continuar?");
  await dialog.locator("#auth-offline-back").click();
  await expect(dialog).toBeHidden();
  await page.locator("#auth-start-offline").click();
  await dialog.locator("#auth-offline-continue").click();
  await expect(page.locator(".shell")).toBeVisible();
  await expect(page.locator("#view-library")).toBeVisible();
  await page.locator("#file-input").setInputFiles({ name: "Local.epub", mimeType: "application/epub+zip", buffer: await epubFixture("guest") });
  await expect(page.locator("#reader-content .epub-frame iframe")).toBeVisible();
  await page.reload();
  await expect(page.locator("#auth-entry")).toBeHidden();
  await page.locator('.nav-button[data-view="library"]').click();
  await expect(page.locator("#library-list .book-title")).toHaveText("Cloud EPUB");
  expect(cloud.uploads).toBe(0);
  expect(cloud.syncCount).toBe(0);
  await page.locator('.nav-button[data-view="settings"]').click();
  await page.locator("#settings-account-tab").click();
  await expect(page.locator("#account-logout")).toHaveText("Iniciar sesión");
  await page.locator("#account-logout").click();
  await login(page);
  await expect(page.locator("#library-list .book-title")).toHaveCount(0);
});

test("local imports remain available offline without uploading or enqueueing cloud changes", async ({ page, context }) => {
  const cloud = await mockCloud(page, true);
  await page.goto("/");
  await login(page);
  await page.locator('.nav-button[data-view="settings"]').click();
  await expect(page.locator("#settings-plan .plan-storage")).toContainText("0 MB de 500 MB");
  await setTestOffline(page,true);
  const files = await Promise.all([1, 2, 3].map(async i => ({name:`Local ${i}.epub`, mimeType:"application/epub+zip", buffer:await epubFixture(`local-${i}`)})));
  await page.locator("#file-input").setInputFiles(files);
  await expect(page.locator("#reader-content .epub-frame iframe")).toBeVisible();
  await page.locator("#desktop-reader-back:visible, #back-button:visible").click();
  await page.locator('.nav-button[data-view="library"]').click();
  await expect(page.locator("#library-list .book-title")).toHaveCount(3);
  await expect(page.locator("#library-list .cloud-badge.state-local")).toHaveCount(3);
  expect(cloud.uploads).toBe(0);
  expect(cloud.syncCount).toBe(0);
  await setTestOffline(page,false);
  await page.locator('.nav-button[data-view="settings"]').click();
  await page.locator("#settings-account-tab").click();
  await page.locator("#account-logout").click();
  await login(page,"b@example.org");
  await expect(page.locator("#library-list .book-title")).toHaveCount(0);
});
test("account library warms metadata once; EPUB reads offline, queues changes and survives reload", async ({
  page,
  context,
}) => {
  const cloud = await mockCloud(page);
  await page.goto("/");
  await login(page);
  await expect(page.locator("#library-list .book-title")).toHaveCount(1);
  await expect.poll(() => cloud.downloads).toBe(1);
  await page.locator("#library-list .book-title").click();
  await expect(page.locator("#reader-content .epub-frame iframe")).toBeVisible();
  await expect(
    page.frameLocator("#reader-content .epub-frame iframe").locator("h1"),
  ).toHaveText("Cloud chapter");
  expect(cloud.downloads).toBe(1);
  await setTestOffline(page,true);
  await page.locator("#next-button").click();
  await page.locator("#desktop-reader-back:visible, #back-button:visible").click();
  await page.locator("#view-library .book-menu summary").first().click();
  await page.locator("#view-library .book-menu-options").first().getByRole("button", { name: "Favorito" }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<number>((resolve, reject) => {
            const r = indexedDB.open("autumn-reader");
            r.onsuccess = () => {
              const db = r.result;
              const tx = db.transaction("pending_sync_operations", "readonly");
              const all = tx.objectStore("pending_sync_operations").getAll();
              all.onsuccess = () => resolve(all.result.length);
              tx.oncomplete = () => db.close();
            };
            r.onerror = () => reject(r.error);
          }),
      ),
    )
    .toBeGreaterThan(0);
  await page.reload();
  await page.locator('.nav-button[data-view="library"]').click();
  await page.locator("#library-list .book-title").click();
  await expect(page.locator("#reader-content .epub-frame iframe")).toBeVisible();
  expect(cloud.downloads).toBe(1);
  await setTestOffline(page,false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect.poll(() => cloud.syncCount).toBeGreaterThan(0);
  await page.locator("#desktop-reader-back:visible, #back-button:visible").click();
  cloud.stalled = true;
  const start = Date.now();
  await page.locator("#library-list .book-title").click();
  await expect(page.locator("#reader-content .epub-frame iframe")).toBeVisible();
  expect(Date.now() - start).toBeLessThan(1400);
  expect(cloud.downloads).toBe(1);
});
test("offline logout and another account hide the first account's cached file and notes", async ({
  page,
  context,
}) => {
  const cloud = await mockCloud(page);
  await page.goto("/");
  await login(page);
  await page.locator("#library-list .book-title").click();
  await expect(page.locator("#reader-content .epub-frame iframe")).toBeVisible();
  await setTestOffline(page,true);
  await page.locator("#desktop-reader-back:visible, #back-button:visible").click();
  await page.locator('.nav-button[data-view="settings"]').click();
  await page.locator("#settings-account-tab").click();
  await page.locator("#account-logout").click();
  await expect(page.locator("#auth-entry")).toBeVisible();
  await expect(page.locator(".shell")).toBeHidden();
  await setTestOffline(page,false);
  await login(page, "b@example.org");
  await expect(page.locator("#library-list .book-title")).toHaveCount(0);
  expect(cloud.downloads).toBe(1);
  await page.evaluate((id) => {
    location.hash = `/books/${id}`;
  }, bookId);
  await expect(page.locator("#view-details h2")).toHaveText("Cloud EPUB");
  await expect(page.locator("#view-details")).toContainText(
    "solo se abre desde tu biblioteca autorizada",
  );
  expect(cloud.downloads).toBe(1);
});

test("entry precedes the library, settings only contains logout, and profile editing lives in its own tab", async ({ page }, testInfo) => {
  await mockCloud(page);
  await page.goto("/");
  await expect(page.locator("#auth-entry")).toBeVisible();
  await expect(page.locator(".shell")).toBeHidden();
  await expect(page.locator("#auth-start-login")).toBeVisible();
  await expect(page.locator("#auth-start-offline")).toBeVisible();
  await expect(page.locator("#auth-google-block")).toBeHidden();
  await expect(page.locator("#email-token-form")).toBeHidden();
  await expect(page.locator("#auth-local, #auth-verify, .drive-panel")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  await page.screenshot({ path: testInfo.outputPath("entry.png"), fullPage: true });
  await login(page);
  await page.locator('.nav-button[data-view="settings"]').click();
  await page.getByRole("tab", { name: "Cuenta" }).click();
  await expect(page.locator("#account-logout")).toBeVisible();
  await expect(page.locator("#view-settings #account-form, #view-settings #email-token-form, #view-settings #profile-form")).toHaveCount(0);
  await expect(page.locator('.nav-button[data-view="community"]')).toHaveCount(0);
  await page.locator('.nav-button[data-view="profile"]').click();
  await page.locator("#profile-edit").click();
  await expect(page.locator("#view-profile #profile-form")).toBeVisible();
  await page.reload();
  await expect(page.locator("#auth-entry")).toBeHidden();
  await expect(page.locator(".shell")).toBeVisible();
});

test("Google sign-in completes a PKCE authorization request with the current web callback", async ({ page }) => {
  await mockCloud(page, true);
  await page.route("https://autumn-test.supabase.co/auth/v1/authorize**", async route => {
    const authorization = new URL(route.request().url());
    const redirect = new URL(authorization.searchParams.get("redirect_to")!);
    redirect.searchParams.set("code", "google-auth-code");
    await route.fulfill({ status: 302, headers: { Location: redirect.toString() } });
  });
  await page.goto("/");
  await page.locator("#auth-start-login").click();
  const requestPromise = page.waitForRequest(request => request.url().includes("/auth/v1/authorize"));
  await page.getByRole("button", { name: "Continuar con Google" }).click();
  const request = await requestPromise;
  const authorization = new URL(request.url());
  expect(authorization.searchParams.get("provider")).toBe("google");
  expect(authorization.searchParams.get("code_challenge_method")).toBe("s256");
  const redirect = new URL(authorization.searchParams.get("redirect_to")!);
  expect(redirect.origin).toBe(new URL(page.url()).origin);
  expect(redirect.searchParams.get("sb_flow_id")).toMatch(/^[a-zA-Z0-9_-]{8,64}$/);
  await expect(page.locator("#auth-entry")).toBeHidden();
  await expect(page.locator(".shell")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("autumn-google-oauth-flow"))).toBeNull();
});

test("registration verifies email and recovery requires a new password before entering", async ({ page }, testInfo) => {
  const cloud = await mockCloud(page);
  await page.goto("/");
  await page.locator("#auth-start-login").click();
  await page.locator("#auth-register-tab").click();
  await expect(page.locator("#auth-heading")).toHaveText("Crea tu cuenta");
  await page.screenshot({ path: testInfo.outputPath("registration.png"), fullPage: true });
  await page.locator('#account-form [name="username"]').fill("autumn_user");
  await page.locator('#account-form [name="email"]').fill("a@example.org");
  await page.locator('#account-form [name="password"]').fill("test-password");
  await page.locator("#auth-submit").click();
  await expect(page.locator("#email-token-form")).toBeVisible();
  await expect(page.locator(".shell")).toBeHidden();
  await page.screenshot({ path: testInfo.outputPath("verification.png"), fullPage: true });
  expect(cloud.registeredUsername).toBe("autumn_user");
  await expect(page.locator("#email-token-form select")).toHaveCount(0);
  await page.reload();
  await expect(page.locator("#email-token-form")).toBeVisible();
  await expect(page.locator('#email-token-form [name="email"]')).toHaveCount(0);
  await expect(page.locator("#auth-code-email")).toHaveText("a@example.org");
  await page.locator('#email-token-form [name="token"]').fill("123456");
  await page.locator('#email-token-form button[type="submit"]').click();
  await expect.poll(() => cloud.verifyRequests[0]).toMatchObject({email:"a@example.org", token:"123456", type:"email"});
  await expect(page.locator("#auth-heading")).toHaveText("Correo verificado");
  await page.locator("#auth-complete").click();
  await expect(page.locator("#auth-entry")).toBeHidden();
  await expect(page.locator("#view-library")).toBeVisible();
  await page.locator('.nav-button[data-view="settings"]').click();
  await page.getByRole("tab", { name: "Cuenta" }).click();
  await page.locator("#account-logout").click();
  await expect(page.locator("#auth-entry")).toBeVisible();
  if (await page.locator("#auth-start-login").isVisible()) await page.locator("#auth-start-login").click();
  await page.locator("#auth-recover").click();
  await page.locator('#account-form [name="email"]').fill("a@example.org");
  await expect(page.locator('#account-form [name="password"]')).toBeDisabled();
  await page.locator("#auth-submit").click();
  await expect(page.locator("#email-token-form")).toBeVisible();
  await page.locator('#email-token-form [name="token"]').fill("654321");
  await page.locator('#email-token-form button[type="submit"]').click();
  await expect.poll(() => cloud.verifyTypes).toEqual(["email", "recovery"]);
  await expect.poll(() => cloud.verifyRequests[1]).toMatchObject({email:"a@example.org", token:"654321", type:"recovery"});
  await expect(page.locator("#password-form")).toBeVisible();
  await expect(page.locator(".shell")).toBeHidden();
  await page.locator('#password-form [name="password"]').fill("new-test-password");
  await page.locator('#password-form button[type="submit"]').click();
  await expect(page.locator("#auth-heading")).toHaveText("Correo verificado");
  await page.locator("#auth-complete").click();
  await expect(page.locator("#auth-entry")).toBeHidden();
});

test("verification resends are rate-limited in the UI and stop after three attempts", async ({ page }) => {
  const cloud = await mockCloud(page);
  await page.goto("/");
  await page.locator("#auth-start-login").click();
  await page.locator("#auth-register-tab").click();
  await page.locator('#account-form [name="username"]').fill("autumn_user");
  await page.locator('#account-form [name="email"]').fill("a@example.org");
  await page.locator('#account-form [name="password"]').fill("test-password");
  await page.locator("#auth-submit").click();

  const resend = page.locator("#auth-resend");
  await expect(resend).toBeDisabled();
  await expect(resend).toContainText("Reenviar en");
  await expect(page.locator("#auth-resend-note")).toHaveText("Reenvíos disponibles: 3");

  for (let attempt = 1; attempt <= 3; attempt++) {
    await page.evaluate(() => {
      const key = "autumn-verification-resend-state";
      const state = JSON.parse(localStorage.getItem(key)!);
      state.availableAt = Date.now() - 1;
      localStorage.setItem(key, JSON.stringify(state));
    });
    await page.reload();
    await expect(resend).toBeEnabled();
    await resend.click();
    await expect.poll(() => cloud.resendRequests.length).toBe(attempt);
    await expect.poll(() => cloud.resendRequests.at(-1)).toMatchObject({
      email: "a@example.org",
      type: "signup",
    });
    await expect(page.locator("#account-message")).toHaveText("Enviamos un nuevo código.");
  }

  await expect(resend).toBeDisabled();
  await expect(resend).toHaveText("Límite de reenvíos alcanzado");
  await expect(page.locator("#auth-resend-note")).toHaveText("Alcanzaste el límite de 3 reenvíos.");
  await page.reload();
  await expect(resend).toBeDisabled();
  expect(cloud.resendRequests).toHaveLength(3);
});

test("recovery resend requests a new recovery email", async ({ page }) => {
  const cloud = await mockCloud(page);
  await page.goto("/");
  await expect(page.locator("#auth-start-login")).toBeVisible();
  if (await page.locator("#auth-start-login").isVisible()) await page.locator("#auth-start-login").click();
  await page.locator("#auth-recover").click();
  await page.locator('#account-form [name="email"]').fill("a@example.org");
  await page.locator("#auth-submit").click();
  await expect.poll(() => cloud.recoveryRequests).toBe(1);
  await expect(page.locator("#email-token-form")).toBeVisible();
  await page.evaluate(() => {
    const key = "autumn-verification-resend-state";
    const state = JSON.parse(localStorage.getItem(key)!);
    state.availableAt = Date.now() - 1;
    localStorage.setItem(key, JSON.stringify(state));
  });
  await page.reload();
  await page.locator("#auth-resend").click();
  await expect.poll(() => cloud.recoveryRequests).toBe(2);
  expect(cloud.resendRequests).toHaveLength(0);
});

test("an unconfirmed login resumes signup verification without offering an email type choice", async ({page}) => {
  const cloud = await mockCloud(page);
  await page.route("https://autumn-test.supabase.co/auth/v1/token**", route => route.fulfill({ status:400, contentType:"application/json", headers:{"Access-Control-Allow-Origin":"*","Access-Control-Expose-Headers":"X-Supabase-Api-Version","X-Supabase-Api-Version":"2024-01-01"}, body:JSON.stringify({code:"email_not_confirmed",msg:"Email not confirmed"}) }));
  await page.goto("/");
  await page.locator("#auth-start-login").click();
  await page.locator('#account-form [name="email"]').fill("a@example.org");
  await page.locator('#account-form [name="password"]').fill("test-password");
  await page.locator("#auth-submit").click();
  await expect(page.locator("#auth-heading")).toHaveText("Revisa tu correo");
  await expect(page.locator("#email-token-form select, #auth-local, #auth-verify")).toHaveCount(0);
  await page.locator('#email-token-form [name="token"]').fill("signup-token-hash");
  await page.locator('#email-token-form button[type="submit"]').click();
  await expect(page.locator("#auth-heading")).toHaveText("Correo verificado");
  await page.locator("#auth-complete").click();
  await expect(page.locator("#auth-entry")).toBeHidden();
  expect(cloud.verifyTypes).toEqual(["signup"]);
  expect(cloud.verifyRequests[0]).toMatchObject({token_hash:"signup-token-hash", type:"signup"});
});

test("a remembered expired account can open its downloaded EPUB after an offline restart", async ({ page, context }) => {
  const cloud = await mockCloud(page);
  await page.goto("/");
  await login(page);
  await page.locator("#library-list .book-title").click();
  await expect(page.locator("#reader-content .epub-frame iframe")).toBeVisible();
  await setTestOffline(page,true);
  await page.evaluate(() => { localStorage.removeItem("autumn-auth"); });
  await page.reload();
  await expect(page.locator("#auth-entry")).toBeHidden();
  await page.locator('.nav-button[data-view="library"]').click();
  await page.locator("#library-list .book-title").click();
  await expect(page.locator("#reader-content .epub-frame iframe")).toBeVisible();
  expect(cloud.downloads).toBe(1);
});
