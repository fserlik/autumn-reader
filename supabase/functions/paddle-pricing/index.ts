import { admin, authenticatedUser } from "../_shared/billing.ts";
import { cors, json, originAllowed } from "../_shared/billing.ts";
import {
  configuredPrice,
  paddleEnvironment,
  paddleRequest,
} from "../_shared/paddle.ts";

type PricingPreview = {
  data?: {
    currency_code?: string;
    address?: { country_code?: string | null };
    details?: {
      line_items?: Array<{
        price?: { id?: string; billing_cycle?: { interval?: string } | null };
        formatted_unit_totals?: { total?: string; tax?: string };
      }>;
    };
  };
};

Deno.serve(async request => {
  if (!originAllowed(request)) return json(request, { code: "forbidden" }, 403);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(request) });
  if (request.method !== "POST") return json(request, { code: "method_not_allowed" }, 405);
  try {
    const userId = await authenticatedUser(request);
    if (!userId) return json(request, { code: "session_expired" }, 401);
    const environment = paddleEnvironment();
    const customer = await admin().rpc("billing_customer", { p_user: userId });
    const customerData = customer.data && typeof customer.data === "object"
      ? customer.data as Record<string, unknown>
      : {};
    // A customer ID only exists within the Paddle environment that created it.
    // Do not send a Sandbox customer to Live preview (or vice versa), and do
    // not treat another provider's billing identity as a Paddle customer.
    const customerId = !customer.error &&
        customerData.provider === "paddle" &&
        customerData.environment === environment &&
        typeof customerData.customerId === "string" &&
        /^ctm_[a-z0-9]{26}$/.test(customerData.customerId)
      ? customerData.customerId
      : undefined;
    const forwarded = request.headers.get("x-forwarded-for")?.split(",").map(value => value.trim()).filter(Boolean) ?? [];
    const clientIp = request.headers.get("cf-connecting-ip") ?? forwarded.at(-1);
    const addressCountry = request.headers.get("cf-ipcountry")?.toUpperCase();
    const location = customerId
      ? { customer_id: customerId }
      : clientIp
        ? { customer_ip_address: clientIp }
        : addressCountry && /^[A-Z]{2}$/.test(addressCountry)
          ? { address: { country_code: addressCountry } }
          : {};

    const response = await paddleRequest<PricingPreview>("/pricing-preview", {
      method: "POST",
      body: JSON.stringify({
        items: [
          { price_id: configuredPrice("monthly"), quantity: 1 },
          { price_id: configuredPrice("annual"), quantity: 1 },
        ],
        ...location,
      }),
    });
    const lines = response.data?.details?.line_items ?? [];
    const prices: Record<string, { amount: string; tax: string }> = {};
    for (const line of lines) {
      const period = line.price?.billing_cycle?.interval === "month" ? "monthly"
        : line.price?.billing_cycle?.interval === "year" ? "annual" : null;
      if (!period || !line.price?.id || line.formatted_unit_totals?.total == null) continue;
      if (line.price.id !== configuredPrice(period)) continue;
      prices[period] = {
        amount: line.formatted_unit_totals.total,
        tax: line.formatted_unit_totals.tax ?? "",
      };
    }
    if (!prices.monthly || !prices.annual) throw new Error("pricing_preview_incomplete");
    return json(request, {
      currencyCode: response.data?.currency_code ?? null,
      countryCode: response.data?.address?.country_code ?? null,
      prices,
    });
  } catch (error) {
    const code = error instanceof Error && error.message === "backend_not_configured"
      ? "backend_not_configured"
      : "billing_provider_unavailable";
    console.error("Paddle pricing preview failed", { code });
    return json(request, { code }, 503);
  }
});
