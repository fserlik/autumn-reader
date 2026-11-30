export type BillingProvider = "google_play" | "paddle";

export const SHARED_CONTRACT_MIGRATION: string;
export const PROVIDER_SCHEMA_MIGRATIONS: Readonly<Record<BillingProvider, readonly string[]>>;
export const FROZEN_CATALOG_REDEFINITIONS: readonly string[];
export const EXCLUDED_RETIREMENT_MIGRATIONS: readonly string[];
export interface BillingMigrationPlanOptions {
  /** Exact migration filenames present in the remote/local migration ledger. */
  appliedMigrations?: string[];
  target?: "disposable" | "production_initial" | "staging";
}
export function buildBillingMigrationPlan(
  providerOrder: BillingProvider[],
  options?: BillingMigrationPlanOptions,
): string[];
