# Paddle Live Production preflight — 2026-11-29

**Scope:** read-only Production inventory and a proposed selective cutover. No Production writes, function deploys, secrets, schedule, webhook activation, migrations, builds, or commercial transactions were performed in this review.

## Findings

- Supabase Production ref: `xzgyvydmoejtshfxjybi`.
- The remote migration ledger has 26 applied entries, ending at `202610180003`. The local directory has 45 versioned SQL files, so 19 are pending locally. No global `db push` is acceptable.
- The installed `public.plan_catalog()` is still the pre-provider function. It is `SECURITY DEFINER`, has an empty `search_path`, is executable by `authenticated` and `service_role`, and not by `anon`; however, it inner-joins the available Lifetime offer. Its current logic is incompatible with retiring Lifetime from sale and can hide Premium. The approved common contract fixes the catalog, but must be the final catalog-defining migration after both provider base migrations.
- The existing `private.access_grants` inventory has two currently valid Premium administrative grants for two distinct users: one `source_type=manual` without a source row, and one grant linked to a subscription with `provider=manual`. Both are independent of Lemon and must remain unchanged.
- Lemon-linked grants currently total three: one Lifetime purchase grant still valid, and two subscription grants whose `valid_until` dates have passed (their stored status remains `active`). The approved retirement migration targets those three exact records and compares every non-Lemon grant before/after. It keeps subscription and purchase history and does not delete users, libraries, books, files, preferences, or admin grants.
- The user reports the read-only Paddle Live audit passed, including onboarding, domain, and the two correct prices. This review did not repeat Paddle API calls.
- Production currently has no Paddle Edge Function deployments and no Paddle Edge secrets. The local DPAPI files for the Live credentials and existing webhook/reconcile material are present outside Git. Production Vault has no `paddle-reconcile-secret`.
- Production has no `pg_cron` or `pg_net` extension and no `cron.job` relation. The Live-only scheduler migration is required; Staging scheduler migration is excluded.
- Production still has the three old deployed billing endpoints `billing-checkout`, `billing-portal`, and `lemonsqueezy-webhook`. Six secret names beginning `LEMONSQUEEZY_` remain. Their values were not read. No Paddle functions have been deployed.
- Production has no Google Play Edge Functions, no `PLAY_BILLING_*`/`GOOGLE_PLAY_*` runtime secrets, and no scheduler. The Google Play base migration creates schema and service-role-only functions, but does not create a purchase, grant, webhook delivery, or external checkout by itself. Keep all Google Play functions, secrets, RTDN, and runtime schedule out of this rollout.
- The Live webhook destination was last recorded as inactive. This review did not re-read Paddle or activate it. Confirm its state and event list during the authorized change window before turning it on.

## Selective migration manifest and order

Apply only the following pending SQL files, one at a time, in the listed order. The Google Play migration is included only as inert shared-contract schema; it does not enable Google Play purchases. No Google Play functions, secrets, RTDN, or reconciliation schedule are deployed.

1. `202611250001_google_play_billing.sql` — structural provider base; no purchase or entitlement is created by the migration.
2. `202611250002_hide_lifetime_catalog_price.sql` — hide the Lifetime reference price while retaining historical grants.
3. `202611260001_paddle_billing.sql` — Paddle tables, RPCs, and provider columns. Its temporary `plan_catalog()` definition is not the final contract.
4. `202611260003_paddle_reconciliation_budget.sql` — Paddle bounded reconciliation state and RPCs.
5. `202611260005_fix_paddle_subscription_webhook_binding.sql`.
6. `202611260006_fix_paddle_plan_change_sync.sql`.
7. `202611260007_prefer_current_paddle_plan_item.sql`.
8. `202611260008_use_normalized_paddle_period.sql`.
9. `202611260009_accept_paddle_simulation_event_ids.sql`.
10. `202611270001_block_paddle_simulation_events_in_live.sql` — required Production guard.
11. `202611270003_paddle_live_reconciliation_schedule.sql` — Production URL only. It installs `pg_cron`/`pg_net`; the created job remains inert while its Vault secret is absent and its Edge Function is not deployed. Apply only after checking that precondition.
12. `202611280001_unified_provider_billing_contract.sql` — apply last among catalog/provider schema migrations. This is the sole final definition of `public.plan_catalog()`.

