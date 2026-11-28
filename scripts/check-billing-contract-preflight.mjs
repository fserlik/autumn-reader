import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  FROZEN_CATALOG_REDEFINITIONS,
  PROVIDER_SCHEMA_MIGRATIONS,
  SHARED_CONTRACT_MIGRATION,
  buildBillingMigrationPlan,
} from "./billing-migration-plan.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const migrationsDir = path.join(root, "supabase", "migrations");
const contractVersion = SHARED_CONTRACT_MIGRATION.slice(0, 12);
const BASE_VERSION = Object.freeze({
  google_play: PROVIDER_SCHEMA_MIGRATIONS.google_play[0].slice(0, 12),
  paddle: PROVIDER_SCHEMA_MIGRATIONS.paddle[0].slice(0, 12),
});

const SNAPSHOT_SQL = String.raw`
BEGIN READ ONLY;
WITH
auth_context AS MATERIALIZED (
  SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true) AS configured
),
catalog_result AS MATERIALIZED (
  SELECT public.plan_catalog() AS value FROM auth_context
),
history AS MATERIALIZED (
  SELECT coalesce(array_agg(version::text ORDER BY version::text),ARRAY[]::text[]) AS versions
  FROM supabase_migrations.schema_migrations
),
functions AS MATERIALIZED (
  SELECT p.proname,
    p.prosecdef AS security_definer,
    coalesce(p.proconfig,ARRAY[]::text[]) @> ARRAY['search_path=""']::text[] AS empty_search_path,
    has_function_privilege('public',p.oid,'EXECUTE') AS public_execute,
    has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute,
    has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_execute,
    has_function_privilege('service_role',p.oid,'EXECUTE') AS service_role_execute,
    pg_get_functiondef(p.oid) AS definition
  FROM pg_proc p
  WHERE p.oid IN (
    'private.effective_access_tier(uuid)'::regprocedure,
    'private.effective_plan_code(uuid)'::regprocedure,
    'private.user_entitlements(uuid)'::regprocedure,
    'public.plan_catalog()'::regprocedure
  )
),
tiers AS MATERIALIZED (
  SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.code),'[]'::jsonb) AS rows
  FROM private.access_tiers t WHERE t.code IN ('free','premium')
),
offers AS MATERIALIZED (
  SELECT coalesce(jsonb_agg(to_jsonb(o) ORDER BY o.code),'[]'::jsonb) AS rows
  FROM private.commercial_offers o
  WHERE o.code IN ('premium_monthly','premium_annual','premium_lifetime')
),
tables AS MATERIALIZED (
  SELECT c.relname,
    c.relrowsecurity AS rls,
    has_table_privilege('public',c.oid,'SELECT') AS public_select,
    has_table_privilege('anon',c.oid,'SELECT') AS anon_select,
    has_table_privilege('authenticated',c.oid,'SELECT') AS authenticated_select,
    has_table_privilege('service_role',c.oid,'SELECT') AS service_role_select
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='private' AND c.relkind IN ('r','p')
    AND c.relname=ANY(ARRAY[
      'access_tiers','commercial_offers','plan_catalog','subscriptions','purchases','access_grants',
      'google_play_purchase_tokens','google_play_accounts','google_play_notification_events',
      'paddle_checkout_requests','paddle_transactions','paddle_adjustments',
      'paddle_webhook_events','paddle_reconcile_state'
    ])
),
rights AS MATERIALIZED (
  SELECT
    (SELECT count(*) FROM private.subscriptions WHERE provider='lemonsqueezy') AS lemon_subscriptions,
    (SELECT count(*) FROM private.purchases WHERE provider='lemonsqueezy') AS lemon_purchases,
    (SELECT count(*) FROM private.access_grants g WHERE
      g.subscription_id IN (SELECT id FROM private.subscriptions WHERE provider='lemonsqueezy') OR
      g.purchase_id IN (SELECT id FROM private.purchases WHERE provider='lemonsqueezy')) AS lemon_linked_grants,
    (SELECT count(*) FROM private.access_grants g WHERE g.status='active' AND
      (g.source_type='manual' OR EXISTS (
        SELECT 1 FROM private.subscriptions s WHERE s.id=g.subscription_id AND s.provider='manual'
      ))) AS active_administrative_grants
)
SELECT jsonb_build_object(
  'versions',history.versions,
  'catalog',catalog_result.value,
  'catalog_definition',(SELECT definition FROM functions WHERE proname='plan_catalog'),
  'functions',(SELECT jsonb_agg(to_jsonb(f) ORDER BY f.proname) FROM functions f),
  'tiers',tiers.rows,
  'offers',offers.rows,
  'tables',(SELECT jsonb_agg(to_jsonb(t) ORDER BY t.relname) FROM tables t),
  'rights',to_jsonb(rights)
)::text
FROM history,catalog_result,tiers,offers,rights;
ROLLBACK;
`;

