import { admin, required } from "./billing.ts";

export type PaddleEnvironment = "sandbox" | "live";

export function paddleEnvironment(): PaddleEnvironment {
  const value = required("PADDLE_ENVIRONMENT");
  if (value !== "sandbox" && value !== "live") {
    throw new Error("backend_not_configured");
  }
  return value;
}

export function paddleApiBase(environment = paddleEnvironment()): string {
  return environment === "sandbox"
    ? "https://sandbox-api.paddle.com"
    : "https://api.paddle.com";
}

export async function paddleRequest<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  if (!/^\/[a-z0-9/_-]+(?:\?.*)?$/i.test(path)) {
    throw new Error("invalid_paddle_path");
  }
  const environment = paddleEnvironment();
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${required("PADDLE_API_KEY")}`);
  headers.set("Paddle-Version", "1");
  headers.set("Accept", "application/json");
  if (init.body != null) headers.set("Content-Type", "application/json");
  const response = await fetch(`${paddleApiBase(environment)}${path}`, {
    ...init,
    headers,
    signal: init.signal ?? AbortSignal.timeout(8_000),
  });
  const payload = await response.json().catch(() => null) as T | null;
  if (!response.ok || payload == null) {
    console.error("Paddle API request failed", {
      environment,
      path: path.split("?")[0],
      status: response.status,
    });
    throw new Error("paddle_provider_unavailable");
  }
  return payload;
}

export function configuredPrice(period: "monthly" | "annual"): string {
  const key = period === "monthly"
    ? "PADDLE_MONTHLY_PRICE_ID"
    : "PADDLE_ANNUAL_PRICE_ID";
  const value = required(key);
  if (!/^pri_[a-z0-9]{26}$/.test(value)) {
    throw new Error("backend_not_configured");
  }
  return value;
}

export function normalizePaddleBillingPeriod(
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const items = Array.isArray(payload.items) ? payload.items : [];
  const periods = new Map([
    [configuredPrice("monthly"), "monthly"],
    [configuredPrice("annual"), "annual"],
  ]);
  const pricedItems = items.filter((item) => {
    if (!item || typeof item !== "object") return false;
    const quantity = Number((item as Record<string, unknown>).quantity);
    return Number.isFinite(quantity) && quantity > 0;
  }) as Record<string, unknown>[];
  const matching = pricedItems.flatMap((item) => {
    const price = item.price && typeof item.price === "object"
      ? item.price as Record<string, unknown>
      : {};
    const period = periods.get(String(price.id));
    return period ? [period] : [];
  });
  const unique = [...new Set(matching)];
  if (unique.length !== 1) return payload;

  const customData =
    payload.custom_data && typeof payload.custom_data === "object" &&
      !Array.isArray(payload.custom_data)
      ? payload.custom_data as Record<string, unknown>
      : {};
  return {
    ...payload,
    custom_data: {
      ...customData,
      autumn_effective_billing_period: unique[0],
    },
  };
}

export function checkoutBaseUrl(): URL {
  const value = required("PADDLE_CHECKOUT_URL");
  const url = new URL(value);
  if (
    url.protocol !== "https:" || url.username || url.password || url.search ||
    url.hash
  ) {
    throw new Error("backend_not_configured");
  }
  return url;
}

export function transactionCheckoutUrl(
  value: unknown,
  transactionId: string,
): string {
  const base = checkoutBaseUrl();
  let checkout: URL;
  try {
    checkout = typeof value === "string" ? new URL(value) : new URL(base);
  } catch {
    throw new Error("paddle_provider_unavailable");
  }
  if (
    checkout.protocol !== "https:" || checkout.origin !== base.origin ||
    checkout.pathname !== base.pathname
  ) {
    throw new Error("paddle_provider_unavailable");
  }
  checkout.searchParams.set("_ptxn", transactionId);
  checkout.searchParams.set(
    "paddle_client_token",
    required("PADDLE_CLIENT_TOKEN"),
  );
  checkout.searchParams.set("paddle_environment", paddleEnvironment());
  return checkout.toString();
}

export async function verifyPaddleSignature(
  rawBody: string,
  signatureHeader: string | null,
  secret = required("PADDLE_WEBHOOK_SECRET"),
  nowMs = Date.now(),
): Promise<boolean> {
  if (!signatureHeader || rawBody.length > 1_000_000) return false;
  let timestamp: string | null = null;
  const signatures: string[] = [];
  for (const part of signatureHeader.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    const value = rest.join("=");
    if (key === "ts") timestamp = value;
    if (key === "h1" && /^[0-9a-f]{64}$/i.test(value)) {
      signatures.push(value.toLowerCase());
    }
  }
  if (!timestamp || !/^\d{10}$/.test(timestamp) || signatures.length === 0) {
    return false;
  }
  const seconds = Number(timestamp);
  if (
    !Number.isSafeInteger(seconds) ||
    Math.abs(Math.floor(nowMs / 1000) - seconds) > 5
  ) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = new Uint8Array(
    await crypto.subtle.sign(
      "HMAC",
      key,
      new TextEncoder().encode(`${timestamp}:${rawBody}`),
    ),
  );
  const expected = [...digest].map((value) =>
    value.toString(16).padStart(2, "0")
  ).join("");
  return signatures.some((signature) => constantTimeEqual(expected, signature));
}

function constantTimeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index++) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

export async function paddleCustomerForUser(userId: string): Promise<{
  provider: string | null;
  customerId: string | null;
  subscriptionId: string | null;
  environment?: string | null;
}> {
  const { data, error } = await admin().rpc("billing_customer", {
    p_user: userId,
  });
  if (error) throw new Error("billing_identity_unavailable");
  if (!data || typeof data !== "object") {
    return { provider: null, customerId: null, subscriptionId: null };
  }
  const value = data as Record<string, unknown>;
  return {
    provider: typeof value.provider === "string" ? value.provider : null,
    customerId: typeof value.customerId === "string" ? value.customerId : null,
    subscriptionId: typeof value.subscriptionId === "string"
      ? value.subscriptionId
      : null,
    environment: typeof value.environment === "string"
      ? value.environment
      : null,
  };
}

export function noStoreJson(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}
