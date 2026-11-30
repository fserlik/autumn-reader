import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { evaluateBillingPreflight } from "../../scripts/check-billing-contract-preflight.mjs";
import { PROVIDER_SCHEMA_MIGRATIONS, SHARED_CONTRACT_MIGRATION } from "../../scripts/billing-migration-plan.mjs";

const commonVersions = [
  "202610180001", "202610180003",
  ...Object.values(PROVIDER_SCHEMA_MIGRATIONS).flat().map(file => file.slice(0, 12)),
  "202611280001",
];
const canonicalDefinition = `CREATE OR REPLACE FUNCTION public.plan_catalog() RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
SELECT jsonb_build_object('monthly_usd_cents',399,'annual_usd_cents',3499,
'lifetime_usd_cents',null) FROM private.access_tiers $$`;

function afterSnapshot(overrides: Record<string, unknown> = {}) {
  return {
    versions: commonVersions,
    catalog_definition: canonicalDefinition,
    catalog: [
      { code: "free", monthly_usd_cents: 0, annual_usd_cents: null, lifetime_usd_cents: null, cloud_bytes: 500000000, max_devices: 2 },
      { code: "premium", monthly_usd_cents: 399, annual_usd_cents: 3499, lifetime_usd_cents: null, cloud_bytes: 10000000000, max_devices: null },
    ],
    functions: [
      ...["effective_access_tier", "effective_plan_code", "user_entitlements"].map(proname => ({
        proname, security_definer: true, empty_search_path: true,
        public_execute: false, anon_execute: false, authenticated_execute: false, service_role_execute: false,
      })),
      { proname: "plan_catalog", security_definer: true, empty_search_path: true,
        public_execute: false, anon_execute: false, authenticated_execute: true, service_role_execute: false },
    ],
    tiers: [
      { code: "free", cloud_bytes: 500000000, max_devices: 2, cloud_tts_monthly_characters: 0, translation_monthly_characters: 2000 },
      { code: "premium", cloud_bytes: 10000000000, max_devices: null, cloud_tts_monthly_characters: 25000, translation_monthly_characters: 20000 },
    ],
    offers: [
      { code: "premium_monthly", price_usd_cents: 399, available: true },
      { code: "premium_annual", price_usd_cents: 3499, available: true },
      { code: "premium_lifetime", price_usd_cents: 11999, available: false },
    ],
    tables: ["access_grants", "access_tiers", "commercial_offers", "plan_catalog", "purchases", "subscriptions",
      "google_play_purchase_tokens", "google_play_accounts", "google_play_notification_events",
      "paddle_checkout_requests", "paddle_transactions", "paddle_adjustments", "paddle_webhook_events", "paddle_reconcile_state"]
      .map(relname => ({ relname, rls: true, public_select: false, anon_select: false, authenticated_select: false, service_role_select: true })),
    rights: { lemon_subscriptions: 2, lemon_purchases: 1, lemon_linked_grants: 3, active_administrative_grants: 2 },
    ...overrides,
  };
}

test("Production initial plan always places both frozen provider bases before the common owner", () => {
  const result = evaluateBillingPreflight({
    versions: ["202610180001", "202610180003"],
    catalog_definition: "legacy provider catalog",
  }, { phase: "before", target: "production_initial", order: ["paddle", "google_play"] });
  expect(result.ok).toBe(true);
  expect(result.plan[0]).toBe("202611260001_paddle_billing.sql");
  expect(result.plan.indexOf("202611250001_google_play_billing.sql"))
    .toBeLessThan(result.plan.indexOf(SHARED_CONTRACT_MIGRATION));
  expect(result.plan.at(-1)).toBe(SHARED_CONTRACT_MIGRATION);
  expect(result.plan.some(file => file.includes("retire_"))).toBe(false);
});

