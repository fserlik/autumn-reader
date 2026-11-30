# Windows Production portable builder

The Staging builder is intentionally pinned to Staging and must not be used for Production. The separate `scripts/build-windows-production-portable.ps1` defaults to a no-build preflight. It requires an explicit `-Build` flag and a local `.env.production.local` file.

Create `.env.production.local` (Git-ignored) with exactly these public frontend settings:

```text
Supabase Project Ref: xzgyvydmoejtshfxjybi
publishable key: YOUR_PUBLIC_SUPABASE_PUBLISHABLE_KEY
```

The file must contain no Paddle API key, webhook secret, Supabase service-role key, or other private credential. Paddle's API Key remains in Supabase Edge secrets. The Paddle client-side token is returned to the authorized checkout flow from the backend.

Preflight without compiling:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File D:\autumn-reader\scripts\build-windows-production-portable.ps1
```

Build only after the Production backend/release checks are complete:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File D:\autumn-reader\scripts\build-windows-production-portable.ps1 -Build
```

The builder locates Visual Studio through the absolute `vswhere.exe` path, loads the x64 `VsDevCmd.bat` environment, verifies the Production Tauri identifier and native Sherpa/ONNX assets, and builds with the Production Supabase ref. It rejects a Staging ref or private Paddle API-key marker in frontend assets/executable. Each output goes into a timestamped folder under `local-builds`; existing outputs are never overwritten. The archive receives a SHA-256 and build provenance manifest.

This builder is not an authorization to distribute the portable. Validate its embedded endpoint and backend readiness before releasing it.
