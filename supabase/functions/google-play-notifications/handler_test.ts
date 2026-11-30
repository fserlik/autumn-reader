import { assertEquals } from "jsr:@std/assert@1";
import { obfuscatedAccountId } from "../_shared/google-play.ts";

const userId = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
const publisherEmail = "autumn-play-pubsub@staging.iam.gserviceaccount.com";
Deno.env.set("SUPABASE_URL", "https://example.supabase.co");
Deno.env.set("SUPABASE_SECRET_KEYS", '{"default":"sb_secret_synthetic"}');
Deno.env.set("PLAY_BILLING_SERVICE_ACCOUNT_EMAIL", "publisher@example.iam.gserviceaccount.com");
Deno.env.set("PLAY_BILLING_ENCRYPTION_KEY", btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))));
Deno.env.set("PLAY_BILLING_PUBSUB_AUDIENCE", "https://edge.example.test/google-play-notifications");
Deno.env.set("PLAY_BILLING_PUBSUB_SERVICE_ACCOUNT", publisherEmail);

const keyPair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const publicJwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey) as JsonWebKey & { kid?: string };
publicJwk.kid = "synthetic-key-id";
const privateDer = new Uint8Array(await crypto.subtle.exportKey("pkcs8", keyPair.privateKey));
const privatePem = btoa(String.fromCharCode(...privateDer)).match(/.{1,64}/g)!.join("\n");
Deno.env.set("PLAY_BILLING_SERVICE_ACCOUNT_PRIVATE_KEY", `-----BEGIN PRIVATE KEY-----\n${privatePem}\n-----END PRIVATE KEY-----`);
const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
const encoder = new TextEncoder();
const utf8 = (value: unknown) => encoder.encode(JSON.stringify(value));
const bufferSource = (bytes: Uint8Array): ArrayBuffer => { const copy = new ArrayBuffer(bytes.byteLength); new Uint8Array(copy).set(bytes); return copy; };
const { handleRequest } = await import("./handler.ts");

