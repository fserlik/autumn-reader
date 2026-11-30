import { cloud } from "./client";

const safeBillingCodes = new Set([
  "backend_not_configured",
  "billing_portal_unavailable",
  "billing_provider_unavailable",
  "checkout_in_progress",
  "premium_already_active",
  "invalid_plan",
  "session_expired",
  "premium_already_active",
]);

function payloadCode(data: unknown): string | undefined {
  if (data && typeof data === "object" && "code" in data && typeof data.code === "string")
    return safeBillingCodes.has(data.code) ? data.code : undefined;
  return undefined;
}

async function code(error: unknown, data: unknown): Promise<Error> {
  const direct = payloadCode(data);
  if (direct) return new Error(direct);

  const context = error && typeof error === "object" && "context" in error
    ? error.context
    : undefined;

  if (context instanceof Response) {
    const responsePayload = await context.clone().json().catch(() => null);
    const responseCode = payloadCode(responsePayload);
    if (responseCode) return new Error(responseCode);
  }

  return new Error("billing_provider_unavailable");
}

async function openExternal(url: string): Promise<void> {
  let destination: URL;
  try { destination = new URL(url); } catch { throw new Error("billing_provider_unavailable"); }
  const isCheckout = destination.origin === "https://autumnreader.lat" &&
    ["/checkout.html", "/sandbox-checkout.html"].includes(destination.pathname);
  const isPortal = ["customer-portal.paddle.com", "buyer-portal.paddle.com"].includes(destination.hostname);
  if (destination.protocol !== "https:" || destination.username || destination.password || (!isCheckout && !isPortal))
    throw new Error("billing_provider_unavailable");
  if (isCheckout) {
    const lang = localStorage.getItem("autumn-language") ?? "en";
    const theme = localStorage.getItem("autumn-theme") ?? "light";
    destination.searchParams.set("lang", ["en", "es", "it", "fr"].includes(lang) ? lang : "en");
    destination.searchParams.set("theme", theme === "dark" ? "dark" : "light");
    url = destination.toString();
  }
  if ("__TAURI_INTERNALS__" in window) {
    try {
      const { openUrl } = await import("@tauri-apps/plugin-opener");
      await openUrl(url);
    } catch {
      throw new Error("billing_external_open_failed");
    }
    return;
  }
  try {
    const opened = window.open(url, "_blank", "noopener,noreferrer");
    if (!opened) window.location.assign(url);
  } catch {
    throw new Error("billing_external_open_failed");
  }
}

export const billing = {
  async checkout(billingPeriod: "monthly" | "annual"): Promise<void> {
    const { data, error } = await cloud().functions.invoke<{ checkoutUrl?: string }>("paddle-checkout", {
      body: { plan: "premium", billingPeriod, requestId: crypto.randomUUID() },
    });
    if (error || typeof data?.checkoutUrl !== "string") throw await code(error, data);
    await openExternal(data.checkoutUrl);
  },
  async paddleOffersReady(): Promise<boolean> {
    const { data, error } = await cloud().functions.invoke<{ available?: boolean }>("paddle-checkout", {
      body: { checkAvailability: true },
    });
    return !error && data?.available === true;
  },
  async paddlePrices(): Promise<{ monthly: string; annual: string } | undefined> {
    const { data, error } = await cloud().functions.invoke<{
      prices?: { monthly?: { amount?: unknown }; annual?: { amount?: unknown } };
    }>("paddle-pricing", { body: {} });
    if (error || typeof data?.prices?.monthly?.amount !== "string" || typeof data.prices.annual?.amount !== "string")
      return undefined;
    return { monthly: data.prices.monthly.amount, annual: data.prices.annual.amount };
  },
  async portal(): Promise<void> {
    const { data, error } = await cloud().functions.invoke<{ portalUrl?: string }>("paddle-portal", { body: {} });
    if (error || typeof data?.portalUrl !== "string") throw await code(error, data);
    await openExternal(data.portalUrl);
  },

};

