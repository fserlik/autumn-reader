import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import {
  buildBillingMigrationPlan,
  EXCLUDED_RETIREMENT_MIGRATIONS,
  FROZEN_CATALOG_REDEFINITIONS,
  PROVIDER_STRUCTURAL_MIGRATIONS,
  PROVIDER_SCHEMA_MIGRATIONS,
  SHARED_CONTRACT_MIGRATION,
} from "../../scripts/billing-migration-plan.mjs";

const migrationDir = "supabase/migrations";
const definition = /\bcreate\s+(?:or\s+replace\s+)?function\s+(?:"?public"?)\s*\.\s*"?plan_catalog"?\s*\(/i;

function definitions(): string[] {
  return fs.readdirSync(migrationDir)
    .filter(file => file.endsWith(".sql"))
    .filter(file => definition.test(fs.readFileSync(path.join(migrationDir, file), "utf8")));
}

test("only frozen migrations and the shared owner define public.plan_catalog", () => {
  expect(definitions().sort()).toEqual([...FROZEN_CATALOG_REDEFINITIONS, SHARED_CONTRACT_MIGRATION].sort());
});

const sequences: Array<[string, Array<"google_play" | "paddle">]> = [
  ["Google Play only", ["google_play"]],
  ["Paddle only", ["paddle"]],
  ["Google Play then Paddle", ["google_play", "paddle"]],
  ["Paddle then Google Play", ["paddle", "google_play"]],
];

test.each(sequences)("%s is planned with the shared owner appended automatically", (_name, providers) => {
  const plan = buildBillingMigrationPlan(providers);
  expect(plan.at(-1)).toBe(SHARED_CONTRACT_MIGRATION);
  expect(plan.filter(file => file === SHARED_CONTRACT_MIGRATION)).toHaveLength(1);
  expect(new Set(plan).size).toBe(plan.length);
  expect(plan).not.toContain(EXCLUDED_RETIREMENT_MIGRATIONS[0]);
  expect(plan).not.toContain(EXCLUDED_RETIREMENT_MIGRATIONS[1]);
  for (const file of plan) expect(fs.existsSync(path.join(migrationDir, file)), file).toBe(true);
});

test("provider bundles omit environment cron jobs from disposable schema plans", () => {
  const schemaFiles = Object.values(PROVIDER_SCHEMA_MIGRATIONS).flat();
  for (const schedule of [
    "202611260004_schedule_paddle_reconciliation.sql",
    "202611270003_paddle_live_reconciliation_schedule.sql",
    "202611270004_schedule_google_play_reconciliation.sql",
  ]) expect(schemaFiles).not.toContain(schedule);
});

test("the initial Production cut requires both legacy provider bases before the owner", () => {
  const plan = buildBillingMigrationPlan(["google_play", "paddle"], { target: "production_initial" });
  expect(plan.at(-1)).toBe(SHARED_CONTRACT_MIGRATION);
  expect(() => buildBillingMigrationPlan(["google_play"], { target: "production_initial" }))
    .toThrow("must include both Google Play and Paddle");
});

test("Google Play Production includes both agreed structural bases but excludes Paddle activation migrations", () => {
  const plan = buildBillingMigrationPlan(["google_play"], { target: "production_google_play" });
  expect(plan).toEqual([
    PROVIDER_STRUCTURAL_MIGRATIONS.google_play,
    PROVIDER_STRUCTURAL_MIGRATIONS.paddle,
    "202611250002_hide_lifetime_catalog_price.sql",
    SHARED_CONTRACT_MIGRATION,
  ]);
  expect(plan).toContain(PROVIDER_STRUCTURAL_MIGRATIONS.paddle);
  expect(plan.filter(file => PROVIDER_SCHEMA_MIGRATIONS.paddle.includes(file)))
    .toEqual([PROVIDER_STRUCTURAL_MIGRATIONS.paddle]);
  expect(plan).not.toContain(EXCLUDED_RETIREMENT_MIGRATIONS[0]);
  expect(plan).not.toContain(EXCLUDED_RETIREMENT_MIGRATIONS[1]);
  expect(plan).not.toContain("202611270003_paddle_live_reconciliation_schedule.sql");
  expect(plan).not.toContain("202611270004_schedule_google_play_reconciliation.sql");
  expect(() => buildBillingMigrationPlan(["google_play", "paddle"], { target: "production_google_play" }))
    .toThrow("requires a clean provider ledger");
});

test("Staging's exact applied provider ledger produces an owner-only plan", () => {
  const installed = [...PROVIDER_SCHEMA_MIGRATIONS.google_play, ...PROVIDER_SCHEMA_MIGRATIONS.paddle];
  const stagingLedger = [
    ...installed,
    "202611260002_retire_legacy_billing_provider.sql",
    "202611270004_schedule_google_play_reconciliation.sql",
  ];
  const plan = buildBillingMigrationPlan(["google_play", "paddle"], { target: "staging", appliedMigrations: stagingLedger });
  expect(plan)
    .toEqual([SHARED_CONTRACT_MIGRATION]);
  expect(buildBillingMigrationPlan(["google_play", "paddle"], {
    target: "staging", appliedMigrations: [...stagingLedger, SHARED_CONTRACT_MIGRATION],
  }))
    .toEqual([]);
  expect(plan).not.toContain(EXCLUDED_RETIREMENT_MIGRATIONS[0]);
  expect(plan).not.toContain(EXCLUDED_RETIREMENT_MIGRATIONS[1]);
});

test("the exact ledger blocks incomplete Staging and unsafe post-contract provider additions", () => {
  const googlePlayApplied = [...PROVIDER_SCHEMA_MIGRATIONS.google_play];
  expect(() => buildBillingMigrationPlan(["google_play", "paddle"], {
    target: "disposable", appliedMigrations: [...googlePlayApplied, SHARED_CONTRACT_MIGRATION],
  })).toThrow("cannot be added with its historical base migration");
  expect(() => buildBillingMigrationPlan(["google_play"], {
    target: "staging", appliedMigrations: googlePlayApplied,
  })).toThrow("requires every Google Play and Paddle schema migration");
  expect(() => buildBillingMigrationPlan(["google_play", "paddle"], {
    target: "production_initial", appliedMigrations: [SHARED_CONTRACT_MIGRATION],
  })).toThrow("initial Production cut must include both");
});

test("invalid provider lists fail closed", () => {
  expect(() => buildBillingMigrationPlan([])).toThrow("Select the requested providers");
  expect(() => buildBillingMigrationPlan(["lemonsqueezy"] as never)).toThrow("Unsupported provider");
  expect(() => buildBillingMigrationPlan(["paddle", "paddle"])).toThrow("listed more than once");
});
