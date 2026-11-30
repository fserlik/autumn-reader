// Read-only Paddle Live onboarding audit. Never prints credential values or
// notification signing secrets.
const apiKey = process.env.PADDLE_LIVE_API_KEY;
const clientToken = process.env.PADDLE_LIVE_CLIENT_TOKEN;
if (!apiKey) {
  console.log(JSON.stringify({
    environment: "live",
    api_key_configured: false,
    client_token_configured: Boolean(clientToken),
  }));
  process.exit(0);
}

const base = "https://api.paddle.com";
const paths = [
  "/",
  "/products?per_page=100&status=active&include=prices",
  "/prices?per_page=100&status=active",
  "/client-tokens?per_page=100&status=active",
  "/settings/checkout-url",
  "/notification-settings?per_page=100",
  "/checkout-domains?per_page=100",
  "/settings/tax",
  "/settings/checkout-payment-methods",
  "/settings/checkout-features",
  "/settings/balance-currency",
  "/verifications?per_page=100&verification_type=onboarding",
  "/subscriptions?per_page=100",
  "/transactions?per_page=100",
  "/discounts?per_page=100",
];

async function get(path) {
  const response = await fetch(`${base}${path}`, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Paddle-Version": "1",
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(12_000),
  });
  const body = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, body };
}

const responses = await Promise.all(paths.map(get));
function summarize(path, result) {
  if (!result.ok) {
    return {
      ok: false,
      http: result.status,
      code: result.body?.error?.code ?? result.body?.error?.type ?? "request_error",
    };
  }
  const data = result.body?.data;
  if (path === "/") {
    return {
      ok: true,
      environment: result.body?.data?.api?.environment,
      response_keys: Object.keys(result.body ?? {}),
      data_keys: Object.keys(result.body?.data ?? {}),
      api_keys: Object.keys(result.body?.data?.api ?? {}),
      caller_keys: Object.keys(result.body?.data?.caller ?? {}),
      caller_permissions: result.body?.data?.caller?.permissions,
      client_token_configured: Boolean(clientToken),
    };
  }
  if (path.startsWith("/products")) {
    return {
      ok: true,
      products: (data ?? []).map((product) => ({
        id: product.id,
        name: product.name,
        status: product.status,
        tax_category: product.tax_category,
        description: product.description,
        prices: (product.prices ?? []).map((price) => ({
          id: price.id,
          status: price.status,
          tax_mode: price.tax_mode,
          unit_price: price.unit_price,
          billing_cycle: price.billing_cycle,
        })),
      })),
    };
  }
  if (path.startsWith("/prices")) {
    return {
      ok: true,
      prices: (data ?? []).map((price) => ({
        id: price.id,
        product_id: price.product_id,
        name: price.name,
        status: price.status,
        tax_mode: price.tax_mode,
        unit_price: price.unit_price,
        billing_cycle: price.billing_cycle,
      })),
    };
  }
  if (path.startsWith("/client-tokens")) {
    return {
      ok: true,
      client_token_configured: Boolean(clientToken),
      tokens: (data ?? []).map((token) => ({
        id: token.id,
        name: token.name,
        status: token.status,
        matches_configured_token: typeof token.token === "string" &&
          token.token === clientToken,
      })),
    };
  }
  if (path.startsWith("/notification-settings")) {
    return {
      ok: true,
      destinations: (data ?? []).map((destination) => ({
        id: destination.id,
        description: destination.description,
        type: destination.type,
        host: (() => {
          try {
            return new URL(destination.destination).host;
          } catch {
            return null;
          }
        })(),
        active: destination.active,
        traffic_source: destination.traffic_source,
        subscribed_events: (destination.subscribed_events ?? []).map((event) =>
          event.name
        ),
      })),
    };
  }
  if (path.startsWith("/checkout-domains")) {
    return {
      ok: true,
      domains: (data ?? []).map(({ id, domain, status }) => ({
        id,
        domain,
        status,
      })),
    };
  }
  if (path.startsWith("/verifications")) {
    return {
      ok: true,
      verifications: (data ?? []).map((verification) => ({
        id: verification.id,
        verification_type: verification.verification_type,
        status: verification.status,
        steps: (verification.steps ?? []).map(({ key, status }) => ({
          key,
          status,
        })),
      })),
    };
  }
  if (path.startsWith("/subscriptions")) {
    const rows = data ?? [];
    const byStatus = {};
    const byPrice = {};
    for (const subscription of rows) {
      byStatus[subscription.status] = (byStatus[subscription.status] ?? 0) + 1;
      for (const item of subscription.items ?? []) {
        const priceId = item.price?.id;
        if (priceId) byPrice[priceId] = (byPrice[priceId] ?? 0) + 1;
      }
    }
    return { ok: true, count: rows.length, by_status: byStatus, by_price: byPrice };
  }
  if (path.startsWith("/transactions")) {
    const rows = data ?? [];
    const byStatus = {};
    const byPrice = {};
    for (const transaction of rows) {
      byStatus[transaction.status] = (byStatus[transaction.status] ?? 0) + 1;
      for (const item of transaction.items ?? []) {
        const priceId = item.price?.id;
        if (priceId) byPrice[priceId] = (byPrice[priceId] ?? 0) + 1;
      }
    }
    return { ok: true, count: rows.length, by_status: byStatus, by_price: byPrice };
  }
  if (path.startsWith("/discounts")) {
    return {
      ok: true,
      discounts: (data ?? []).map((discount) => ({
        id: discount.id,
        description: discount.description,
        status: discount.status,
        type: discount.type,
        amount: discount.amount,
        enabled_for_checkout: discount.enabled_for_checkout,
        recur: discount.recur,
        maximum_recurring_intervals: discount.maximum_recurring_intervals,
        usage_limit: discount.usage_limit,
        times_used: discount.times_used,
        expires_at: discount.expires_at,
        restrict_to: discount.restrict_to,
      })),
    };
  }
  return { ok: true, data: result.body?.data };
}

console.log(JSON.stringify({
  environment: "live",
  credential_values_printed: false,
  results: Object.fromEntries(
    paths.map((path, index) => [path, summarize(path, responses[index])]),
  ),
}, null, 2));