After each file succeeds, record that exact version in the Supabase migration ledger with `npx supabase migration repair --remote=xzgyvydmoejtshfxjybi --status applied <version>`. If SQL fails, do not mark it applied. Never use `supabase db push`, `--include-all`, or an unreviewed migration batch.

**Separate, post-Paddle validation:** `202611290001_retire_confirmed_lemonsqueezy_test_grants.sql`. Run only after Paddle is operational and the Lemon retirement postflight still finds exactly the three owner-confirmed test operations. It is not mixed into the schema bring-up. Exclude the older/superseded `202611270002`.

Explicitly exclude from this Paddle cutover:

- `202611160001_safe_staging_r2_gc.sql` and `202611180001_cloud_storage_tiers_and_local_tts.sql` — unrelated; do not change non-Billing benefits.
- `202611260002_retire_legacy_billing_provider.sql` — broad/destructive legacy removal.
- `202611260004_schedule_paddle_reconciliation.sql` — Staging URL.
- `202611270002_retire_confirmed_lemonsqueezy_test_rights.sql` — superseded retirement candidate.
- `202611270004_schedule_google_play_reconciliation.sql` — Google Play remains paused.

The active provider migrations `202611250001` and `202611260001` each replace `public.plan_catalog()`. Applying the common migration last is mandatory; deploying the provider schema migrations separately after it would reintroduce an incompatible catalog. The current cutover applies both schema bases and the finalizer together while all billing runtimes remain unavailable.

## Authorized cutover sequence (not executed)

1. Confirm the approved backup artifacts remain readable and their recorded restore verification is available; do not repeat the completed backup/restore work unless the owner asks or integrity checks fail.
2. Re-run the read-only manifest and baseline checks: target ref; exact 26 remote versions; current function source/ACL; offer/tier values; counts of the two admin grants, three Lemon grants, and other providers; Paddle/Google Play tables and function names. Stop if any baseline changed from this report.
3. Apply the 12 allowlisted migrations above individually, with a before/after catalog and schema check after the contract finalizer. Keep the billing UI/runtime unavailable during intermediate catalog definitions.
4. Deploy only these five Paddle functions from the reviewed local code: `paddle-pricing`, `paddle-checkout`, `paddle-portal`, `paddle-webhook`, `paddle-reconcile`. Use the project Production ref explicitly. No Google Play deployment command is part of the runbook.
5. Use `scripts/apply-paddle-live-production-secrets.ps1 -Apply` after reviewing its `ShouldProcess` confirmation. It now loads the newest local DPAPI credential file without printing values and configures only the Paddle Edge secrets plus the dedicated Vault reconcile secret. Verify names/presence only, never values.
6. The hourly reconcile job exists but cannot POST until the Vault bearer is available. After the functions and secrets are ready, run a single authorized authenticated reconcile check and verify `checked`, `updated`, and `deferred` against the Paddle-free Production baseline. No purchases or entitlement writes should be present to reconcile.
7. Confirm the webhook handler's signature guard with a rejected unsigned request and a valid Paddle-signed non-mutating event; then activate the already-created Live notification destination and verify the status/events via read-only Paddle API. Activation requires the cutover authorization. No transaction is created in this preflight.
8. Recheck `public.plan_catalog()` returns Free 500 MB/2 devices and Premium 10 GB/unlimited with reference values USD 3.99/34.99 and Lifetime unavailable. Verify `SECURITY DEFINER`, empty `search_path`, authenticated-only public catalog access, RLS, resolver ACL, and that no entitlement changes occurred.
9. Only after Paddle's runtime is verified, run the separate Lemon retirement migration above, then remove the three Lemon endpoints and the six `LEMONSQUEEZY_*` secret names. Preserve source billing/event/history rows. Verify both admin grants and all non-Lemon grants are byte-for-byte unchanged. External Lemon cancellation, if still needed, is separate from deleting Autumn Reader's integration.
10. Build and inspect the Windows commercial portable only after the Production endpoints are deployed and the approved release configuration is ready. Do not embed the API key; it is server-only. Check the embedded Supabase Production ref, client code, Paddle checkout flow, hash, and provenance. Coordinate its distribution with the web checkout switch.

