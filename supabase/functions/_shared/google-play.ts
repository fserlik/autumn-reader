import { admin, required } from "./billing.ts";

export const PLAY_PACKAGE = "app.autumnreader.reader";
export const PLAY_PRODUCT = "autumn_pro";
export type PlayStatus = "active" | "trialing" | "past_due" | "canceled" | "expired" | "revoked" | "pending";
export type VerifiedPlaySubscription = {
  packageName: string; productId: string; basePlanId: "monthly" | "annual";
  status: PlayStatus; start: string | null; end: string | null;
  cancelAtPeriodEnd: boolean; acknowledged: boolean; accountHash: string | null;
};

const base64url = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
const utf8 = (value: string): Uint8Array => new TextEncoder().encode(value);
const fromBase64 = (value: string): Uint8Array => {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=")), c => c.charCodeAt(0));
};
const bufferSource = (bytes: Uint8Array): ArrayBuffer => {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
};
const toHex = (bytes: Uint8Array): string => [...bytes].map(byte => byte.toString(16).padStart(2, "0")).join("");

export async function sha256(value: string): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bufferSource(utf8(value)))));
}

export async function obfuscatedAccountId(userId: string): Promise<string> {
  return sha256(`autumn-reader-user:${userId.toLowerCase()}`);
}

let cachedPublisherToken: { value: string; expiresAt: number } | null = null;
let publisherTokenFlight: Promise<string> | null = null;

function pemBytes(pem: string): Uint8Array {
  const body = pem.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, "");
  if (!body || body.length > 12000) throw new Error("play_backend_not_configured");
  return fromBase64(body);
}

async function signGoogleAssertion(): Promise<string> {
  const email = required("PLAY_BILLING_SERVICE_ACCOUNT_EMAIL");
  const privateKey = required("PLAY_BILLING_SERVICE_ACCOUNT_PRIVATE_KEY").replace(/\\n/g, "\n");
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(utf8(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const claims = base64url(utf8(JSON.stringify({
    iss: email, scope: "https://www.googleapis.com/auth/androidpublisher",
    aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 330,
  })));
  const input = `${header}.${claims}`;
  const key = await crypto.subtle.importKey("pkcs8", bufferSource(pemBytes(privateKey)), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, bufferSource(utf8(input)));
  return `${input}.${base64url(new Uint8Array(signature))}`;
}

async function googleAccessToken(): Promise<string> {
  if (cachedPublisherToken && cachedPublisherToken.expiresAt > Date.now() + 30_000) return cachedPublisherToken.value;
  if (publisherTokenFlight) return publisherTokenFlight;
  publisherTokenFlight = requestGoogleAccessToken();
  try { return await publisherTokenFlight; }
  finally { publisherTokenFlight = null; }
}

async function requestGoogleAccessToken(): Promise<string> {
  const assertion = await signGoogleAssertion();
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
  });
  if (!response.ok) throw new Error("play_auth_unavailable");
  const data = await response.json();
  if (typeof data.access_token !== "string") throw new Error("play_auth_unavailable");
  const expiresIn = typeof data.expires_in === "number" ? data.expires_in : 300;
  cachedPublisherToken = { value: data.access_token, expiresAt: Date.now() + Math.max(60, expiresIn - 60) * 1000 };
  return data.access_token;
}

