import fs from "node:fs";
import { expect, test } from "vitest";
import { shouldCompileStagingPlaySyncHook, PLAY_TEST_PACKAGE_ID } from "../../scripts/staging-play-test-hook-config.mjs";
import { holdFirstClientVerifyUntilOffline, STAGING_PLAY_SYNC_TEST_STATE_KEY, STAGING_PLAY_SYNC_TEST_TRACE_KEY } from "../../src/services/google-play-staging-test-gate";

const commonSql = fs.readFileSync("supabase/migrations/202611280001_unified_provider_billing_contract.sql", "utf8");
const googlePlaySql = fs.readFileSync("supabase/migrations/202611250001_google_play_billing.sql", "utf8");

function publicCatalogBody(sql: string): string {
  const start = sql.search(/create\s+or\s+replace\s+function\s+public\.plan_catalog\s*\(/i);
  if (start < 0) return "";
  const bodyStart = sql.indexOf("$$", start);
  const bodyEnd = sql.indexOf("$$", bodyStart + 2);
  return bodyStart < 0 || bodyEnd < 0 ? "" : sql.slice(bodyStart + 2, bodyEnd).toLowerCase();
}

test("shared catalog exposes reference prices and reads entitlements only from shared tiers", () => {
  const body = publicCatalogBody(commonSql);
  expect(body).not.toBe("");
  expect(body).toContain("'monthly_usd_cents',399");
  expect(body).toContain("'annual_usd_cents',3499");
  expect(body).toContain("'lifetime_usd_cents',null");
  expect(body).toContain("from private.access_tiers");
  expect(body).not.toContain("private.commercial_offers");
  expect(body).not.toContain("provider_price_id");
  expect(body).not.toContain("provider_product_id");
});

test("Google Play and shared catalog migrations never delete or rewrite provider purchase rights", () => {
  for (const sql of [googlePlaySql, commonSql]) {
    expect(sql).not.toMatch(/\b(delete\s+from|truncate\s+(?:table\s+)?)(?:\s+only\s+)?private\.(?:access_grants|subscriptions|purchases)\b/i);
    expect(sql).not.toMatch(/\bupdate\s+private\.(?:access_grants|subscriptions|purchases)\b/i);
  }
  expect(commonSql).toContain("where code='premium_lifetime' and available is distinct from false");
  expect(commonSql).toContain("update private.access_tiers");
});

test("Staging network test hook is compiled only for explicit Staging mode, flag, and package", () => {
  expect(shouldCompileStagingPlaySyncHook("production", "1", PLAY_TEST_PACKAGE_ID)).toBe(false);
  expect(shouldCompileStagingPlaySyncHook("staging", undefined, PLAY_TEST_PACKAGE_ID)).toBe(false);
  expect(shouldCompileStagingPlaySyncHook("staging", "1", "app.autumnreader.reader.staging")).toBe(false);
  expect(shouldCompileStagingPlaySyncHook("staging", "1", PLAY_TEST_PACKAGE_ID)).toBe(true);
});

test("one-time gate withholds before network sync and lets the same Play token recover after restart", async () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
  const token = "a test token that must never be persisted or logged";
  expect(await holdFirstClientVerifyUntilOffline(token, { enabled: true, storage, isOnline: () => false })).toBe("withheld");
  const held = JSON.parse(values.get(STAGING_PLAY_SYNC_TEST_STATE_KEY) ?? "{}") as { state?: string };
  expect(held.state).toBe("withheld");
  expect(values.get(STAGING_PLAY_SYNC_TEST_STATE_KEY)).not.toContain(token);
  expect(values.get(STAGING_PLAY_SYNC_TEST_TRACE_KEY)).toContain("client_request_withheld");

  expect(await holdFirstClientVerifyUntilOffline(token, { enabled: true, storage, isOnline: () => true })).toBe("proceed");
  const recovered = JSON.parse(values.get(STAGING_PLAY_SYNC_TEST_STATE_KEY) ?? "{}") as { state?: string };
  expect(recovered.state).toBe("released");
  expect(values.get(STAGING_PLAY_SYNC_TEST_TRACE_KEY)).toContain("client_recovery_after_restart");
});

test("billing client checks the Staging gate before dispatching the verify-purchase request", () => {
  const billing = fs.readFileSync("src/services/billing.ts", "utf8");
  const gate = billing.indexOf("holdFirstClientVerifyUntilOffline(purchase.purchaseToken");
  const withheld = billing.indexOf('if (gate === "withheld") throw new Error("play_purchase_sync_pending");');
  const request = billing.indexOf('functions.invoke<{ status?: string }>("google-play-verify-purchase"');
  const verificationEvent = billing.indexOf('new Event("autumn-play-verification-started")');
  expect(gate).toBeGreaterThan(-1);
  expect(withheld).toBeGreaterThan(gate);
  expect(request).toBeGreaterThan(withheld);
  expect(verificationEvent).toBeGreaterThan(withheld);
});
