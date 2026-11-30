import { admin } from "../_shared/billing.ts";
import {
  acknowledgeSubscription, applySubscription, decryptPurchaseToken, fetchSubscription, isVoidedSubscriptionPurchase,
  obfuscatedAccountId, sha256, verifyAccountLink,
} from "../_shared/google-play.ts";

const equalSecret = async (left: string, right: string): Promise<boolean> => {
  const a = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(left)));
  const b = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(right)));
  let diff = 0; for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]; return diff === 0;
};

Deno.serve(async request => {
  if (request.method !== "POST") return Response.json({ code: "method_not_allowed" }, { status: 405 });
  const secret = Deno.env.get("PLAY_BILLING_RECONCILE_SECRET");
  const supplied = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!secret || !supplied || !await equalSecret(supplied, secret)) return Response.json({ code: "unauthorized" }, { status: 401 });
  const { data, error } = await admin().rpc("google_play_reconciliation_batch", { p_limit: 100 });
  if (error || !Array.isArray(data)) return Response.json({ code: "reconciliation_unavailable" }, { status: 503 });
  let checked = 0, updated = 0, deferred = 0;
  for (const item of data as Array<{ token_hash: string; token_ciphertext: string; user_id: string }>) {
    checked++;
    try {
      const token = await decryptPurchaseToken(item.token_ciphertext);
      if (await sha256(token) !== item.token_hash) throw new Error("token_hash_mismatch");
      let subscription = await fetchSubscription(token);
      if (await isVoidedSubscriptionPurchase(token)) subscription = { ...subscription, status: "revoked", cancelAtPeriodEnd: false };
      await verifyAccountLink(subscription, item.user_id);
      await applySubscription({ userId: item.user_id, token, tokenHash: item.token_hash, subscription });
      if (subscription.status !== "expired" && !subscription.acknowledged)
        await acknowledgeSubscription(token);
      updated++;
    } catch (error) {
      deferred++;
      console.error("Google Play reconciliation deferred", { errorType: error instanceof Error ? error.message : "unknown" });
    }
  }
  return Response.json({ checked, updated, deferred }, { headers: { "Cache-Control": "no-store" } });
});