test("partial provider base installation completes the missing base before the contract", () => {
  const result = evaluateBillingPreflight({
    versions: ["202610180001", "202610180003", "202611260001"],
    catalog_definition: "legacy Paddle catalog",
  }, { phase: "before", order: ["paddle", "google_play"] });
  expect(result.ok).toBe(true);
  expect(result.plan).not.toContain("202611260001_paddle_billing.sql");
  expect(result.plan.indexOf("202611250001_google_play_billing.sql"))
    .toBeLessThan(result.plan.indexOf(SHARED_CONTRACT_MIGRATION));
  expect(result.plan.at(-1)).toBe(SHARED_CONTRACT_MIGRATION);
});

test("post-deploy snapshot passes only when catalog, security, RLS, and contract history agree", () => {
  expect(evaluateBillingPreflight(afterSnapshot(), { phase: "after" }).ok).toBe(true);
  const badHistory = evaluateBillingPreflight(afterSnapshot({ versions: commonVersions.filter(v => v !== "202611250001") }), { phase: "after" });
  expect(badHistory.ok).toBe(false);
  expect(badHistory.errors.join(" ")).toContain("historical provider bases");
  const badCatalog = evaluateBillingPreflight(afterSnapshot({ catalog_definition: "old Paddle definition" }), { phase: "after" });
  expect(badCatalog.errors.join(" ")).toContain("does not match");
  const badSecurity = evaluateBillingPreflight(afterSnapshot({
    functions: afterSnapshot().functions.map(fn => fn.proname === "effective_access_tier" ? { ...fn, empty_search_path: false } : fn),
  }), { phase: "after" });
  expect(badSecurity.errors.join(" ")).toContain("Security attributes invalid");
  const badRls = evaluateBillingPreflight(afterSnapshot({
    tables: afterSnapshot().tables.map(table => table.relname === "subscriptions" ? { ...table, rls: false } : table),
  }), { phase: "after" });
  expect(badRls.errors.join(" ")).toContain("RLS/SELECT ACL invalid");
});

test("current Google Play base is schema-only: no secret, cron, or external webhook activation", () => {
  const sql = readFileSync("supabase/migrations/202611250001_google_play_billing.sql", "utf8");
  const executableMigration = sql.replace(/\bAS\s+\$\$[\s\S]*?\$\$/gi, "AS $$<function-body>$$");
  expect(sql).not.toMatch(/\b(vault|secret\.decrypted_secret|cron\.schedule|pg_cron|net\.http_post)\b/i);
  expect(sql).not.toMatch(/https?:\/\//i);
  expect(executableMigration).not.toMatch(/(?:insert\s+into|update|delete\s+from)\s+private\.(subscriptions|access_grants|google_play_purchase_tokens)\b/i);
  expect(sql).toMatch(/grant\s+execute\s+on\s+function\s+public\.apply_google_play_entitlement[\s\S]*?to\s+service_role/i);
  expect(sql).toMatch(/revoke\s+all\s+on\s+function\s+public\.apply_google_play_entitlement[\s\S]*?from\s+public,anon,authenticated/i);
});

test("Paddle base migration is also inert until separately deployed credentials, functions, and webhook", () => {
  const sql = readFileSync("supabase/migrations/202611260001_paddle_billing.sql", "utf8");
  expect(sql).not.toMatch(/\b(vault|secret\.decrypted_secret|cron\.schedule|pg_cron|net\.http_post)\b/i);
  expect(sql).not.toMatch(/https?:\/\//i);
  const executableMigration = sql.replace(/\bAS\s+\$\$[\s\S]*?\$\$/gi, "AS $$<function-body>$$");
  expect(executableMigration).not.toMatch(/(?:insert\s+into|update|delete\s+from)\s+private\.(subscriptions|access_grants|paddle_transactions|paddle_webhook_events)\b/i);
  expect(sql).toMatch(/create\s+table(?:\s+if\s+not\s+exists)?\s+private\.paddle_webhook_events/i);
  expect(sql).toMatch(/grant\s+execute\s+on\s+function\s+public\.process_paddle_webhook_event[\s\S]*?to\s+service_role/i);
  expect(sql).toMatch(/revoke\s+all\s+on\s+function\s+public\.process_paddle_webhook_event[\s\S]*?from\s+public,anon,authenticated/i);
});
