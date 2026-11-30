import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { t } from "../i18n";
import type { Database } from "./types";
import { CloudError } from "./errors";

export function authStorageKey(environment: string | undefined, projectRef: string | undefined): string {
  if (environment === "staging")
    return `autumn-auth-staging-${projectRef && /^[a-z0-9-]{6,40}$/i.test(projectRef) ? projectRef : "unconfigured"}`;
  // Keep the existing Production key stable so current signed-in users retain
  // their session. Staging builds always get their own key above.
  return "autumn-auth";
}

const url = import.meta.env.VITE_SUPABASE_URL?.trim();
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();
export const cloudConfigured = Boolean(url && key);
/** Public connection details used only by the lightweight reachability probe. */
export const cloudHealthUrl = url ? `${url.replace(/\/$/, "")}/auth/v1/health` : null;
export const cloudPublishableKey = key ?? null;
let client: SupabaseClient<Database> | undefined;
export function cloud(): SupabaseClient<Database> {
  if (!cloudConfigured) throw new CloudError("not_configured");
  return (client ??= createClient<Database>(url!, key!, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      flowType: "pkce",
      storageKey: authStorageKey(import.meta.env.VITE_APP_ENV, import.meta.env.VITE_SUPABASE_PROJECT_REF),
      experimental: { appendPkceFlowIdToRedirects: true },
    },
  }));
}
/** Recheck credentials without replacing or persisting the reader's active session. */
export function temporaryAuthClient(): SupabaseClient<Database> {
  if (!cloudConfigured) throw new CloudError("not_configured");
  return createClient<Database>(url!, key!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
export function checkError(
  error: { message: string; code?: string } | null,
): void {
  if (!error) return;
  if (error.code === "PGRST301" || error.code === "PGRST303")
    throw new CloudError("session_expired");
  if (error.message.includes("device_limit")) throw new CloudError("device_limit");
  if (error.message.includes("device_revoked")) throw new CloudError("device_revoked");
  if (error.code === "42501") throw new CloudError("forbidden");
  if (error.code === "23505")
    throw new Error(t("duplicateName"));
  throw new Error(error.message);
}
