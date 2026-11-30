import { admin, required } from "../_shared/billing.ts";
import {
  acknowledgeSubscription, applySubscription, decryptPurchaseToken, fetchSubscription,
  sha256, verifyAccountLink,
} from "../_shared/google-play.ts";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const fromB64Url = (value: string): Uint8Array => {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=")), c => c.charCodeAt(0));
};
const bufferSource = (bytes: Uint8Array): ArrayBuffer => { const copy = new ArrayBuffer(bytes.byteLength); new Uint8Array(copy).set(bytes); return copy; };
let pubSubKeys: { values: JsonWebKey[]; expiresAt: number } | null = null;

async function authenticatedPubSub(request: Request): Promise<boolean> {
  const token = request.headers.get("Authorization")?.match(/^Bearer\s+([\w.-]+)$/)?.[1];
  if (!token) return false;
  try {
    const parts = token.split("."); if (parts.length !== 3) return false;
    const header = JSON.parse(new TextDecoder().decode(fromB64Url(parts[0]))) as { kid?: string; alg?: string };
    const claims = JSON.parse(new TextDecoder().decode(fromB64Url(parts[1]))) as Record<string, unknown>;
    const expectedAudience = required("PLAY_BILLING_PUBSUB_AUDIENCE");
    const expectedEmail = required("PLAY_BILLING_PUBSUB_SERVICE_ACCOUNT");
    const aud = claims.aud;
    if (header.alg !== "RS256" || typeof header.kid !== "string"
      || !["accounts.google.com", "https://accounts.google.com"].includes(String(claims.iss))
      || !(typeof aud === "string" ? aud === expectedAudience : Array.isArray(aud) && aud.includes(expectedAudience))
      || Number(claims.exp) <= Math.floor(Date.now() / 1000)
      || Number(claims.iat) > Math.floor(Date.now() / 1000) + 60
      || claims.email !== expectedEmail || claims.email_verified !== true) return false;
    if (!pubSubKeys || pubSubKeys.expiresAt <= Date.now()) {
      const response = await fetch("https://www.googleapis.com/oauth2/v3/certs");
      if (!response.ok) return false;
      const jwks = await response.json() as { keys?: JsonWebKey[] };
      const maxAge = Number(response.headers.get("cache-control")?.match(/max-age=(\d+)/i)?.[1] ?? 300);
      pubSubKeys = { values: jwks.keys ?? [], expiresAt: Date.now() + Math.min(3600, Math.max(60, maxAge)) * 1000 };
    }
    const jwk = pubSubKeys.values.find(key => (key as JsonWebKey & { kid?: string }).kid === header.kid);
    if (!jwk) return false;
    const publicKey = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    return await crypto.subtle.verify("RSASSA-PKCS1-v1_5", publicKey,
      bufferSource(fromB64Url(parts[2])), bufferSource(new TextEncoder().encode(`${parts[0]}.${parts[1]}`)));
  } catch { return false; }
}

export async function handleRequest(request: Request): Promise<Response> {
  if (request.method !== "POST") return json({ code: "method_not_allowed" }, 405);
  if (!await authenticatedPubSub(request)) return json({ code: "unauthorized" }, 401);
  const raw = await request.text();
  if (raw.length > 64_000) {
    console.warn("Google Play notification ignored", { reason: "payload_too_large" });
    return json({ received: true, ignored: true });
  }
  let envelope: { message?: { messageId?: string; data?: string }; subscription?: string };
  try {
    envelope = JSON.parse(raw) as typeof envelope;
  } catch {
    console.warn("Google Play notification ignored", { reason: "invalid_envelope" });
    return json({ received: true, ignored: true });
  }
  const message = envelope.message;
  if (!message?.messageId || !message.data || message.messageId.length > 200) {
    console.warn("Google Play notification ignored", { reason: "missing_message_fields" });
    return json({ received: true, ignored: true });
  }
  let event: Record<string, unknown>;
  try {
    const decoded: unknown = JSON.parse(new TextDecoder().decode(fromB64Url(message.data)));
    if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) throw new Error("invalid_event");
    event = decoded as Record<string, unknown>;
  } catch {
    console.warn("Google Play notification ignored", { reason: "invalid_event_data" });
    return json({ received: true, ignored: true });
  }
  if (event.testNotification) return json({ received: true, test: true });
  if (event.packageName !== "app.autumnreader.reader") {
    console.warn("Google Play notification ignored", { reason: "package_mismatch" });
    return json({ received: true, ignored: true });
  }
  const sub = (event.subscriptionNotification ?? event.voidedPurchaseNotification) as Record<string, unknown> | undefined;
  if (!sub || typeof sub.purchaseToken !== "string") return json({ received: true, ignored: true });
  const token = sub.purchaseToken;
  const isVoided = Boolean(event.voidedPurchaseNotification);
  if (isVoided && Number(sub.productType) !== 1) return json({ received: true, ignored: true });
  let stage = "token_lookup";
  try {
    const tokenHash = await sha256(token);
    const { data: lookup, error: lookupError } = await admin().rpc("google_play_token_record", { p_hash: tokenHash });
    if (lookupError) throw new Error("play_token_lookup_failed");
    const saved = lookup as { userId?: string; tokenCiphertext?: string } | null;
    let userId = saved?.userId;
    if (saved?.tokenCiphertext) {
      const stored = await decryptPurchaseToken(saved.tokenCiphertext);
      if (stored !== token) return json({ code: "token_mismatch" }, 403);
    }
    stage = "publisher_lookup";
    let subscription = await fetchSubscription(token);
    if (subscription.status === "pending") return json({ received: true, pending: true });
    if (isVoided) {
      // Pub/Sub OIDC authenticates this Google Play RTDN. The Publisher API
      // lookup above independently binds the token to this package/product and
      // the account hash. A full void is therefore authoritative; the separate
      // voided-purchases list needs broader financial permissions and caused
      // every valid refund notification to retry forever.
      const refundType = Number(sub.refundType);
      if (refundType !== 2) {
        subscription = { ...subscription, status: "revoked", cancelAtPeriodEnd: false };
      }
    }
    if (!subscription.accountHash) return json({ code: "account_link_missing" }, 409);
    if (!userId) {
      stage = "account_lookup";
      const result = await admin().rpc("google_play_account_for_hash", { p_hash: subscription.accountHash });
      if (result.error || typeof result.data !== "string") return json({ code: "account_link_missing" }, 409);
      userId = result.data;
    }
    await verifyAccountLink(subscription, userId);
    stage = "entitlement_apply";
    const result = await applySubscription({
      userId, token, tokenHash, subscription,
      eventId: message.messageId, eventType: isVoided ? "RTDN_VOIDED_PURCHASE" : `RTDN_${String(sub.notificationType ?? "unknown")}`,
      // The Developer API query is authoritative and can reflect a newer state
      // than a delayed notification's eventTimeMillis.
      occurredAt: new Date().toISOString(),
    });
    if (subscription.status !== "expired" && subscription.status !== "revoked" && !subscription.acknowledged) {
      stage = "acknowledgement";
      await acknowledgeSubscription(token);
    }
    return json({ received: true, duplicate: result.duplicate });
  } catch (error) {
    const errorType = error instanceof Error ? error.message : "unknown";
    if (errorType === "play_product_mismatch") {
      console.warn("Google Play notification ignored", { reason: errorType, stage });
      return json({ received: true, ignored: true });
    }
    console.error("Google Play notification processing deferred", { stage, errorType });
    return json({ code: "notification_processing_failed" }, 503);
  }
}
