// Idempotent Paddle Live catalog setup. Requires PADDLE_LIVE_API_KEY.
// Archives superseded live prices/products only after confirming there are no
// Paddle subscriptions or transactions; never prints credentials.
const apiKey = process.env.PADDLE_LIVE_API_KEY;
if (!apiKey) throw new Error("PADDLE_LIVE_API_KEY is not configured.");

const base = "https://api.paddle.com";
async function request(path, method = "GET", payload) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Paddle-Version": "1",
      Accept: "application/json",
      ...(payload ? { "Content-Type": "application/json" } : {}),
    },
    ...(payload ? { body: JSON.stringify(payload) } : {}),
    signal: AbortSignal.timeout(15_000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code = body?.error?.code ?? body?.error?.type ?? "request_error";
    throw new Error(`${method} ${path} failed: HTTP ${response.status} (${code})`);
  }
  return body?.data;
}

const [subscriptions, transactions, products, discounts] = await Promise.all([
  request("/subscriptions?per_page=100"),
  request("/transactions?per_page=100"),
  request("/products?per_page=100&status=active&include=prices"),
  request("/discounts?per_page=100"),
]);
if (subscriptions.length || transactions.length) {
  throw new Error("Live billing records appeared; refused to archive existing catalog entries.");
}

const proMatches = products.filter((product) => product.name === "Autumn Pro");
if (proMatches.length !== 1) {
  throw new Error(`Expected exactly one active Autumn Pro product; found ${proMatches.length}.`);
}
const pro = proMatches[0];
const desired = [
  {
    key: "monthly",
    name: "Autumn Pro Monthly",
    description: "Autumn Pro monthly subscription, USD 3.99, 10 GB cloud storage and unlimited devices.",
    amount: "399",
    interval: "month",
  },
  {
    key: "annual",
    name: "Autumn Pro Annual",
    description: "Autumn Pro annual subscription, USD 34.99, 10 GB cloud storage and unlimited devices.",
    amount: "3499",
    interval: "year",
  },
];
const priceIds = {};
for (const plan of desired) {
  const matches = (pro.prices ?? []).filter((price) =>
    price.status === "active" && price.unit_price?.amount === plan.amount &&
    price.unit_price?.currency_code === "USD" &&
    price.billing_cycle?.interval === plan.interval &&
    price.billing_cycle?.frequency === 1
  );
  if (matches.length > 1) {
    throw new Error(`Duplicate active ${plan.key} target prices found; refusing to choose one.`);
  }
  const price = matches[0] ?? await request("/prices", "POST", {
    product_id: pro.id,
    description: plan.description,
    name: plan.name,
    unit_price: { amount: plan.amount, currency_code: "USD" },
    billing_cycle: { interval: plan.interval, frequency: 1 },
    tax_mode: "location",
  });
  priceIds[plan.key] = price.id;
}

await request(`/products/${pro.id}`, "PATCH", {
  description: "Autumn Pro subscription with 10 GB of cloud storage, unlimited devices, offline reading, notes and highlights, and all Premium features.",
});

// Superseded catalog entries are archived, not deleted. They have no live
// transactions or subscriptions, verified immediately above.
for (const product of products) {
  for (const price of product.prices ?? []) {
    if (price.status !== "active") continue;
    const isDesired = product.id === pro.id &&
      Object.values(priceIds).includes(price.id);
    if (!isDesired) {
      await request(`/prices/${price.id}`, "PATCH", { status: "archived" });
    }
  }
  if (product.id !== pro.id) {
    await request(`/products/${product.id}`, "PATCH", { status: "archived" });
  }
}

const checkoutUrl = await request("/settings/checkout-url");
if (checkoutUrl?.default_url !== "https://autumnreader.lat/checkout.html") {
  await request("/settings/checkout-url", "PATCH", {
    default_url: "https://autumnreader.lat/checkout.html",
  });
}

const code = "ARLIVE100";
const existingDiscount = discounts.find((discount) => discount.code === code);
let discount;
if (existingDiscount) {
  const matches = existingDiscount.status === "active" &&
    existingDiscount.type === "percentage" && existingDiscount.amount === "100" &&
    existingDiscount.recur === true &&
    existingDiscount.maximum_recurring_intervals === 1 &&
    existingDiscount.usage_limit === 1 &&
    desired.every((plan) => existingDiscount.restrict_to?.includes(priceIds[plan.key]));
  if (!matches) throw new Error("ARLIVE100 exists with different terms; refusing to overwrite it.");
  discount = existingDiscount;
} else {
  discount = await request("/discounts", "POST", {
    description: "One redemption, first billing period only; authorized Live checkout test. Cancel test subscription before renewal.",
    code,
    enabled_for_checkout: true,
    type: "percentage",
    amount: "100",
    recur: true,
    maximum_recurring_intervals: 1,
    usage_limit: 1,
    restrict_to: [priceIds.monthly, priceIds.annual],
    expires_at: "2026-12-31T23:59:59Z",
  });
}

const [verifiedProducts, verifiedPrices, verifiedCheckoutUrl] = await Promise.all([
  request("/products?per_page=100&status=active&include=prices"),
  request("/prices?per_page=100&status=active"),
  request("/settings/checkout-url"),
]);
const product = verifiedProducts.find((item) => item.id === pro.id);
const exactPrices = verifiedPrices.filter((price) =>
  price.product_id === pro.id && Object.values(priceIds).includes(price.id)
);
if (!product || product.name !== "Autumn Pro" || exactPrices.length !== 2 ||
  verifiedCheckoutUrl.default_url !== "https://autumnreader.lat/checkout.html") {
  throw new Error("Live catalog verification failed after configuration.");
}

console.log(JSON.stringify({
  environment: "production",
  product: { id: pro.id, name: product.name, status: product.status, tax_category: product.tax_category },
  prices: exactPrices.map((price) => ({
    id: price.id,
    name: price.name,
    amount: price.unit_price.amount,
    currency_code: price.unit_price.currency_code,
    billing_cycle: price.billing_cycle,
    tax_mode: price.tax_mode,
    status: price.status,
  })),
  archived_product_ids: products.filter((item) => item.id !== pro.id).map((item) => item.id),
  default_payment_link: verifiedCheckoutUrl.default_url,
  test_discount: {
    id: discount.id,
    code: discount.code,
    status: discount.status,
    type: discount.type,
    amount: discount.amount,
    one_redemption: discount.usage_limit === 1,
    one_billing_period: discount.maximum_recurring_intervals === 1,
    expires_at: discount.expires_at,
  },
  credential_values_printed: false,
}, null, 2));