## Google Play stays commercially paused

The required base schema migration introduces a private purchase-token table and database RPCs. Its RPC grants are limited to `service_role`, and the migration does not provision Google credentials or register a store callback. With no deployed Google Play functions, no Play secrets, no RTDN subscription, and no Play scheduler, the Android purchase path remains unavailable. Do not deploy `google-play-register-account`, `google-play-verify-purchase`, `google-play-notifications`, or `google-play-reconcile`; do not configure Play secrets, RTDN, or a Play cron job.

## Secrets and function configuration

Required Paddle Edge secret names: `PADDLE_ENVIRONMENT`, `PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET`, `PADDLE_RECONCILE_SECRET`, `PADDLE_CLIENT_TOKEN`, `PADDLE_PRODUCT_ID`, `PADDLE_MONTHLY_PRICE_ID`, `PADDLE_ANNUAL_PRICE_ID`, and `PADDLE_CHECKOUT_URL`. All are currently absent remotely. The reconcile bearer is also absent from Vault under `paddle-reconcile-secret`. The DPAPI inputs exist locally and remain outside the repository. No value is included in this report.

## Windows portable build readiness

Node, npm, Cargo, Rust, `node_modules`, the x86_64 MSVC Rust target, and the existing Staging native assets are present. The current PowerShell session cannot find `cl.exe`, `msbuild.exe`, or `vswhere.exe`; therefore the Windows native compiler prerequisites are not currently verified. The existing `build-windows-staging-portable.ps1` is hardcoded to Staging and must not be reused for a Production portable. Install/verify Microsoft C++ Build Tools with “Desktop development with C++”, then prepare a separate guarded Production build configuration and repeat endpoint/provenance checks. Tauri's Windows prerequisite guide requires Microsoft C++ Build Tools and WebView2; Windows 10 1803+ and newer generally include WebView2. See [Tauri Windows prerequisites](https://v2.tauri.app/start/prerequisites/).

No Production executable was built.

## Rollback and stop conditions

- Before a migration's `COMMIT`: abort that migration transaction. Previously committed migrations stay recorded; do not reverse them by rerunning historical SQL.
- After `COMMIT`: stop the rollout, keep checkout/webhook closed, and use a reviewed forward-fix migration. Do not delete provider records or grants to simulate rollback.
- If a deployed function or reconciliation is unhealthy: deactivate the Paddle Live webhook and pause the Paddle cron job; preserve notifications, database rows, and audit events while fixing forward. The prior Lemon integration is not a commercial fallback.
- Disaster recovery: restore the verified PostgreSQL/R2 copies only under a controlled recovery plan; reconcile all writes, purchases, webhooks, and object changes created after the backup before reopening service. Do not overwrite a live database as routine rollback.
- Stop on ledger drift, mismatch in either administrative grant, unexpected provider/grant changes, failed RLS/ACL checks, invalid webhook signature behavior, missing secrets, or a scheduler firing before the function is ready.

## Verdict

**NO-GO to execute or expose Paddle Live now.** The plan and allowlist are prepared, but Production currently has no Paddle runtime secrets/functions/scheduler, has an obsolete Lifetime-dependent catalog, and the Windows compiler is not available in the active session. The controlled cutover may be submitted for owner authorization with these explicit gates; approval of this preflight is not itself authorization to modify Production or activate the webhook.

### Read-only query limitation

