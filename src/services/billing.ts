import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "@tauri-apps/api/core";
import { auth } from "./auth";
import { cloud } from "./client";

const safeBillingCodes = new Set([
  "backend_not_configured",
  "billing_portal_unavailable",
  "billing_provider_unavailable",
  "checkout_in_progress",
  "premium_already_active",
  "invalid_plan",
  "session_expired",
  "play_account_mismatch",
  "play_verification_unavailable",
  "play_purchase_sync_pending",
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
  isAndroidPlay(): boolean {
    return isTauri() && /\bAndroid\b/i.test(navigator.userAgent);
  },
  async playOffers(): Promise<{ available: boolean; offers: PlayOffer[] }> {
    if (!this.isAndroidPlay()) return { available: false, offers: [] };
    const result = await invoke<{ available: boolean; offers: PlayOffer[] }>("google_play_query_subscriptions");
    return { available: result.available === true, offers: result.offers ?? [] };
  },
  async restorePlayPurchases(): Promise<{ restored: number; pending: number }> {
    if (!this.isAndroidPlay()) return { restored: 0, pending: 0 };
    const result = await invoke<{ available: boolean; purchases: PlayPurchase[] }>("google_play_restore_purchases");
    if (!result.available) throw new Error("billing_provider_unavailable");
    return verifyPlayPurchases(result.purchases ?? []);
  },
  async buyPlayPlan(period: "monthly" | "annual"): Promise<{ restored: number; pending: number; alreadyOwned?: boolean; cancelled?: boolean }> {
    const owner = auth.requireUser();
    const accountId = await obfuscatedPlayAccountId(owner);
    const registration = await cloud().functions.invoke("google-play-register-account", { body: {} });
    if (registration.error) throw await code(registration.error, registration.data);
    const existing = await invoke<{ available: boolean; purchases: PlayPurchase[] }>("google_play_query_purchases");
    if (!existing.available) throw new Error("billing_provider_unavailable");
    const owned = (existing.purchases ?? []).filter(p => p.products?.includes("autumn_pro"));
    if (owned.some(p => p.purchaseState === 2)) return { restored: 0, pending: 1 };
    const active = owned.filter(p => p.purchaseState === 1).sort((a, b) => b.purchaseTime - a.purchaseTime)[0];
    if (active) {
      if (active.obfuscatedAccountId && active.obfuscatedAccountId !== accountId) throw new Error("play_account_mismatch");
      const result = await verifyPlayPurchases([active]);
      if (result.restored > 0) return { ...result, alreadyOwned: true };
      if (result.pending > 0) return result;
    }
    const result = await invoke<{ cancelled?: boolean; purchases?: PlayPurchase[] }>("google_play_purchase", {
      basePlanId: period,
      obfuscatedAccountId: accountId,
      oldPurchaseToken: active?.purchaseToken ?? null,
    });
    if (result.cancelled) return { restored: 0, pending: 0, cancelled: true };
    try { return await verifyPlayPurchases(result.purchases ?? []); }
    catch { throw new Error("play_purchase_sync_pending"); }
  },
  async managePlaySubscription(): Promise<void> {
    if (!this.isAndroidPlay()) throw new Error("billing_portal_unavailable");
    await invoke("google_play_manage_subscription");
  },
};

export interface PlayOffer {
  productId: string;
  basePlanId: "monthly" | "annual";
  offerToken: string;
  pricingPhases: Array<{ formattedPrice: string; currencyCode: string; priceAmountMicros: number; billingPeriod: string }>;
}
interface PlayPurchase {
  products?: string[];
  purchaseToken: string;
  purchaseState: number;
  isAcknowledged: boolean;
  isAutoRenewing: boolean;
  purchaseTime: number;
  obfuscatedAccountId: string | null;
}

async function obfuscatedPlayAccountId(owner: string): Promise<string> {
  const value = new TextEncoder().encode(`autumn-reader-user:${owner.toLowerCase()}`);
  const hash = await crypto.subtle.digest("SHA-256", value);
  return [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

async function verifyPlayPurchases(purchases: PlayPurchase[]): Promise<{ restored: number; pending: number; alreadyOwned?: boolean }> {
  let restored = 0, pending = 0;
  for (const purchase of purchases) {
    if (!purchase.products?.includes("autumn_pro")) continue;
    if (purchase.purchaseState === 2) { pending++; continue; }
    if (purchase.purchaseState !== 1 || !purchase.purchaseToken) continue;
    let verified = false;
    for (let attempt = 0; attempt < 3 && !verified; attempt++) {
      window.dispatchEvent(new Event("autumn-play-verification-started"));
      const { data, error } = await cloud().functions.invoke<{ status?: string }>("google-play-verify-purchase", {
        body: { purchaseToken: purchase.purchaseToken },
      });
      if (!error && data?.status === "pending") { pending++; verified = true; continue; }
      if (!error && data && ["active", "trialing", "past_due", "canceled"].includes(data.status ?? "")) {
        restored++;
        verified = true;
        continue;
      }
      const failure = await code(error, data);
      if (failure.message !== "play_verification_unavailable" || attempt === 2) throw failure;
      await new Promise(resolve => window.setTimeout(resolve, 500 * (attempt + 1)));
    }
  }
  if (restored > 0) window.dispatchEvent(new Event("autumn-play-entitlement-changed"));
  return { restored, pending };
}
