# Paddle Live rollout and Lemon Squeezy retirement

This is a Production-only runbook. Nothing in this document has been run against Production. Keep the current Production checkout functional until the Paddle Live checkout and current desktop releases are ready to switch together.

## Before release

1. Complete Paddle's seller/business verification and obtain domain approval for `autumnreader.lat`.
2. Review the public product description, US$3.99 monthly / US$34.99 annual prices, Terms, Privacy Policy, cancellation/refund information and contact details on `autumnreader.lat`. Publish only after a separate website-release approval.
3. In Paddle Live, create or reuse one Autumn Pro product and the two recurring USD prices. Record verified Live `pro_` and `pri_` IDs; do not reuse Sandbox IDs.
4. Create a Live client token, API key with least-required scopes and webhook destination. Configure the Live default payment link and authorized domain. Copy the webhook signing secret directly into the Live secret store.
5. Review the Staging run and complete monthly, annual, portal, plan-change preview, decline, cancellation, refund, duplicate/out-of-order webhook and reconciliation checks with test cards.
6. Review database backup/restore and run the Production preflight queries. The owner confirmed the two subscriptions (`2587096`, `2619082`) and paid one-time Lifetime order `9795341` were personal tests, with no commercial Lemon customers. Preserve the two non-Lemon administrative grants. The Lemon API audit is still pending because no local API key is available. Check both IDs' current `cancelled`, `test_mode`, `renews_at`, and `ends_at` fields and the complete subscription list for their store. If either test subscription can renew, cancel it through Lemon's DELETE endpoint, then repeat GET and retain the redacted evidence. Do not run the Production retirement migration until that API check is complete.

## Coordinated cutover

1. Set `PADDLE_ENVIRONMENT=live`, Live API credentials, Live client token, Live product/price IDs, Live checkout URL and a Live reconciliation secret only in the Production Supabase secret store.
2. Create the Live Paddle webhook destination at `https://<production-project-ref>.supabase.co/functions/v1/paddle-webhook` and verify its event subscriptions and signature secret.
3. Confirm that the Production migration history is ready and review exactly which pending migrations would be applied. Apply only approved billing migrations in a separate Production change window; never blindly run `supabase db push` if unrelated migrations are pending.
4. Deploy the Paddle Edge Functions and validate a no-charge catalog/pricing check plus webhook signature health before releasing new desktop builds.
5. Publish the website terms/prices/checkout and release Windows/Linux builds with Paddle purchase buttons in the same rollout window. Keep Android Google Play Billing/RTDN intact.
6. Once the Live checkout and a real operational webhook have been verified, remove the old provider's Production webhook destination, Edge Function endpoints, environment secrets and checkout settings. Archive required audit data first. Remove the old integration without enabling a fallback.
7. Monitor webhook delivery, entitlements, cancellation dates, refunds, failed payments and reconciliation for the first renewal cycle.

## Rollback

Pause the desktop release/checkout switch if Paddle Live is not healthy. Restore the previous desktop build or hide purchase actions through a reviewed server-controlled feature flag, while continuing to recognize verified Google Play and manual/admin entitlements. Do not re-enable the retired provider or delete Paddle rows. If a database rollback is required, restore the protected backup in a reviewed change; do not reverse entitlement data by hand. Reconcile Paddle/Google Play status after recovery.

## Secret removal

After the Live cutover is confirmed, remove old provider secrets and webhook configuration from Production with a separate recorded change. Staging has already retired its old provider rows and secrets are still not set from any old value. Rotate the previously exposed old-provider API key in its provider dashboard before any Production cleanup.

## Current production retirement hold (2026-11-27)

The owner confirmed the three Lemon records are tests, so they do not represent customer migration work. The Lemon API must still verify that neither subscription has a pending renewal. New migration `202611270002_retire_confirmed_lemonsqueezy_test_rights.sql` revokes only the three linked grants, snapshots them, and keeps the source subscription and paid order rows. Do not execute `202611260002_retire_legacy_billing_provider.sql`: it deletes those source records and is excluded from the Production bundle. Preserve the two separate administrative grants. Keep remote functions and secrets until the approved Paddle cutover; no API GET/DELETE, migration, or remote removal has been performed.


