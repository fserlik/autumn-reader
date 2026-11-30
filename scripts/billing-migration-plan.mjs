import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SHARED_CONTRACT_MIGRATION = "202611280001_unified_provider_billing_contract.sql";
export const PROVIDER_STRUCTURAL_MIGRATIONS = Object.freeze({
  google_play: "202611250001_google_play_billing.sql",
  paddle: "202611260001_paddle_billing.sql",
});

// Schema migrations only. Environment-specific cron migrations are managed in
// a separate release step; retirement migrations are intentionally excluded.
export const PROVIDER_SCHEMA_MIGRATIONS = Object.freeze({
  google_play: Object.freeze([
    "202611250001_google_play_billing.sql",
    "202611250002_hide_lifetime_catalog_price.sql",
  ]),
  paddle: Object.freeze([
    "202611260001_paddle_billing.sql",
    "202611260003_paddle_reconciliation_budget.sql",
    "202611260005_fix_paddle_subscription_webhook_binding.sql",
    "202611260006_fix_paddle_plan_change_sync.sql",
    "202611260007_prefer_current_paddle_plan_item.sql",
    "202611260008_use_normalized_paddle_period.sql",
    "202611260009_accept_paddle_simulation_event_ids.sql",
    "202611270001_block_paddle_simulation_events_in_live.sql",
  ]),
});

export const FROZEN_CATALOG_REDEFINITIONS = Object.freeze([
  "202610020001_account_plans.sql",
  "202610180001_premium_entitlements.sql",
  "202611250001_google_play_billing.sql",
  "202611260001_paddle_billing.sql",
]);

export const EXCLUDED_RETIREMENT_MIGRATIONS = Object.freeze([
  "202611260002_retire_legacy_billing_provider.sql",
  "202611270002_retire_confirmed_lemonsqueezy_test_rights.sql",
]);

export function buildBillingMigrationPlan(providerOrder, options = {}) {
  if (!Array.isArray(providerOrder) || providerOrder.length === 0) {
    throw new Error("Select the requested providers: google_play and/or paddle.");
  }
  const appliedMigrations = new Set(options.appliedMigrations ?? []);
  const contractApplied = appliedMigrations.has(SHARED_CONTRACT_MIGRATION);
  const target = options.target ?? "disposable";
  if (!["disposable", "production_initial", "production_google_play", "staging"].includes(target)) {
    throw new Error(`Unsupported billing migration target: ${target}`);
  }
  const seen = new Set();
  for (const provider of providerOrder) {
    if (!Object.hasOwn(PROVIDER_SCHEMA_MIGRATIONS, provider)) {
      throw new Error(`Unsupported provider in billing migration plan: ${provider}`);
    }
    if (seen.has(provider)) throw new Error(`Provider listed more than once: ${provider}`);
    seen.add(provider);
  }

  const providerInstalled = provider => PROVIDER_SCHEMA_MIGRATIONS[provider]
    .every(file => appliedMigrations.has(file));
  if (target === "production_initial" &&
      (contractApplied || Object.values(PROVIDER_SCHEMA_MIGRATIONS).flat().some(file => appliedMigrations.has(file)) ||
       seen.size !== 2 || !seen.has("google_play") || !seen.has("paddle"))) {
    throw new Error("The initial Production cut must include both Google Play and Paddle before the shared contract.");
  }
  if (target === "production_google_play" &&
      (contractApplied || seen.size !== 1 || !seen.has("google_play") ||
       Object.values(PROVIDER_SCHEMA_MIGRATIONS).flat().some(file => appliedMigrations.has(file)))) {
    throw new Error("A Google Play Production cut requires a clean provider ledger, the Google Play request, and no previously applied provider or shared-contract migration.");
  }
  if (target === "staging" &&
      (!providerInstalled("google_play") || !providerInstalled("paddle"))) {
    throw new Error("Staging finalization requires every Google Play and Paddle schema migration to be recorded as applied.");
  }
  if (contractApplied) {
    const lateProviders = providerOrder.filter(provider => !providerInstalled(provider));
    if (lateProviders.length) {
      throw new Error(`Provider ${lateProviders.join(", ")} cannot be added with its historical base migration after the shared contract; prepare a reviewed forward-only provider migration.`);
    }
    return [];
  }
  if (target === "production_google_play") {
    // The agreed common contract is based on both historical structural
    // migrations. Include Paddle's schema base only; do not include Paddle's
    // reconciliation/webhook/simulation/Live migrations or its scheduler.
    const productionPlan = [
      PROVIDER_STRUCTURAL_MIGRATIONS.google_play,
      PROVIDER_STRUCTURAL_MIGRATIONS.paddle,
      "202611250002_hide_lifetime_catalog_price.sql",
      SHARED_CONTRACT_MIGRATION,
    ];
    const migrationDir = path.join(root, "supabase", "migrations");
    for (const file of productionPlan) {
      if (!fs.existsSync(path.join(migrationDir, file))) {
        throw new Error(`Billing migration is missing: ${file}`);
      }
    }
    return productionPlan;
  }
  const plan = [];
  for (const provider of providerOrder) {
    plan.push(...PROVIDER_SCHEMA_MIGRATIONS[provider].filter(file => !appliedMigrations.has(file)));
  }
  plan.push(SHARED_CONTRACT_MIGRATION);

  const migrationDir = path.join(root, "supabase", "migrations");
  for (const file of plan) {
    if (!fs.existsSync(path.join(migrationDir, file))) {
      throw new Error(`Billing migration is missing: ${file}`);
    }
  }
  if (plan.some(file => EXCLUDED_RETIREMENT_MIGRATIONS.includes(file))) {
    throw new Error("Retirement migrations must never be included in this plan.");
  }
  return plan;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const providers = [];
  const options = { appliedMigrations: [] };
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith("--applied=")) {
      options.appliedMigrations = arg.slice("--applied=".length).split(",").filter(Boolean);
    }
    else if (arg.startsWith("--target=")) options.target = arg.slice("--target=".length);
    else providers.push(arg);
  }
  const plan = buildBillingMigrationPlan(providers, options);
  process.stdout.write(`${plan.join("\n")}\n`);
}
