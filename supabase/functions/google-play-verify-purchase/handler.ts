import { authenticatedUser, cors, json, originAllowed } from "../_shared/billing.ts";
import {
  acknowledgeSubscription, applySubscription, fetchSubscription,
  obfuscatedAccountId, sha256, verifyAccountLink,
} from "../_shared/google-play.ts";

export async function handleRequest(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors(request) });
  if (request.method !== "POST" || !originAllowed(request)) return json(request, { code: "method_not_allowed" }, 405);
  const userId = await authenticatedUser(request);
  if (!userId) return json(request, { code: "session_expired" }, 401);
  const raw = await request.text();
  if (raw.length > 8_192) return json(request, { code: "invalid_purchase" }, 400);
  let purchaseToken: unknown;
  try { purchaseToken = (JSON.parse(raw) as { purchaseToken?: unknown }).purchaseToken; }
  catch { return json(request, { code: "invalid_purchase" }, 400); }
  if (typeof purchaseToken !== "string" || purchaseToken.length < 8 || purchaseToken.length > 4_096)
    return json(request, { code: "invalid_purchase" }, 400);
  try {
    const tokenHash = await sha256(purchaseToken);
    const subscription = await fetchSubscription(purchaseToken);
    await verifyAccountLink(subscription, userId);
    if (subscription.status === "pending") return json(request, { verified: true, status: "pending" });
    const result = await applySubscription({ userId, token: purchaseToken, tokenHash, subscription });
    if (subscription.status !== "expired" && !subscription.acknowledged) {
      await acknowledgeSubscription(purchaseToken);
    }
    return json(request, {
      verified: true,
      status: result.status,
      basePlanId: subscription.basePlanId,
      currentPeriodStart: subscription.start,
      currentPeriodEnd: subscription.end,
      cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
      duplicate: result.duplicate,
      accountId: await obfuscatedAccountId(userId),
    });
  } catch (error) {
    const code = error instanceof Error ? error.message : "play_api_unavailable";
    const clientErrors = new Set(["invalid_purchase_token", "play_purchase_not_found", "play_product_mismatch", "play_account_mismatch"]);
    const status = code === "play_account_mismatch" ? 403
      : code === "invalid_purchase_token" ? 400
      : code === "play_purchase_not_found" ? 404 : 503;
    if (status === 503) console.warn("Google Play purchase verification deferred", { errorType: code });
    else if (clientErrors.has(code)) console.warn("Google Play verification rejected", { errorType: code });
    return json(request, { code: clientErrors.has(code) ? code : "play_verification_unavailable" }, status);
  }
}
