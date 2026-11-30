import { createClient } from "npm:@supabase/supabase-js";

export type AdminKeySource = "secret-key";
export interface ResolvedAdminKey {
  apiKey: string;
  source: AdminKeySource;
}

const fail = (): never => { throw new Error("backend_not_configured"); };

/** Require the hosted Edge Runtime's new secret-key map; never fall back to legacy service_role. */
export function resolveAdminKey(
  secretKeysJson = Deno.env.get("SUPABASE_SECRET_KEYS"),
): ResolvedAdminKey {
  if (!secretKeysJson?.trim()) return fail();
  let parsed: unknown;
  try { parsed = JSON.parse(secretKeysJson); } catch { return fail(); }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return fail();
  const key = (parsed as Record<string, unknown>).default;
  if (typeof key !== "string" || !key.startsWith("sb_secret_")) return fail();
  return { apiKey: key, source: "secret-key" };
}

/**
 * Supabase secret API keys belong in the apikey header only. supabase-js adds
 * Authorization: Bearer <supabaseKey> by default; strip that exact synthetic
 * bearer while preserving a caller's actual user JWT for auth.getUser(jwt).
 */
export function adminFetch(
  apiKey: string,
  source: AdminKeySource,
  fetchImpl: typeof fetch = fetch,
): typeof fetch {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const headers = new Headers(init?.headers);
    headers.set("apikey", apiKey);
    if (source === "secret-key" && headers.get("Authorization") === `Bearer ${apiKey}`) {
      headers.delete("Authorization");
    }
    return await fetchImpl(input, { ...init, headers });
  };
}

export function createAdminClientWithKey<Database = any>(
  url: string,
  resolved: ResolvedAdminKey,
  fetchImpl: typeof fetch = fetch,
) {
  if (!url) return fail();
  return createClient<Database>(url, resolved.apiKey, {
    global: { fetch: adminFetch(resolved.apiKey, resolved.source, fetchImpl) },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function createSupabaseAdminClient<Database = any>(
  url = Deno.env.get("SUPABASE_URL") ?? "",
) {
  if (!url) return fail();
  return createAdminClientWithKey<Database>(url, resolveAdminKey());
}
