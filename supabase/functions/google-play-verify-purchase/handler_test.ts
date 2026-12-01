import { assertEquals } from "jsr:@std/assert@1";
import { obfuscatedAccountId } from "../_shared/google-play.ts";

const userId = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
Deno.env.set("SUPABASE_URL", "https://example.supabase.co");
Deno.env.set("SUPABASE_SECRET_KEYS", '{"default":"sb_secret_synthetic"}');
Deno.env.set("PLAY_BILLING_SERVICE_ACCOUNT_EMAIL", "billing-test@example.iam.gserviceaccount.com");
Deno.env.set("PLAY_BILLING_ENCRYPTION_KEY", btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))));
Deno.env.set("ALLOWED_ORIGINS", "https://app.example.test");

const keyPair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", keyPair.privateKey));
const pem = btoa(String.fromCharCode(...der)).match(/.{1,64}/g)!.join("\n");
Deno.env.set("PLAY_BILLING_SERVICE_ACCOUNT_PRIVATE_KEY", `-----BEGIN PRIVATE KEY-----\n${pem}\n-----END PRIVATE KEY-----`);

const { handleRequest } = await import("./handler.ts");

Deno.test("purchase verification covers monthly, annual, acknowledgement, pending, account binding, and transient failures", async () => {
  const previous = globalThis.fetch;
  let basePlanId = "monthly", state = "SUBSCRIPTION_STATE_ACTIVE", accountHash = await obfuscatedAccountId(userId);
  let apiDown = false, unknownPurchaseToken = false, rpcDuplicate = false, tokenAlreadyBoundElsewhere = false;
  const rpcCalls: Record<string, unknown>[] = [];
  const ackCalls: string[] = [];
  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    if (url.host === "example.supabase.co" && url.pathname.endsWith("/auth/v1/user"))
      return Response.json({ id: userId, email: "reader@example.test", aud: "authenticated", role: "authenticated" });
    if (url.host === "oauth2.googleapis.com") return Response.json({ access_token: "synthetic-access-token" });
    if (url.host === "androidpublisher.googleapis.com" && url.pathname.includes(":acknowledge")) {
      ackCalls.push(url.pathname); return new Response(null, { status: 200 });
    }
    if (url.host === "androidpublisher.googleapis.com") {
      if (apiDown) return Response.json({ error: "temporary" }, { status: 503 });
      if (unknownPurchaseToken) return Response.json({ error: "invalid purchase token" }, { status: 400 });
      return Response.json({ subscriptionState: state,
        startTime: "2099-01-01T00:00:00Z", acknowledgementState: "ACKNOWLEDGEMENT_STATE_PENDING",
        externalAccountIdentifiers: { obfuscatedExternalAccountId: accountHash },
        lineItems: [{ productId: "autumn_pro", expiryTime: "2099-02-01T00:00:00Z",
          offerDetails: { basePlanId }, autoRenewingPlan: { autoRenewEnabled: true } }],
      });
    }
    if (url.host === "example.supabase.co" && url.pathname.endsWith("/rpc/apply_google_play_entitlement")) {
      rpcCalls.push(await request.json());
      if (tokenAlreadyBoundElsewhere) return Response.json({ message: "google_play_token_account_mismatch" }, { status: 400 });
      return Response.json({ duplicate: rpcDuplicate, status: "active" });
    }
    return Response.json({ message: "unhandled test request" }, { status: 500 });
  };
  const request = () => new Request("https://edge.example.test/google-play-verify-purchase", {
    method: "POST", headers: { Authorization: "Bearer synthetic-user-token", Origin: "https://app.example.test", "Content-Type": "application/json" },
    body: JSON.stringify({ purchaseToken: "synthetic-purchase-token" }),
  });
  try {
    let response = await handleRequest(request());
    assertEquals(response.status, 200);
    assertEquals(rpcCalls.at(-1)?.p_base_plan_id, "monthly");
    assertEquals(rpcCalls.at(-1)?.p_user, userId);
    assertEquals(ackCalls.length, 1);

    basePlanId = "annual";
    response = await handleRequest(request());
    assertEquals(response.status, 200);
    assertEquals(rpcCalls.at(-1)?.p_base_plan_id, "annual");
    assertEquals(ackCalls.length, 2);

    state = "SUBSCRIPTION_STATE_PENDING";
    const beforePending = rpcCalls.length;
    response = await handleRequest(request());
    assertEquals(response.status, 200);
    assertEquals((await response.json()).status, "pending");
    assertEquals(rpcCalls.length, beforePending);

    state = "SUBSCRIPTION_STATE_ACTIVE"; accountHash = "0".repeat(64);
    response = await handleRequest(request());
    assertEquals(response.status, 403);
    assertEquals(rpcCalls.length, beforePending);

    accountHash = await obfuscatedAccountId(userId); apiDown = true;
    response = await handleRequest(request());
    assertEquals(response.status, 503);

    apiDown = false; unknownPurchaseToken = true;
    const beforeUnknownToken = rpcCalls.length;
    response = await handleRequest(request());
    assertEquals(response.status, 404);
    assertEquals(rpcCalls.length, beforeUnknownToken, "an unknown Google token must never create an entitlement");

    unknownPurchaseToken = false; tokenAlreadyBoundElsewhere = true;
    response = await handleRequest(request());
    assertEquals(response.status, 403, "a purchase token already assigned to another Autumn account cannot be reused");

    apiDown = false; tokenAlreadyBoundElsewhere = false; rpcDuplicate = true;
    response = await handleRequest(request());
    assertEquals(response.status, 200);
    assertEquals((await response.json()).duplicate, true);

    response = await handleRequest(new Request("https://edge.example.test/google-play-verify-purchase", {
      method: "POST", headers: { Authorization: "Bearer synthetic-user-token", Origin: "https://app.example.test" },
      body: JSON.stringify({ purchaseToken: "short" }),
    }));
    assertEquals(response.status, 400);
  } finally { globalThis.fetch = previous; }
});