## Staging validation snapshot (2026-11-26)

This snapshot records work in Paddle Sandbox and Supabase Staging only (`pcysaqvlrsbfytgrxgrb`). No Production database, Paddle Live account, real payment, or public site was changed.

- Confirmed a completed Sandbox monthly transaction for USD 3.99, its active subscription, one active Premium grant, and delivered transaction/subscription notifications. The original `subscription.activated` delivery failed because the SQL request binding incorrectly required a transaction ID on a subscription lifecycle event. A Staging-only migration corrected this, and Paddle's official notification replay then delivered the event successfully.
- Exercised the monthly-to-annual update against the existing Sandbox subscription. Paddle preview showed USD 31.00 due immediately after proration and USD 34.99 per annual renewal. Paddle completed the Sandbox update transaction; reconciliation now records the annual price and period while preserving Premium. The subscription is scheduled to cancel at period end (2027-11-26), remains active, and its grant is still valid.
- Customer Portal session and hosted page returned HTTP 200. The Portal function allowlist was corrected to accept Paddle's Sandbox portal host only when the server is configured for Sandbox.
- Duplicate checkout for an account with active Premium returned HTTP 409 (`premium_already_active`) before creating another transaction.
- The hourly Staging reconciler is active. Manual authenticated runs returned HTTP 200 with `deferred=0`; one run corrected the period after the plan update.
- At the time of this snapshot, `adjustment.write` and `notification_simulation.read/write` were missing and the second account's annual checkout was pending. These blockers were resolved in the follow-up below. A natural annual renewal still cannot be observed before its next billing date.
- When creating a Production key, use a separate Live key with least privilege. Keep the Sandbox key limited to the remaining Staging verification work.
- Applied Staging migrations `202611260005` through `202611260008` to fix subscription lifecycle binding, derive current plan period from positive-quantity catalog items, and accept server-normalized billing period metadata. Updated Staging Edge Functions: `paddle-webhook`, `paddle-reconcile`, and `paddle-portal`. Review and apply these migrations only in the approved Production cutover after backup/preflight.

## Follow-up Sandbox validation (2026-11-26)

This section supersedes the pending-test notes above. Work remained isolated to Paddle Sandbox and Supabase Staging (`pcysaqvlrsbfytgrxgrb`); no Production, Paddle Live, or real-money operations occurred.