Deno.test("RTDN authenticates Pub/Sub, queries current state, deduplicates, and confirms voided refunds", async () => {
  const previous = globalThis.fetch;
  let state = "SUBSCRIPTION_STATE_ACTIVE", duplicate = false, apiDown = false, acknowledged = true;
  const acknowledgeCalls: string[] = [];
  const applied: Record<string, unknown>[] = [];
  const token = "synthetic-rtdn-purchase-token";
  const tokenHash = await (await import("../_shared/google-play.ts")).sha256(token);
  const accountHash = await obfuscatedAccountId(userId);
  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    if (url.hostname === "www.googleapis.com") return Response.json({ keys: [publicJwk] });
    if (url.hostname === "oauth2.googleapis.com") return Response.json({ access_token: "synthetic-publisher-token" });
    if (url.hostname === "androidpublisher.googleapis.com" && url.pathname.includes(":acknowledge")) {
      acknowledgeCalls.push(url.pathname); acknowledged = true; return new Response(null, { status: 200 });
    }
    if (url.hostname === "androidpublisher.googleapis.com" && url.pathname.includes("subscriptionsv2/tokens")) {
      if (apiDown) return Response.json({ error: "temporary" }, { status: 503 });
      return Response.json({ subscriptionState: state,
        startTime: "2026-01-01T00:00:00Z", acknowledgementState: acknowledged ? "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED" : "ACKNOWLEDGEMENT_STATE_PENDING",
        externalAccountIdentifiers: { obfuscatedExternalAccountId: accountHash },
        lineItems: [{ productId: "autumn_pro", expiryTime: "2099-01-01T00:00:00Z",
          offerDetails: { basePlanId: "annual" }, autoRenewingPlan: { autoRenewEnabled: state !== "SUBSCRIPTION_STATE_CANCELED" } }],
      });
    }
    if (url.hostname === "example.supabase.co" && url.pathname.endsWith("/rpc/google_play_token_record")) return Response.json(null);
    if (url.hostname === "example.supabase.co" && url.pathname.endsWith("/rpc/google_play_account_for_hash")) return Response.json(userId);
    if (url.hostname === "example.supabase.co" && url.pathname.endsWith("/rpc/apply_google_play_entitlement")) {
      const call = await request.json() as Record<string, unknown>; applied.push(call);
      return Response.json({ duplicate });
    }
    return Response.json({ message: "unhandled synthetic request" }, { status: 500 });
  };

  const makeJwt = async (audience = "https://edge.example.test/google-play-notifications") => {
    const now = Math.floor(Date.now() / 1000);
    const header = base64url(utf8({ alg: "RS256", kid: "synthetic-key-id", typ: "JWT" }));
    const claims = base64url(utf8({ iss: "https://accounts.google.com", aud: audience, iat: now, exp: now + 300, email: publisherEmail, email_verified: true }));
    const signed = `${header}.${claims}`;
    const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", keyPair.privateKey, bufferSource(encoder.encode(signed)));
    return `${signed}.${base64url(new Uint8Array(signature))}`;
  };
  const request = async (messageId: string, notification: Record<string, unknown>, eventTimeMillis = "1000", tokenJwt?: string) => {
    const data = btoa(JSON.stringify({ packageName: "app.autumnreader.reader", eventTimeMillis, ...notification }));
    return handleRequest(new Request("https://edge.example.test/google-play-notifications", {
      method: "POST", headers: { Authorization: `Bearer ${tokenJwt ?? await makeJwt()}` },
      body: JSON.stringify({ message: { messageId, data } }),
    }));
  };
  try {
    let response = await request("msg-canceled", { subscriptionNotification: { notificationType: 3, purchaseToken: token } }, "1000");
    assertEquals(response.status, 200);
    assertEquals(applied.at(-1)?.p_status, "active", "Developer API current state wins over an old cancellation event timestamp");
    assertEquals(Date.parse(String(applied.at(-1)?.p_occurred_at)) > Date.now() - 5000, true);
    assertEquals(applied.at(-1)?.p_base_plan_id, "annual");

    duplicate = true; acknowledged = false;
    response = await request("msg-duplicate", { subscriptionNotification: { notificationType: 2, purchaseToken: token } });
    assertEquals((await response.json()).duplicate, true);
    assertEquals(acknowledgeCalls.length, 1, "a duplicate entitlement write still retries a missing Google acknowledgement");
    duplicate = false;

    state = "SUBSCRIPTION_STATE_PENDING";
    const writesBeforePending = applied.length;
    response = await request("msg-pending", { subscriptionNotification: { notificationType: 4, purchaseToken: token } });
    assertEquals((await response.json()).pending, true);
    assertEquals(applied.length, writesBeforePending);

    state = "SUBSCRIPTION_STATE_ACTIVE";
    response = await request("msg-voided", { voidedPurchaseNotification: { productType: 1, refundType: 1, purchaseToken: token } });
    assertEquals(response.status, 200);
    assertEquals(applied.at(-1)?.p_status, "revoked", "authenticated full refund RTDN revokes after the Publisher API confirms the purchase");
    assertEquals(applied.at(-1)?.p_token_hash, tokenHash);

    response = await request("msg-partial-refund", { voidedPurchaseNotification: { productType: 1, refundType: 2, purchaseToken: token } });
    assertEquals(response.status, 200);
    assertEquals(applied.at(-1)?.p_status, "active", "partial refunds preserve the Publisher API entitlement state");

    const writesBeforeBadAuth = applied.length;
    response = await request("msg-bad-auth", { subscriptionNotification: { notificationType: 2, purchaseToken: token } }, "1", await makeJwt("wrong-audience"));
    assertEquals(response.status, 401);
    assertEquals(applied.length, writesBeforeBadAuth);

    response = await handleRequest(new Request("https://edge.example.test/google-play-notifications", {
      method: "POST", headers: { Authorization: `Bearer ${await makeJwt()}` }, body: "{",
    }));
    assertEquals(response.status, 200, "an authenticated, irrecoverably malformed Pub/Sub message is acknowledged instead of retried forever");

    apiDown = true;
    response = await request("msg-api-down", { subscriptionNotification: { notificationType: 2, purchaseToken: token } });
    assertEquals(response.status, 503);
  } finally { globalThis.fetch = previous; }
});