export async function googlePublisherRequest(path: string, init: RequestInit = {}): Promise<Response> {
  const token = await googleAccessToken();
  return fetch(`https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PLAY_PACKAGE}/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...init.headers },
  });
}

export function mapPlayState(value: unknown, cancelAtPeriodEnd: boolean, periodEnd: string | null): PlayStatus {
  const state = String(value ?? "");
  if (state === "SUBSCRIPTION_STATE_PENDING") return "pending";
  if (state === "SUBSCRIPTION_STATE_IN_GRACE_PERIOD") return "past_due";
  if (state === "SUBSCRIPTION_STATE_ACTIVE") return "active";
  if (state === "SUBSCRIPTION_STATE_CANCELED") {
    return periodEnd && Date.parse(periodEnd) > Date.now() ? "canceled" : "expired";
  }
  if (state === "SUBSCRIPTION_STATE_EXPIRED" || state === "SUBSCRIPTION_STATE_ON_HOLD" || state === "SUBSCRIPTION_STATE_PAUSED") return "expired";
  if (state === "SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED") return "expired";
  return cancelAtPeriodEnd && periodEnd && Date.parse(periodEnd) > Date.now() ? "canceled" : "expired";
}

export function parseSubscription(payload: Record<string, unknown>): VerifiedPlaySubscription {
  const lines = Array.isArray(payload.lineItems) ? payload.lineItems as Array<Record<string, unknown>> : [];
  const line = lines.find(row => row.productId === PLAY_PRODUCT) ?? lines[0];
  const offer = line?.offerDetails && typeof line.offerDetails === "object" ? line.offerDetails as Record<string, unknown> : {};
  const autoRenew = line?.autoRenewingPlan && typeof line.autoRenewingPlan === "object" ? line.autoRenewingPlan as Record<string, unknown> : {};
  const subscriptionState = typeof payload.subscriptionState === "string" ? payload.subscriptionState : "";
  const basePlanId = offer.basePlanId;
  // SubscriptionPurchaseV2 does not return packageName; the request path is
  // already scoped to PLAY_PACKAGE. Keep rejecting an inconsistent field if
  // Google ever includes it, but do not require it in the response.
  if ((payload.packageName != null && payload.packageName !== PLAY_PACKAGE)
    || line?.productId !== PLAY_PRODUCT || (basePlanId !== "monthly" && basePlanId !== "annual"))
    throw new Error("play_product_mismatch");
  const start = typeof payload.startTime === "string" ? payload.startTime : null;
  const end = typeof line.expiryTime === "string" ? line.expiryTime : null;
  const cancelAtPeriodEnd = subscriptionState === "SUBSCRIPTION_STATE_CANCELED"
    || autoRenew.autoRenewEnabled === false;
  const ext = payload.externalAccountIdentifiers && typeof payload.externalAccountIdentifiers === "object"
    ? payload.externalAccountIdentifiers as Record<string, unknown> : {};
  return {
    packageName: PLAY_PACKAGE, productId: PLAY_PRODUCT, basePlanId,
    status: mapPlayState(subscriptionState, cancelAtPeriodEnd, end),
    start, end, cancelAtPeriodEnd,
    acknowledged: payload.acknowledgementState === "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED",
    accountHash: typeof ext.obfuscatedExternalAccountId === "string" ? ext.obfuscatedExternalAccountId : null,
  };
}

export async function fetchSubscription(token: string): Promise<VerifiedPlaySubscription> {
  if (!token || token.length > 4096 || /\s/.test(token)) throw new Error("invalid_purchase_token");
  const response = await googlePublisherRequest(`purchases/subscriptionsv2/tokens/${encodeURIComponent(token)}`);
  if (!response.ok) {
    // Google returns 400 for a syntactically valid request whose purchase token
    // is unknown/invalid, and 404/410 for tokens that are no longer available.
    if (response.status === 400 || response.status === 404 || response.status === 410)
      throw new Error("play_purchase_not_found");
    // Keep the response body (which can contain Google request metadata) out of
    // logs, but retain the HTTP status to diagnose Publisher configuration and
    // distinguish a transient outage from rejected credentials/requests.
    throw new Error(`play_publisher_http_${response.status}`);
  }
  let payload: unknown;
  try { payload = await response.json(); }
  catch { throw new Error("play_api_response_invalid"); }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("play_api_response_invalid");
  return parseSubscription(payload as Record<string, unknown>);
}

let cachedVoidedTokens: { values: Set<string>; expiresAt: number } | null = null;
let voidedTokenFlight: Promise<Set<string>> | null = null;

async function currentVoidedTokens(): Promise<Set<string>> {
  if (cachedVoidedTokens && cachedVoidedTokens.expiresAt > Date.now()) return cachedVoidedTokens.values;
  if (voidedTokenFlight) return voidedTokenFlight;
  voidedTokenFlight = (async () => {
  let pageToken: string | undefined;
  const values = new Set<string>();
  for (let page = 0; page < 5; page++) {
    const query = voidedPurchasePageQuery(pageToken);
    const response = await googlePublisherRequest(`purchases/voidedpurchases?${query}`);
    if (!response.ok) throw voidedPurchaseLookupError(response.status);
    const body = await response.json() as { voidedPurchases?: Array<{ purchaseToken?: string }>; tokenPagination?: { nextPageToken?: string } };
    for (const item of body.voidedPurchases ?? []) if (typeof item.purchaseToken === "string") values.add(item.purchaseToken);
    pageToken = body.tokenPagination?.nextPageToken;
    if (!pageToken) {
      cachedVoidedTokens = { values, expiresAt: Date.now() + 30_000 };
      return values;
    }
  }
  throw new Error("play_voided_purchase_pagination_limit");
  })();
  try { return await voidedTokenFlight; }
  finally { voidedTokenFlight = null; }
}

export async function isVoidedSubscriptionPurchase(token: string): Promise<boolean> {
  return (await currentVoidedTokens()).has(token);
}

export function voidedPurchaseLookupError(status: number): Error {
  return new Error(`play_voided_purchase_lookup_failed_${status}`);
}

export function voidedPurchasePageQuery(pageToken?: string): URLSearchParams {
  const query = new URLSearchParams({ type: "1", maxResults: "1000" });
  if (pageToken) query.set("token", pageToken);
  return query;
}

export async function acknowledgeSubscription(token: string): Promise<void> {
  const response = await googlePublisherRequest(`purchases/subscriptions/${PLAY_PRODUCT}/tokens/${encodeURIComponent(token)}:acknowledge`, {
    method: "POST", body: JSON.stringify({}),
  });
  if (!response.ok && response.status !== 409) throw new Error("play_acknowledgement_pending");
}

export async function encryptPurchaseToken(token: string): Promise<string> {
  const keyBytes = fromBase64(required("PLAY_BILLING_ENCRYPTION_KEY"));
  if (keyBytes.length !== 32) throw new Error("play_backend_not_configured");
  const key = await crypto.subtle.importKey("raw", bufferSource(keyBytes), "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: bufferSource(iv) }, key, bufferSource(utf8(token))));
  return `${base64url(iv)}.${base64url(ciphertext)}`;
}

export async function decryptPurchaseToken(value: string): Promise<string> {
  const [ivValue, cipherValue] = value.split(".");
  if (!ivValue || !cipherValue) throw new Error("play_token_decryption_failed");
  const keyBytes = fromBase64(required("PLAY_BILLING_ENCRYPTION_KEY"));
  if (keyBytes.length !== 32) throw new Error("play_backend_not_configured");
  const key = await crypto.subtle.importKey("raw", bufferSource(keyBytes), "AES-GCM", false, ["decrypt"]);
  const bytes = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bufferSource(fromBase64(ivValue)) }, key, bufferSource(fromBase64(cipherValue)));
  return new TextDecoder().decode(bytes);
}

export async function applySubscription(input: {
  userId: string; token: string; tokenHash: string; subscription: VerifiedPlaySubscription;
  eventId?: string; eventType?: string; occurredAt?: string;
}): Promise<{ duplicate: boolean; status: PlayStatus }> {
  const { subscription } = input;
  const ciphertext = await encryptPurchaseToken(input.token);
  const { data, error } = await admin().rpc("apply_google_play_entitlement", {
    p_user: input.userId, p_token_hash: input.tokenHash, p_token_ciphertext: ciphertext,
    p_event_id: input.eventId ?? null, p_event_type: input.eventType ?? "purchase_verified",
    p_package_name: subscription.packageName, p_product_id: subscription.productId,
    p_base_plan_id: subscription.basePlanId, p_status: subscription.status,
    p_period_start: subscription.start, p_period_end: subscription.end,
    p_cancel_at_period_end: subscription.cancelAtPeriodEnd, p_acknowledged: subscription.acknowledged,
    p_occurred_at: input.occurredAt ?? new Date().toISOString(),
  });
  if (error) {
    if (error.message.includes("google_play_token_account_mismatch")) throw new Error("play_account_mismatch");
    throw new Error("play_entitlement_update_failed");
  }
  return { duplicate: data?.duplicate === true, status: subscription.status };
}

export async function verifyAccountLink(subscription: VerifiedPlaySubscription, userId: string): Promise<void> {
  if (!subscription.accountHash || subscription.accountHash !== await obfuscatedAccountId(userId))
    throw new Error("play_account_mismatch");
}

export async function registerAccountLink(userId: string): Promise<string> {
  const hash = await obfuscatedAccountId(userId);
  const { error } = await admin().rpc("register_google_play_account", {
    p_user: userId, p_obfuscated_account_id: hash,
  });
  if (error) throw new Error("play_account_registration_failed");
  return hash;
}