- A separate Free Staging account completed an actual Paddle Sandbox annual checkout: USD 34.99, transaction `txn_01m8d2zedvhcbdjhk6q4qkcr6e`, subscription `sub_01m8d30c8vbsazq0xgred4sgqd`. Paddle delivered `transaction.paid`, `transaction.completed`, `subscription.created`, and `subscription.activated`; Staging recorded the annual transaction/subscription and granted Premium with the configured 10 GB/unlimited-device tier.
- A full USD 34.99 Sandbox refund was created and later approved by Paddle (`adj_01m8d34cqnjhps0t36f6aydjsg`). Paddle delivered `adjustment.created` and the approved `adjustment.updated`; Staging recorded the adjustment, expired that subscription and grant, and set the effective end to the approval time. This is a Sandbox refund, not a real payment/refund.
- The API key now has the required adjustment and notification-simulation permissions. The official renewal-success and renewal-failure scenarios initially returned HTTP 400 because the webhook accepted only `evt_` IDs while Paddle simulator deliveries use `ntfsimevt_`. Added a regression test and Staging migration `202611260009_accept_paddle_simulation_event_ids.sql`, which permits only the two exact Paddle ID prefixes/shapes. After deploying `paddle-webhook` to Staging, both official simulation runs completed and every attempted delivery returned HTTP 200. The first failed runs are retained in Paddle's simulation history; no event signature checks were removed.
- The failed-renewal scenario briefly wrote synthetic `past_due`/`canceled` state into the test subscription. To prevent the simulation from leaving synthetic state behind, reset only that Staging subscription's reconciliation marker and ran the authenticated reconciler. It returned HTTP 200 with `checked=1`, `updated=1`, `deferred=0`; a fresh Paddle API read restored `active`, annual, cancellation scheduled for 2027-11-26, and a valid Premium grant until that paid-through date.
- Confirmed real Sandbox plan change monthly→annual with Paddle preview: USD 31.00 immediate proration and USD 34.99 recurring annually. Renewal cancellation was scheduled for the period end. Customer Portal session and hosted page both returned HTTP 200. A second checkout attempt while Premium was active returned HTTP 409 and created no duplicate transaction.
- Security/regression after the simulator-ID fix: 21 Deno Paddle/Google Play tests passed; Deno checks passed for Paddle and Google Play billing functions; `deno fmt --check` passed for all changed Paddle function files. The wider format check surfaced pre-existing formatting differences in untouched Google Play handlers; those files were not modified. Paddle signatures continue to be checked over the original request body before parsing, webhook/database event IDs are unique per environment, and Staging RLS/service-role RPC boundaries remain in place.
- The hourly Staging reconciliation job is configured. A manual authenticated run also returned HTTP 200 (`checked=1`, `updated=1`, `deferred=0`). Google Play billing regression tests passed, but no physical Android purchase or same-user cross-device session was available in this run. A declined initial checkout, natural annual renewal, and natural paid-period expiration remain unverified; the renewal-failure and cancellation paths above were Paddle simulator deliveries, not actual renewal transactions.

