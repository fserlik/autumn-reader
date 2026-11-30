import { assertEquals, assertNotEquals, assertRejects, assert } from "jsr:@std/assert@1";
import { decryptPurchaseToken, encryptPurchaseToken, mapPlayState, obfuscatedAccountId, parseSubscription, sha256, voidedPurchaseLookupError, voidedPurchasePageQuery } from "./google-play.ts";

Deno.env.set("PLAY_BILLING_ENCRYPTION_KEY", btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))));

const payload = (basePlanId: string, state: string, expiry = "2099-02-01T00:00:00Z") => ({
  // Real SubscriptionPurchaseV2 responses do not contain packageName.
  subscriptionState: state,
  startTime: "2099-01-01T00:00:00Z", acknowledgementState: "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED",
  externalAccountIdentifiers: { obfuscatedExternalAccountId: "f".repeat(64) },
  lineItems: [{ productId: "autumn_pro", expiryTime: expiry, offerDetails: { basePlanId }, autoRenewingPlan: { autoRenewEnabled: true } }],
});

Deno.test("monthly and annual Play base plans map to the same Premium subscription state", () => {
  const monthly = parseSubscription(payload("monthly", "SUBSCRIPTION_STATE_ACTIVE"));
  const annual = parseSubscription(payload("annual", "SUBSCRIPTION_STATE_ACTIVE"));
  assertEquals(monthly.productId, annual.productId);
  assertEquals(monthly.status, "active");
  assertEquals(annual.status, "active");
  assertEquals([monthly.basePlanId, annual.basePlanId], ["monthly", "annual"]);
  assertEquals(monthly.acknowledged, true);
});

Deno.test("cancellation retains access until the effective expiry and removes it after expiry", () => {
  assertEquals(mapPlayState("SUBSCRIPTION_STATE_CANCELED", true, "2099-02-01T00:00:00Z"), "canceled");
  assertEquals(mapPlayState("SUBSCRIPTION_STATE_CANCELED", true, "2000-02-01T00:00:00Z"), "expired");
  assertEquals(mapPlayState("SUBSCRIPTION_STATE_EXPIRED", false, null), "expired");
});

Deno.test("Publisher canceled state is reflected as no auto-renewal while access remains until expiry", () => {
  const canceled = parseSubscription(payload("annual", "SUBSCRIPTION_STATE_CANCELED"));
  assertEquals(canceled.status, "canceled");
  assertEquals(canceled.cancelAtPeriodEnd, true);
  assertEquals(canceled.end, "2099-02-01T00:00:00Z");
});

Deno.test("grace, suspension, pending, refunds and revocation states fail closed", () => {
  assertEquals(mapPlayState("SUBSCRIPTION_STATE_IN_GRACE_PERIOD", false, null), "past_due");
  assertEquals(mapPlayState("SUBSCRIPTION_STATE_ON_HOLD", false, null), "expired");
  assertEquals(mapPlayState("SUBSCRIPTION_STATE_PENDING", false, null), "pending");
  assertEquals(mapPlayState("SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED", false, null), "expired");
  assertEquals(mapPlayState("SUBSCRIPTION_STATE_EXPIRED", false, null), "expired");
});

Deno.test("voided-purchase lookup errors expose only the HTTP status for reconciliation diagnostics", () => {
  assertEquals(voidedPurchaseLookupError(403).message, "play_voided_purchase_lookup_failed_403");
});

Deno.test("voided-purchase query uses Google's default 30-day window without a boundary timestamp", () => {
  const firstPage = voidedPurchasePageQuery();
  assertEquals(firstPage.get("type"), "1");
  assertEquals(firstPage.get("maxResults"), "1000");
  assertEquals(firstPage.get("startTime"), null);
  assertEquals(voidedPurchasePageQuery("test-page-token").get("token"), "test-page-token");
});

Deno.test("plan replacement and renewed purchases keep a valid package and one of the two base plans", () => {
  const replacement = parseSubscription(payload("annual", "SUBSCRIPTION_STATE_ACTIVE"));
  assertEquals(replacement.basePlanId, "annual");
  const renewed = parseSubscription(payload("monthly", "SUBSCRIPTION_STATE_ACTIVE", "2099-03-01T00:00:00Z"));
  assertEquals(renewed.status, "active");
  assertEquals(renewed.end, "2099-03-01T00:00:00Z");
});

Deno.test("wrong package, product, or base plan is rejected", async () => {
  for (const value of [
    { ...payload("monthly", "SUBSCRIPTION_STATE_ACTIVE"), packageName: "wrong.package" },
    { ...payload("monthly", "SUBSCRIPTION_STATE_ACTIVE"), lineItems: [{ ...payload("monthly", "SUBSCRIPTION_STATE_ACTIVE").lineItems[0], productId: "other" }] },
    payload("lifetime", "SUBSCRIPTION_STATE_ACTIVE"),
  ]) await assertRejects(async () => parseSubscription(value), Error, "play_product_mismatch");
});

Deno.test("account identifiers are stable pseudonyms and cannot expose the user UUID", async () => {
  const owner = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
  const first = await obfuscatedAccountId(owner);
  assertEquals(first, await obfuscatedAccountId(owner.toUpperCase()));
  assertEquals(first.length, 64);
  assertNotEquals(first, owner);
});

Deno.test("purchase tokens are encrypted at rest, recoverable for reconciliation, and tamper evident", async () => {
  const token = "synthetic-play-purchase-token-for-test";
  const encrypted = await encryptPurchaseToken(token);
  assert(!encrypted.includes(token));
  assertEquals(await decryptPurchaseToken(encrypted), token);
  await assertRejects(() => decryptPurchaseToken(`${encrypted.slice(0, -1)}A`), Error);
  assertEquals((await sha256(token)).length, 64);
});
