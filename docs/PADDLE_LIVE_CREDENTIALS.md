# Paddle Live credentials: capture, recovery, and rotation

This procedure is local to the Windows account running Autumn Reader tooling. It does not set Supabase secrets or make any Production changes.

## Least-privilege API key scopes

Create one Paddle Live API key at **Paddle → My account → Settings → Authentication → API keys**. The Autumn Reader runtime needs:

- `price.read` — validate the server-configured price in `paddle-checkout`.
- `transaction.write` — create checkout transactions; Paddle documents that write includes read, so this also covers `paddle-pricing` transaction previews.
- `customer_portal_session.write` — create authenticated Customer Portal sessions.
- `notification.read` — read Paddle events for event-driven reconciliation. This permission exposes event payloads, so keep the key server-side.
- `subscription.read` — retrieve subscription state during reconciliation.

The key does not need `product.write`, `price.write`, `transaction.read` separately, `subscription.write`, `notification_setting.write`, or `api_key.read` for the running billing functions. Do not grant those for routine runtime use.

For the one-time read-only onboarding audit, also grant these scopes if you want every listed check to return data. They can be removed after the audit if the key will be used only by the billing runtime:

- `client_token.read` — verify the new client-side token is active and belongs to this Live account.
- `product.read` — inspect the product and nested prices.
- `checkout_settings.read` — inspect default payment link, payment methods and checkout features.
- `notification_setting.read` — inspect the webhook destination without changing it.
- `checkout_domain.read` — inspect approved checkout domains.
- `tax_settings.read`, `balance_currency.read`, `verification.read`, and `discount.read` — complete the account readiness audit.

`transaction.write` already includes transaction read. The auditor does not call the API-key listing endpoint, so `api_key.read` is not needed. Notification read grants broad access to event payloads; retain it only because the production reconciler uses it.

## Create the client-side token

In the **Live** Paddle workspace, open **My account → Settings → Authentication → Client-side tokens → New client-side token**. Name it `Autumn Reader Live checkout`; a short description can say it initializes Paddle.js on the Autumn Reader checkout page. Save and copy the token once shown. A Live token begins `live_`; do not use a Sandbox token beginning `test_`.

The client-side token is designed to be public and is limited to Paddle.js checkout/price-preview use. The API key is private and must never be placed in the checkout page, desktop executable, Git, or browser logs. Autumn Reader's backend currently passes the client-side token to the authorized checkout page as `paddle_client_token`; the checkout page initializes Paddle.js with it. The backend API key remains server-only.

Official Paddle steps and token behavior: [Manage client-side tokens](https://developer.paddle.com/paddle-js/about/client-side-tokens/) and [Paddle.js initialization](https://developer.paddle.com/paddle-js/methods/paddle-initialize/).

## Capture and validate without exposing values

Open a fresh PowerShell window in the repository and run:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\store-paddle-live-credentials.ps1
```

Enter the API key and client-side token at the hidden prompts. The script performs only `GET https://api.paddle.com/` and `GET /client-tokens` calls, confirms the API environment is Live, checks the required runtime scopes, and matches the submitted active token to the account. It never prints response payloads or credential values. It writes a new timestamped, CurrentUser-DPAPI-protected file under `%LOCALAPPDATA%\AutumnReaderSecrets`; it refuses to overwrite files. The existing webhook/reconciliation DPAPI bundle remains separate and unchanged.

After capture, run the read-only account audit:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\invoke-paddle-live-audit.ps1
```

It decrypts the newest credential file in memory, sets process-scoped environment variables for the Node auditor, performs GET requests only, prints a sanitized JSON summary, then clears the variables. To select an older encrypted file explicitly, pass `-CredentialFile 'full-path'`.

The audit requires the optional read scopes listed above. A 403 on a check means that check is not verified; it is not evidence that the Paddle resource is absent. The audit script does not list API keys or return credential/token values.

## Recovery in a later session

Run `invoke-paddle-live-audit.ps1` as the same Windows user on the same Windows installation. CurrentUser DPAPI cannot be decrypted by another Windows user or after moving the encrypted file to another machine. Keep the `.dpapi` files outside the repository and protect the Windows account. Do not decrypt or copy the API key into a transcript, `.env`, command-line argument, Git file, or chat.

The existing encrypted webhook/reconciliation bundle is a different file and format: `paddle-live-production-secrets.dpapi`. Do not replace it when rotating the API key or client-side token.

## Rotate without overwriting

1. Create a replacement Live API key in Paddle Authentication with the runtime scopes above (and temporary audit scopes if needed). Keep the old key active during verification.
2. Create or reuse an active Live client-side token in the same Live account.
3. Run `store-paddle-live-credentials.ps1`. It creates a new timestamped DPAPI file and never overwrites an existing file.
4. Run `invoke-paddle-live-audit.ps1 -CredentialFile '<new file>'` (or make the new file the newest) and confirm the sanitized audit.
5. Only during an separately authorized Production cutover, set the new API key and client-side token as server secrets, verify checkout/portal, and then revoke the old API key/token if no release still uses them.
6. Retain or securely remove old DPAPI files according to the owner's recovery policy; deleting an encrypted local file does not revoke the Paddle credential.

The current scripts only capture locally and make read-only Paddle API requests. They do not update Paddle settings, Supabase, the webhook destination, or Production.
