import {
  authenticatedUser,
  cors,
  json,
  originAllowed,
} from "../_shared/billing.ts";
import {
  paddleCustomerForUser,
  paddleEnvironment,
  paddleRequest,
} from "../_shared/paddle.ts";

type PortalSession = {
  data?: {
    urls?: {
      general?: { overview?: string };
      subscriptions?: Record<string, { view_subscription?: string }>;
    };
  };
};

export async function handleRequest(request: Request): Promise<Response> {
  if (!originAllowed(request)) return json(request, { code: "forbidden" }, 403);
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors(request) });
  }
  if (request.method !== "POST") {
    return json(request, { code: "method_not_allowed" }, 405);
  }
  try {
    const userId = await authenticatedUser(request);
    if (!userId) return json(request, { code: "session_expired" }, 401);
    const environment = paddleEnvironment();
    const customer = await paddleCustomerForUser(userId);
    if (
      customer.provider !== "paddle" || customer.environment !== environment ||
      !customer.customerId || !/^ctm_[a-z0-9]{26}$/.test(customer.customerId)
    ) {
      return json(request, { code: "billing_portal_unavailable" }, 409);
    }
    const subscriptionIds = customer.subscriptionId &&
        /^sub_[a-z0-9]{26}$/.test(customer.subscriptionId)
      ? [customer.subscriptionId]
      : [];
    const body = subscriptionIds.length
      ? { subscription_ids: subscriptionIds }
      : {};
    const result = await paddleRequest<PortalSession>(
      `/customers/${customer.customerId}/portal-sessions`,
      { method: "POST", body: JSON.stringify(body) },
    );
    const url = result.data?.urls?.general?.overview ??
      (subscriptionIds.length
        ? result.data?.urls?.subscriptions?.[subscriptionIds[0]]
          ?.view_subscription
        : null);
    if (typeof url !== "string") throw new Error("portal_url_missing");
    const parsed = new URL(url);
    const allowedPortalHosts = environment === "sandbox"
      ? [
        "sandbox-customer-portal.paddle.com",
        "customer-portal.paddle.com",
        "buyer-portal.paddle.com",
      ]
      : ["customer-portal.paddle.com", "buyer-portal.paddle.com"];
    if (
      parsed.protocol !== "https:" ||
      !allowedPortalHosts.includes(parsed.hostname)
    ) {
      throw new Error("portal_url_invalid");
    }
    return json(request, { portalUrl: parsed.toString() });
  } catch (error) {
    const code = error instanceof Error ? error.message : "unknown";
    console.error("Paddle portal unavailable", {
      errorType: code === "backend_not_configured"
        ? code
        : "provider_or_identity_error",
    });
    return json(request, {
      code: code === "backend_not_configured"
        ? code
        : "billing_provider_unavailable",
    }, 503);
  }
}
