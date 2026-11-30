import { expect, test } from "@playwright/test";

const localized = {
  en: { incomplete: "This checkout link is incomplete", received: "Payment received", cancelled: "Checkout closed" },
  es: { incomplete: "El enlace de pago está incompleto", received: "Pago recibido", cancelled: "Checkout cerrado" },
  it: { incomplete: "Il link di pagamento è incompleto", received: "Pagamento ricevuto", cancelled: "Checkout chiuso" },
  fr: { incomplete: "Ce lien de paiement est incomplet", received: "Paiement reçu", cancelled: "Paiement fermé" },
};

test("secure checkout, confirmation and cancellation pages follow the app language and theme", async ({ page }) => {
  for (const [language, copy] of Object.entries(localized)) {
    await page.goto(`/docs/checkout.html?_ptxn=invalid&lang=${language}&theme=dark`);
    await expect(page.locator("#checkout-status")).toContainText(copy.incomplete);
    await expect(page.locator("html")).toHaveAttribute("lang", language);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    const darkSurface = await page.locator(".checkout-shell").evaluate(element => getComputedStyle(element).backgroundColor);
    await page.goto(`/docs/purchase-confirmed.html?lang=${language}&theme=dark`);
    await expect(page.locator("#checkout-title")).toHaveText(copy.received);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.goto(`/docs/checkout-cancelled.html?lang=${language}&theme=light`);
    await expect(page.locator("#checkout-title")).toHaveText(copy.cancelled);
    const lightSurface = await page.locator(".checkout-shell").evaluate(element => getComputedStyle(element).backgroundColor);
    expect(darkSurface).not.toBe(lightSurface);
  }
});

test("isolated Paddle Sandbox checkout and result pages stay localized and never claim frontend entitlement", async ({ page }) => {
  const sandboxCopy = {
    en: { incomplete: "This Sandbox checkout link is incomplete", received: "Payment received", cancelled: "Checkout closed", unverified: "only after our server verifies" },
    es: { incomplete: "El enlace de prueba está incompleto", received: "Pago recibido", cancelled: "Pago cerrado", unverified: "únicamente cuando nuestro servidor verifique" },
    it: { incomplete: "Il link Sandbox è incompleto", received: "Pagamento ricevuto", cancelled: "Pagamento chiuso", unverified: "solo dopo la verifica del pagamento" },
    fr: { incomplete: "Ce lien Sandbox est incomplet", received: "Paiement reçu", cancelled: "Paiement fermé", unverified: "uniquement après vérification du paiement" },
  };
  for (const [language, copy] of Object.entries(sandboxCopy)) {
    await page.setViewportSize({ width: 1200, height: 800 });
    await page.goto(`/docs/sandbox-checkout.html?_ptxn=invalid&lang=${language}&theme=dark`);
    await expect(page.locator("#checkout-status")).toContainText(copy.incomplete);
    await expect(page.locator("html")).toHaveAttribute("lang", language);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    const darkSurface = await page.locator(".checkout-shell").evaluate(element => getComputedStyle(element).backgroundColor);
    await expect(page.locator("[data-return-app]")).toHaveAttribute("href", "autumnreader://");

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/docs/sandbox-payment-result.html?state=confirmed&lang=${language}&theme=dark`);
    await expect(page.locator("#result-title")).toHaveText(copy.received);
    await expect(page.locator("#result-status")).toContainText(copy.unverified);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.goto(`/docs/sandbox-payment-result.html?state=cancelled&lang=${language}&theme=light`);
    await expect(page.locator("#result-title")).toHaveText(copy.cancelled);
    const lightSurface = await page.locator(".checkout-shell").evaluate(element => getComputedStyle(element).backgroundColor);
    expect(darkSurface).not.toBe(lightSurface);
    expect(await page.locator("body").evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  }
});
