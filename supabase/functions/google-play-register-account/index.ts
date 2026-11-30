import { authenticatedUser, cors, json, originAllowed } from "../_shared/billing.ts";
import { registerAccountLink } from "../_shared/google-play.ts";
Deno.serve(async request => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors(request) });
  if (request.method !== "POST" || !originAllowed(request)) return json(request, { code: "method_not_allowed" }, 405);
  const userId = await authenticatedUser(request);
  if (!userId) return json(request, { code: "session_expired" }, 401);
  try { return json(request, { obfuscatedAccountId: await registerAccountLink(userId) }); }
  catch { return json(request, { code: "play_registration_unavailable" }, 503); }
});