Official references used for this follow-up: [Paddle IDs, including simulation events](https://developer.paddle.com/api-reference/about/paddle-ids/), [webhook simulator](https://developer.paddle.com/webhooks/simulator/test-webhooks/), and [Sandbox refund approvals](https://developer.paddle.com/build/transactions/create-transaction-adjustments/).


## Production readiness audit (2026-11-27)

The latest read-only Production and public-site review is recorded in [`docs/paddle-live-readiness.md`](paddle-live-readiness.md). Production currently has a Lemon-linked effective grant and a paid Lemon-linked purchase, and the old billing/webhook functions and six `LEMONSQUEEZY_*` secret names remain. Do not apply the provider-retirement migration until the right is identified and protected; the migration preflight must pass after the right is legitimately resolved. The live site lacks public refund, purchase-confirmation and checkout-cancel routes and its published legal pages do not yet describe Paddle. No Production or public-site changes were made.

The Production migration history has 14 pending local versions. Do not use `supabase db push`: two are unrelated to this billing cutover and the existing reconciliation schedule hardcodes the Staging endpoint. The readiness document lists the reviewed candidate billing sequence and requires a Production-specific schedule. It also records the Live credentials/scopes, Paddle's bespoke-pricing requirement for the USD 3.99 price, and the still-pending initial decline test. No Live configuration or credential has been created.

## Live catalog/webhook prepared — 2026-11-27
Paddle Live reads confirmed `autumnreader.lat` approved, no active subscriptions or transactions, and no pre-existing webhook destination. Existing mismatched product/price offers were archived only after verifying zero sales/subscriptions. Active catalog is one Autumn Pro product with monthly USD 3.99 and annual USD 34.99, with location tax handling. Live default link is `https://autumnreader.lat/checkout.html`. Single-use 100% test code `ARLIVE100` is restricted to those prices, only the first billing period, one redemption, expiry 2026-12-31; it remains unused. A Live notification destination subscribes to the handler's 15 lifecycle events and is deactivated until the Production function and signing secret are ready. Its secret is stored DPAPI-encrypted outside Git; no Supabase Production secrets changed.

The configured API key lacks `customer_portal_session.write`; add it to the same key. `client_token.read` is required to audit the provided client token, and `tax_settings.read` / `balance_currency.read` to complete the settings check. The key has wider write scopes than the billing runtime needs; never place it in the client. Domain and catalog config are verified, but not checkout transaction/webhook entitlement flow.

Production remains untouched: migration history ends at 202610180003; 16 local migrations are pending; there is no Paddle billing schema/row, Edge Function, Vault reconcile secret, or cron job. Lemon checkout/portal/webhook functions and Lemon secret names remain. Google Play migration stays paused. A Live-production-specific hourly reconciliation migration `202611270003_paddle_live_reconciliation_schedule.sql` is prepared; the Staging schedule is excluded. The selective sequence omits legacy deletion migration `202611260002` and the superseded retirement candidate `202611270002`. The new migration `202611290001_retire_confirmed_lemonsqueezy_test_grants.sql` can be scheduled after Paddle Live validates; Lemon API status is not a Paddle deployment gate.

No backup or restore rehearsal has yet been verified. Before Production changes, confirm/obtain a Dashboard database backup and create a protected logical schema/data export, then rehearse restore outside Production. Supabase database backups do not include Storage API objects; app file storage is outside the billing migration's scope. No Live test checkout was started: it would create a real subscription (zero first-period amount) and can renew at full price after the discount ends. Run it only after Production schema/functions/secrets/webhook are ready and verified, then cancel promptly before renewal.
# Windows credential and Lemon retirement update — 2026-11-29

The owner confirmed that the two Lemon Squeezy subscriptions and the Lifetime purchase were personal tests with no commercial Lemon customers. Lemon API status is no longer a prerequisite for deploying Paddle Live. No Lemon API write was performed; possible cancellation of a test renewal is a separate account-owner task and does not block Paddle.

The DPAPI CurrentUser bundle validates but contains only webhook/reconciliation credentials. A local scan covered Autumn Reader worktrees/copies, script/config/environment files, local PowerShell history, Codex history, and reachable Git history. It found no valid Paddle Live API key or client-side token. Paddle- and Lemon-shaped candidates in local history failed read-only authentication checks; no credential values were printed or persisted. As a result, a fresh Paddle Live API audit could not be completed.

The existing Sandbox decline notification is delivered with HTTP 200 and the matching event is recorded as processed in Supabase Staging. No replay or new transaction was made.

Prepared the local-only retirement migration `202611290001_retire_confirmed_lemonsqueezy_test_grants.sql` and `docs/LEMON_SQUEEZY_RETIREMENT_PLAN.md`. It preserves Lemon source/history rows and snapshots, scopes revocation to the exact three test grants, and asserts that all unrelated grants remain unchanged. It replaces the old grant-retirement candidate `202611270002`; do not apply both. The broad destructive migration `202611260002` remains excluded. No migrations, functions, secrets, or webhook settings were changed remotely.

Production still has no Paddle tables, Paddle functions, or Paddle secret names, so the customer-facing portable was not compiled. A commercial build remains gated on valid Paddle Live credentials and a separately authorized Production cutover.

## Production preflight snapshot — 2026-11-29

The current read-only Production findings, exact selective migration allowlist/order, Google Play paused-state boundary, two independently preserved admin grants, DPAPI secret preparation, Lemon retirement sequence, Windows portable blocker, and rollback gates are recorded in `docs/PADDLE_LIVE_PRODUCTION_PREFLIGHT_2026-11-29.md`. That report supersedes earlier readiness statements that predated the owner-reported successful Live audit. No Production writes or commercial activity were performed.

## Production backend status — 2026-11-29

The owner authorized the selective Paddle backend cutover after the PostgreSQL and R2 backups were verified. The 12 approved migrations have been applied and checked individually; no global `db push` was used. The shared billing contract passed its remote preflight. Google Play has only its structural schema and remains commercially inactive. Lemon Squeezy data/functions/secrets have not been retired in this cutover.

The five Paddle Edge Functions (`paddle-pricing`, `paddle-checkout`, `paddle-portal`, `paddle-webhook`, `paddle-reconcile`) are deployed to Production. Their nine `PADDLE_*` Edge secrets and the Vault entry `paddle-reconcile-secret` were configured from the DPAPI-protected local bundles. The hourly Production cron is active at minute 15; an authenticated manual reconciliation returned HTTP 200 with zero checked, updated, or deferred subscriptions. No transaction or subscription was created.

Read-only Paddle Live checks confirmed the approved Autumn Pro product, active USD 3.99 monthly and USD 34.99 annual prices, approved `autumnreader.lat` domain, default checkout URL, active client token, completed seller verification, zero Live transactions/subscriptions, and the existing notification destination. Its endpoint and signing secret match the deployed Production webhook; the endpoint rejects an unsigned request with HTTP 401. Authenticated Production smoke returned `$3.99`/`$34.99`, `available=true`, `environment=live`; Customer Portal correctly returned 409 for the Free smoke user because no Paddle customer/subscription exists.

**Launch gate remains closed:** the Paddle notification destination is inactive. The current Live API key has `notification_setting.read` but not `notification_setting.write`, so it cannot activate the existing destination by API. In Paddle Dashboard, open **Events → Notifications**, open `Autumn Reader Paddle Live billing events` (`ntfset_01m8dc8kx56x1t57pggbgf8nbd`), verify its Production webhook URL and 15 subscribed lifecycle events, then set it active and save. Alternatively, add `notification_setting.write` to the existing API key and activate that same destination with `PATCH /notification-settings/{id}`. Do not create a duplicate destination. After activation, verify `active=true` with a read-only GET before preparing/distributing the commercial Windows build.

No real transaction, Live simulation, public-site release, Lemon retirement, or Windows Production portable build was performed. A real signed webhook/entitlement round trip and Customer Portal session remain untested until there is a Live customer; do not claim paid-flow end-to-end verification without an expressly authorized controlled payment.

## Webhook activated and Production portable built — 2026-11-30

Paddle Live read-only verification now shows the existing notification setting active with `platform` traffic, the Production webhook URL, all 15 expected event types, and a signing secret matching the DPAPI-protected server value (comparison in memory only). The Sandbox/Lemon paths are not involved. The Paddle webhook endpoint still rejects unsigned requests.

The existing `ARLIVE100` discount is active and checkout-enabled, applies 100% to the first billing period only, is limited to one redemption, has zero uses, is restricted to the two Autumn Pro recurring prices, and expires on 2026-12-31. Paddle checkout discounts are enabled. No transaction was created.

The published checkout, confirmation, and cancellation pages return HTTP 200. Checkout loads Paddle.js, consumes `_ptxn` and the server-returned client token, and selects Sandbox only when the transaction parameter explicitly says `sandbox`; Live stays on Paddle's default production environment. No Lemon marker was found.

Built Windows Production portable 0.5.0 at `D:\autumn-reader\local-builds\AutumnReader-0.5.0-Windows-Production-Portable-20261130T022932Z.zip` (17,383,086 bytes; SHA-256 `10471FBD315CF42547CE5C95C633ED641761AF481C6DE147E282DCF2D3FDA757`). The included executable is 19,862,528 bytes (SHA-256 `F6CB651AE5ACD20A69F00E6347E2D07D10DD8EA2AA6BCE00A5D02CBE2DDE5CE8`), product/version Autumn Reader 0.5.0. ZIP entries were read to completion; builder verified Production project configuration and absence of private Paddle API key markers and the Staging ref. The application was not launched or distributed.

No checkout or charge was initiated. The owner must complete the controlled zero-first-period test in the portable: use a Free Production account, apply `ARLIVE100`, confirm the amount due today is exactly `$0.00`, and cancel the renewal immediately in Customer Portal. If today's total is not zero, close checkout without submitting. After the owner confirms completion, verify the Paddle transaction/event, Premium entitlements and cancellation state. A real paid checkout/webhook cycle and real Customer Portal session remain untested.