function laterCatalogRedefinitions() {
  return fs.readdirSync(migrationsDir)
    .filter(name => /^\d{12}_.*\.sql$/.test(name) && name.slice(0, 12) > contractVersion)
    .filter(name => /\bcreate\s+(?:or\s+replace\s+)?function\s+(?:"?public"?)\s*\.\s*"?plan_catalog"?\s*\(/i.test(
      fs.readFileSync(path.join(migrationsDir, name), "utf8"),
    ));
}

function localCatalogRedefinitions() {
  return fs.readdirSync(migrationsDir)
    .filter(name => name.endsWith(".sql"))
    .filter(name => /\bcreate\s+(?:or\s+replace\s+)?function\s+(?:"?public"?)\s*\.\s*"?plan_catalog"?\s*\(/i.test(
      fs.readFileSync(path.join(migrationsDir, name), "utf8"),
    ));
}

export function evaluateBillingPreflight(snapshot, { phase = "before", order = ["paddle", "google_play"], target = "production_initial" } = {}) {
  const errors = [];
  const versions = new Set(snapshot.versions ?? []);
  const appliedMigrations = fs.readdirSync(migrationsDir)
    .filter(name => /^\d{12}_.*\.sql$/.test(name) && versions.has(name.slice(0, 12)));
  const commonApplied = versions.has(contractVersion);
  const installedProviders = Object.entries(PROVIDER_SCHEMA_MIGRATIONS)
    .filter(([, files]) => files.every(file => appliedMigrations.includes(file)))
    .map(([provider]) => provider);
  const anyProviderMigrationApplied = appliedMigrations.some(file =>
    Object.values(PROVIDER_SCHEMA_MIGRATIONS).flat().includes(file));
  const bothInstalled = installedProviders.length === 2;
  const bothBasesApplied = Object.values(BASE_VERSION).every(version => versions.has(version));

  for (const [dependency, label] of [["202610180001", "premium entitlements"], ["202610180003", "billing audit/R2 baseline"]]) {
    if (!versions.has(dependency)) errors.push(`Missing required migration ${dependency} (${label}).`);
  }
  if (commonApplied && !bothBasesApplied) {
    errors.push("The shared contract is recorded before both historical provider bases; unsafe history/order.");
  }
  if (commonApplied && installedProviders.some(provider => BASE_VERSION[provider] > contractVersion)) {
    errors.push("A provider base migration is versioned after the shared contract and may overwrite it.");
  }
  const later = laterCatalogRedefinitions();
  if (later.length) errors.push(`Later migrations redefine the shared catalog: ${later.join(", ")}.`);
  const allowedCatalogOwners = new Set([...FROZEN_CATALOG_REDEFINITIONS, SHARED_CONTRACT_MIGRATION]);
  const unexpectedOwners = localCatalogRedefinitions().filter(name => !allowedCatalogOwners.has(name));
  const missingOwners = [...allowedCatalogOwners].filter(name => !localCatalogRedefinitions().includes(name));
  if (unexpectedOwners.length) errors.push(`Unreviewed catalog migration source detected: ${unexpectedOwners.join(", ")}.`);
  if (missingOwners.length) errors.push(`Expected frozen/shared catalog migration source is missing: ${missingOwners.join(", ")}.`);

  let plan = [];
  try {
    if (commonApplied) {
      if (!bothInstalled) errors.push("Cannot continue: the contract is recorded before all selected provider schema migrations; a historical migration could overwrite it.");
      if (bothInstalled) plan = [];
    } else {
      if (phase === "after") errors.push("Requested after-check but the shared contract is not in migration history.");
      const selectedTarget = target === "staging" && bothInstalled ? "staging" :
        target === "production_initial" && !anyProviderMigrationApplied ? "production_initial" : "disposable";
      plan = buildBillingMigrationPlan(order, {
        target: selectedTarget,
        appliedMigrations,
      });
      if (!bothBasesApplied) {
        const plannedVersions = new Set(plan.map(name => name.slice(0, 12)));
        for (const version of Object.values(BASE_VERSION)) {
          if (!versions.has(version) && !plannedVersions.has(version)) {
            errors.push(`Provider base ${version} is neither applied nor planned before the shared contract.`);
          }
        }
      }
      if (plan.at(-1) !== SHARED_CONTRACT_MIGRATION) errors.push("The common contract is not the final planned migration.");
    }
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  }

  if (phase === "after" || commonApplied) {
    const definition = snapshot.catalog_definition ?? "";
    const canonical = definition.includes("'monthly_usd_cents',399") &&
      definition.includes("'annual_usd_cents',3499") &&
      definition.includes("'lifetime_usd_cents',null") &&
      definition.includes("private.access_tiers") &&
      !definition.includes("private.commercial_offers");
    if (!canonical) errors.push("Effective public.plan_catalog() does not match the shared canonical contract.");
    const plans = snapshot.catalog ?? [];
    const free = plans.find(row => row.code === "free");
    const premium = plans.find(row => row.code === "premium");
    if (plans.length !== 2 || free?.cloud_bytes !== 500000000 || free?.max_devices !== 2 ||
        premium?.cloud_bytes !== 10000000000 || premium?.max_devices !== null ||
        premium?.monthly_usd_cents !== 399 || premium?.annual_usd_cents !== 3499 ||
        premium?.lifetime_usd_cents !== null) {
      errors.push("Effective Free/Premium catalog values do not match the approved contract.");
    }
    for (const fn of snapshot.functions ?? []) {
      if (!fn.security_definer || !fn.empty_search_path) errors.push(`Security attributes invalid for ${fn.proname}.`);
      if (["effective_access_tier", "effective_plan_code", "user_entitlements"].includes(fn.proname) &&
          (fn.public_execute || fn.anon_execute || fn.authenticated_execute || fn.service_role_execute)) {
        errors.push(`Private resolver ACL is too broad for ${fn.proname}.`);
      }
      if (fn.proname === "plan_catalog" && (fn.public_execute || fn.anon_execute ||
          !fn.authenticated_execute || fn.service_role_execute)) {
        errors.push("public.plan_catalog() ACL differs from authenticated-only contract.");
      }
    }
    if ((snapshot.functions ?? []).length !== 4) errors.push("One or more required resolver/catalog functions are missing.");
    for (const table of snapshot.tables ?? []) {
      if (!table.rls || table.public_select || table.anon_select || table.authenticated_select || !table.service_role_select) {
        errors.push(`RLS/SELECT ACL invalid for private.${table.relname}.`);
      }
    }
    if (!(snapshot.tables ?? []).some(table => table.relname === "access_grants")) errors.push("private.access_grants security state was not observed.");
    const tiers = new Map((snapshot.tiers ?? []).map(row => [row.code, row]));
    const freeTier = tiers.get("free");
    const premiumTier = tiers.get("premium");
    if (!freeTier || !premiumTier || freeTier.cloud_bytes !== 500000000 || freeTier.max_devices !== 2 ||
        premiumTier.cloud_bytes !== 10000000000 || premiumTier.max_devices !== null) {
      errors.push("Stored Free/Premium quotas differ from the approved contract.");
    }
    const offers = new Map((snapshot.offers ?? []).map(row => [row.code, row]));
    if (offers.get("premium_monthly")?.price_usd_cents !== 399 ||
        offers.get("premium_annual")?.price_usd_cents !== 3499 ||
        offers.get("premium_lifetime")?.available !== false) {
      errors.push("Internal reference offers or Lifetime availability differ from the contract.");
    }
  }

  return { ok: errors.length === 0, phase, plan, errors, installedProviders, commonApplied };
}

function parseArgs(args) {
  const options = { phase: "before", target: "production_initial", order: ["paddle", "google_play"] };
  for (const arg of args) {
    if (arg === "--help" || arg === "-h") return { help: true };
    if (arg.startsWith("--phase=")) options.phase = arg.slice(8);
    else if (arg.startsWith("--target=")) options.target = arg.slice(9);
    else if (arg.startsWith("--order=")) options.order = arg.slice(8).split(",");
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!["before", "after"].includes(options.phase)) throw new Error("--phase must be before or after.");
  return options;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) {
      console.log("Read-only billing migration preflight. Configure PGHOST, PGPORT, PGDATABASE, PGUSER and secure PG authentication first.");
      console.log("Usage: node scripts/check-billing-contract-preflight.mjs --phase=before|after --target=production_initial|staging --order=paddle,google_play");
      process.exit(0);
    }
    const psql = process.env.BILLING_PREFLIGHT_PSQL || "psql";
    const result = spawnSync(psql, ["-X", "-w", "-qAt", "-v", "ON_ERROR_STOP=1", "-c", SNAPSHOT_SQL], {
      cwd: root,
      encoding: "utf8",
      env: process.env,
      timeout: 60000,
      maxBuffer: 2 * 1024 * 1024,
    });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`Read-only PostgreSQL snapshot failed (exit ${result.status}). ${result.stderr.trim()}`);
    const json = result.stdout.split(/\r?\n/).find(line => line.trim().startsWith("{"));
    if (!json) throw new Error("PostgreSQL returned no preflight snapshot.");
    const report = evaluateBillingPreflight(JSON.parse(json), options);
    console.log(JSON.stringify({ ...report, database: process.env.PGDATABASE ?? "(from PostgreSQL service)" }, null, 2));
    if (!report.ok) process.exitCode = 2;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
}
