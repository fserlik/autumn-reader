import { adminFetch, createAdminClientWithKey, resolveAdminKey } from "./supabase-admin.ts";

Deno.test("resolveAdminKey prefers the named default Supabase secret key", () => {
  const resolved = resolveAdminKey('{"default":"sb_secret_synthetic"}');
  if (resolved.apiKey !== "sb_secret_synthetic" || resolved.source !== "secret-key") {
    throw new Error("new secret key was not preferred");
  }
});

Deno.test("resolveAdminKey fails closed when the new key is absent even if legacy service_role exists", () => {
  const previous = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const previousSecretKeys = Deno.env.get("SUPABASE_SECRET_KEYS");
  Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "legacy-compromised-synthetic");
  Deno.env.delete("SUPABASE_SECRET_KEYS");
  try {
    let rejected = false;
    try { resolveAdminKey(); } catch { rejected = true; }
    if (!rejected) throw new Error("legacy service_role fallback unexpectedly remained active");
  } finally {
    if (previous === undefined) Deno.env.delete("SUPABASE_SERVICE_ROLE_KEY");
    else Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", previous);
    if (previousSecretKeys !== undefined) Deno.env.set("SUPABASE_SECRET_KEYS", previousSecretKeys);
  }
});

Deno.test("resolveAdminKey fails closed on malformed or invalid configured key maps", () => {
  for (const raw of ["not-json", "[]", '{"default":"not-a-secret"}']) {
    let rejected = false;
    try { resolveAdminKey(raw); } catch { rejected = true; }
    if (!rejected) throw new Error("invalid configured key map unexpectedly fell back");
  }
});

Deno.test("adminFetch sends sb_secret only as apikey and preserves user JWT authorization", async () => {
  const secret = "sb_secret_synthetic";
  const seen: Array<{ apiKey: string | null; authorization: string | null }> = [];
  const fakeFetch: typeof fetch = async (_input, init) => {
    const headers = new Headers(init?.headers);
    seen.push({ apiKey: headers.get("apikey"), authorization: headers.get("Authorization") });
    return new Response("{}", { status: 200 });
  };
  const send = adminFetch(secret, "secret-key", fakeFetch);
  await send("https://example.invalid/rest/v1/test", { headers: { Authorization: `Bearer ${secret}` } });
  await send("https://example.invalid/auth/v1/user", { headers: { Authorization: "Bearer user-jwt" } });
  if (seen[0]?.apiKey !== secret || seen[0]?.authorization !== null) {
    throw new Error("secret key was sent in an Authorization bearer");
  }
  if (seen[1]?.apiKey !== secret || seen[1]?.authorization !== "Bearer user-jwt") {
    throw new Error("user JWT authorization was not preserved");
  }
});

Deno.test("supabase-js admin client strips its default secret bearer but preserves auth.getUser JWT", async () => {
  const secret = "sb_secret_synthetic";
  const seen: Array<{ path: string; apiKey: string | null; authorization: string | null }> = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    const path = new URL(input instanceof Request ? input.url : input.toString()).pathname;
    seen.push({ path, apiKey: headers.get("apikey"), authorization: headers.get("Authorization") });
    if (path.endsWith("/auth/v1/user")) {
      return Response.json({ id: "00000000-0000-4000-8000-000000000001", aud: "authenticated", role: "authenticated" });
    }
    return Response.json([]);
  };
  const client = createAdminClientWithKey("https://example.supabase.co", {
    apiKey: secret,
    source: "secret-key",
  }, fakeFetch);
  await client.from("profiles").select("id");
  await client.auth.getUser("synthetic-user-jwt");
  const rest = seen.find((request) => request.path.endsWith("/rest/v1/profiles"));
  const auth = seen.find((request) => request.path.endsWith("/auth/v1/user"));
  if (!rest || rest.apiKey !== secret || rest.authorization === `Bearer ${secret}`) {
    throw new Error("supabase-js sent sb_secret in the database Authorization header");
  }
  if (!auth || auth.apiKey !== secret || auth.authorization !== "Bearer synthetic-user-jwt") {
    throw new Error("supabase-js did not preserve the user JWT passed to auth.getUser");
  }
});