A supplementary direct read of current `private.access_tiers` and `private.commercial_offers` values timed out without returning rows; it was interrupted without writes. The last recorded Production verification reports Free 500,000,000 bytes/two devices and Premium 10,000,000,000 bytes/unlimited. Recheck those exact rows in the authorized change-window preflight and stop if they differ; do not infer that this timed-out query succeeded.

## Authorized deployment attempt — pre-write gates (2026-11-29)

The owner authorized the controlled cutover, but the execution stopped before migration 1 as required because the encrypted R2 archive could not be verified as available on this Windows host. The prior CachyOS report identifies `autumn-reader-r2-20261129T191527Z.tar.gpg`, SHA-256 `586e2cc9947f16c6ceeadf87ac01d42e08cfabe71aa6930ec64d56e6f86c5398`, with 46 objects/59,713,848 bytes. The exact file was not found in the repository, backup directory, Windows user profile, or D:; WSL's default Ubuntu fails to mount because its `ext4.vhdx` path is missing. No R2 access or database writes were attempted after this gate failed.

The PostgreSQL encrypted backup remains available: `production-pre-paddle-20261128-193219Z.dump.aes`, 739,192 bytes, SHA-256 `433df097b6a1f5d2c217617148ac9463fedf773c407621a77bb1c06fa1afe316`. Its existing restore-validation report says HMAC verified, restore complete, PostgreSQL 17.12, Supabase Vault 0.3.2. No dump or restore was repeated.

Fresh read-only Production checks still show 26 migrations through `202610180003`; Free 500,000,000 bytes/two devices and Premium 10,000,000,000 bytes/unlimited; Premium TTS 25,000 and translation 20,000; two manual/admin grants for two users; three Lemon-linked grants, one still valid and two expired by date. Current reference offers are monthly USD 5.99 and Lifetime USD 119.99, with no annual row; the approved migration package is expected to normalize those references and hide Lifetime while preserving the grants.

`pg_cron` 1.6.4 and `pg_net` 0.20.4 are available but not installed; `supabase_vault` 0.3.1 is installed. No migrations, secrets, functions, schedule, webhook activation, or Live transactions were performed.

Visual Studio Build Tools 2026 18.10.2 is installed at `C:\Program Files (x86)\Microsoft Visual Studio\18\BuildTools`. `vswhere.exe`, `VsDevCmd.bat`, the x64 C++ compiler, and Windows SDK were verified; the developer environment loads successfully. Added `scripts/build-windows-production-portable.ps1` and `docs/WINDOWS_PRODUCTION_PORTABLE_BUILD.md`. The builder parser and no-build invocation pass. `.env.production.local` is absent, so no Production portable was compiled. The R2 backup availability gate remains the sole blocker to backend writes in this attempt.

## Revalidación posterior — 2026-11-29

El respaldo R2 ya está accesible en Windows: el archivo cifrado mide 48.725.886 bytes y su SHA-256 coincide con el manifiesto (`586e2cc9947f16c6ceeadf87ac01d42e08cfabe71aa6930ec64d56e6f86c5398`). El respaldo PostgreSQL cifrado también conserva el hash previamente registrado. No se repitieron descargas ni restauraciones.

**Corte detenido antes de toda escritura.** Una consulta de claves a Supabase CLI devolvió una clave legacy `service_role` completa y el error del parser la reprodujo en la salida de la herramienta. La credencial se considera comprometida; el valor no se registra aquí. Rotarla desde el Dashboard y actualizar sus consumidores antes de continuar. No volver a usar el endpoint CLI que enumera las claves. No se aplicaron migraciones ni se configuraron secretos, funciones, cron o webhook; no se iniciaron transacciones Live. La configuración `.env.production.local` y la compilación comercial quedan pendientes hasta revalidar la clave pública desde una fuente segura luego de la rotación.

Veredicto de esta ejecución: **NO-GO** por incidente de credencial; reanudar desde la migración 1 después de la rotación, sin repetir backup/restore.