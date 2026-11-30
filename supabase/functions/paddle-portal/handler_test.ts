import { assertEquals } from "jsr:@std/assert@1";

Deno.env.set("SUPABASE_URL", "https://example.supabase.co");
Deno.env.set("SUPABASE_SECRET_KEYS", '{"default":"sb_secret_synthetic"}');
Deno.env.set("PADDLE_ENVIRONMENT", "sandbox");
Deno.env.set("PADDLE_API_KEY", "sandbox-api-test");
Deno.env.set("ALLOWED_ORIGINS", "http://127.0.0.1:1420");
const { handleRequest } = await import("./handler.ts");

Deno.test("Paddle portal uses only the authenticated account's Sandbox customer", async () => {
  const previous = globalThis.fetch;
  let portalPath = "";
  let portalBody: Record<string, unknown> = {};
  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    if (url.pathname === "/auth/v1/user") {
      return Response.json({
        id: "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa",
        aud: "authenticated",
        role: "authenticated",
      });
    }
    if (url.pathname === "/rest/v1/rpc/billing_customer") {
      return Response.json({
        provider: "paddle",
        customerId: "ctm_bbbbbbbbbbbbbbbbbbbbbbbbbb",
        subscriptionId: "sub_cccccccccccccccccccccccccc",
        environment: "sandbox",
      });
    }
    portalPath = url.pathname;
    portalBody = await request.json();
    return Response.json({
      data: {
        urls: {
          general: {
            overview: "https://sandbox-customer-portal.paddle.com/session/test",
          },
        },
      },
    });
  };
  try {
    const response = await handleRequest(
      new Request("https://example.test", {
        method: "POST",
        headers: {
          Authorization: "Bearer valid",
          Origin: "http://127.0.0.1:1420",
        },
      }),
    );
    assertEquals(response.status, 200);
    assertEquals(
      (await response.json()).portalUrl,
      "https://sandbox-customer-portal.paddle.com/session/test",
    );
    assertEquals(
      portalPath,
      "/customers/ctm_bbbbbbbbbbbbbbbbbbbbbbbbbb/portal-sessions",
    );
    assertEquals(
      (portalBody.subscription_ids as string[])[0],
      "sub_cccccccccccccccccccccccccc",
    );
  } finally {
    globalThis.fetch = previous;
  }
});

Deno.test("Paddle portal rejects URLs outside the environment-specific Paddle hosts", async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    if (url.pathname === "/auth/v1/user") {
      return Response.json({
        id: "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa",
        aud: "authenticated",
        role: "authenticated",
      });
    }
    if (url.pathname === "/rest/v1/rpc/billing_customer") {
      return Response.json({
        provider: "paddle",
        customerId: "ctm_bbbbbbbbbbbbbbbbbbbbbbbbbb",
        subscriptionId: "sub_cccccccccccccccccccccccccc",
        environment: "sandbox",
      });
    }
    return Response.json({
      data: {
        urls: { general: { overview: "https://evil.example/session/test" } },
      },
    });
  };
  try {
    const response = await handleRequest(
      new Request("https://example.test", {
        method: "POST",
        headers: {
          Authorization: "Bearer valid",
          Origin: "http://127.0.0.1:1420",
        },
      }),
    );
    assertEquals(response.status, 503);
    assertEquals((await response.json()).code, "billing_provider_unavailable");
  } finally {
    globalThis.fetch = previous;
  }
});
