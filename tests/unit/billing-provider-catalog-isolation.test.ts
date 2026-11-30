import fs from "node:fs";
import { expect, test } from "vitest";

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
