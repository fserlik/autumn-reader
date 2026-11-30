import { assertEquals } from "jsr:@std/assert@1";

const userId = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
const productId = "pro_aaaaaaaaaaaaaaaaaaaaaaaaaa";
const monthlyId = "pri_bbbbbbbbbbbbbbbbbbbbbbbbbb";
const annualId = "pri_cccccccccccccccccccccccccc";
const transactionId = "txn_aaaaaaaaaaaaaaaaaaaaaaaaaa";
Deno.env.set("SUPABASE_URL", "https://example.supabase.co");
Deno.env.set("SUPABASE_SECRET_KEYS", '{"default":"sb_secret_synthetic"}');
Deno.env.set("PADDLE_ENVIRONMENT", "sandbox");
Deno.env.set("PADDLE_API_KEY", "sandbox-api-test");
Deno.env.set("PADDLE_CLIENT_TOKEN", "test_client_token");
Deno.env.set("PADDLE_PRODUCT_ID", productId);
Deno.env.set("PADDLE_MONTHLY_PRICE_ID", monthlyId);
Deno.env.set("PADDLE_ANNUAL_PRICE_ID", annualId);
Deno.env.set("PADDLE_CHECKOUT_URL", "https://autumnreader.lat/checkout.html");
Deno.env.set("ALLOWED_ORIGINS", "http://127.0.0.1:1420");
const { handleRequest } = await import("./handler.ts");

Deno.test("Paddle checkout uses server-owned catalog and binds its transaction to the signed-in account", async () => {
  const previous = globalThis.fetch;
  let transactionBody: Record<string, unknown> = {};
  const paths: string[] = [];
  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    paths.push(`${url.hostname}${url.pathname}`);
    if (url.pathname === "/auth/v1/user") {
      return Response.json({
        id: userId,
        aud: "authenticated",
        role: "authenticated",
      });
    }
    if (url.pathname === `/prices/${monthlyId}`) {
      return Response.json({
        data: {
          id: monthlyId,
          status: "active",
          product_id: productId,
          unit_price: { amount: "399", currency_code: "USD" },
          billing_cycle: { interval: "month", frequency: 1 },
        },
      });
    }
    if (url.pathname === "/rest/v1/rpc/reserve_paddle_checkout") {
      return Response.json({
        requestId: "11111111-1111-4111-8111-111111111111",
        status: "creating",
        transactionId: null,
      });
    }
    if (
      url.pathname === "/transactions" &&
      url.hostname === "sandbox-api.paddle.com"
    ) {
      transactionBody = await request.json();
      return Response.json({
        data: {
          id: transactionId,
          checkout: { url: "https://autumnreader.lat/checkout.html" },
        },
      });
    }
    if (url.pathname === "/rest/v1/rpc/attach_paddle_checkout_transaction") {
      return Response.json(true);
    }
    throw new Error(`unexpected request ${url.href}`);
  };
  try {
    const response = await handleRequest(
      new Request("https://example.test", {
        method: "POST",
        headers: {
          Authorization: "Bearer valid",
          Origin: "http://127.0.0.1:1420",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          plan: "premium",
          billingPeriod: "monthly",
          requestId: "11111111-1111-4111-8111-111111111111",
          userId: "forged-user",
        }),
      }),
    );
    assertEquals(response.status, 200, paths.join(" | "));
    const result = await response.json();
    assertEquals(
      result.checkoutUrl,
      `https://autumnreader.lat/checkout.html?_ptxn=${transactionId}&paddle_client_token=test_client_token&paddle_environment=sandbox`,
    );
    const custom = transactionBody.custom_data as Record<string, unknown>;
    assertEquals(custom.autumn_user_id, userId);
    assertEquals(custom.autumn_billing_period, "monthly");
    assertEquals(custom.autumn_environment, "sandbox");
    assertEquals(
      custom.autumn_checkout_request_id,
      "11111111-1111-4111-8111-111111111111",
    );
  } finally {
    globalThis.fetch = previous;
  }
});

Deno.test("Paddle checkout rejects missing Supabase authentication", async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = async () =>
    Response.json({ message: "invalid" }, { status: 401 });
  try {
    const response = await handleRequest(
      new Request("https://example.test", {
        method: "POST",
        headers: { Origin: "http://127.0.0.1:1420" },
        body: "{}",
      }),
    );
    assertEquals(response.status, 401);
  } finally {
    globalThis.fetch = previous;
  }
});
