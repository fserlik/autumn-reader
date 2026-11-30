import { assertEquals } from "jsr:@std/assert@1";

const productId = "pro_aaaaaaaaaaaaaaaaaaaaaaaaaa";
const monthlyId = "pri_bbbbbbbbbbbbbbbbbbbbbbbbbb";
Deno.env.set("SUPABASE_URL", "https://example.supabase.co");
Deno.env.set("SUPABASE_SECRET_KEYS", '{"default":"sb_secret_synthetic"}');
Deno.env.set("PADDLE_ENVIRONMENT", "sandbox");
Deno.env.set("PADDLE_WEBHOOK_SECRET", "sandbox-signing-secret");
Deno.env.set("PADDLE_PRODUCT_ID", productId);
Deno.env.set("PADDLE_MONTHLY_PRICE_ID", monthlyId);
Deno.env.set("PADDLE_ANNUAL_PRICE_ID", "pri_cccccccccccccccccccccccccc");
const { handleRequest } = await import("./handler.ts");

async function signedHeader(body: string): Promise<string> {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode("sandbox-signing-secret"),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = new Uint8Array(
    await crypto.subtle.sign(
      "HMAC",
      key,
      new TextEncoder().encode(`${timestamp}:${body}`),
    ),
  );
  const signature = [...digest].map((value) =>
    value.toString(16).padStart(2, "0")
  ).join("");
  return `ts=${timestamp};h1=${signature}`;
}

Deno.test("Paddle webhook rejects invalid signatures before calling Supabase", async () => {
  const previous = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    return Response.json(true);
  };
  try {
    const response = await handleRequest(
      new Request("https://example.test", {
        method: "POST",
        headers: { "Paddle-Signature": "ts=1;h1=bad" },
        body: "{}",
      }),
    );
    assertEquals(response.status, 401);
    assertEquals(called, false);
  } finally {
    globalThis.fetch = previous;
  }
});

Deno.test("Paddle webhook acknowledges authenticated unrelated event types without touching Supabase", async () => {
  const previous = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    return Response.json(true);
  };
  // Unhandled event payloads do not participate in entitlement processing,
  // so only the signed JSON envelope and event type need to be routable.
  const body = JSON.stringify({
    event_id: "simulation-event-id",
    event_type: "payout.created",
    occurred_at: "not-required-for-an-ignored-event",
    data: { id: "poy_test" },
  });
  try {
    const response = await handleRequest(
      new Request("https://example.test", {
        method: "POST",
        headers: {
          "Paddle-Signature": await signedHeader(body),
          "Content-Type": "application/json",
        },
        body,
      }),
    );
    assertEquals(response.status, 200);
    assertEquals(await response.json(), { received: true, ignored: true });
    assertEquals(called, false);
  } finally {
    globalThis.fetch = previous;
  }
});

Deno.test("Paddle webhook still rejects malformed JSON and invalid routing envelopes after signature verification", async () => {
  const malformedBodies = [
    "{",
    JSON.stringify({ event_type: "payoutcreated" }),
    JSON.stringify({ event_type: 42 }),
  ];
  for (const body of malformedBodies) {
    const response = await handleRequest(
      new Request("https://example.test", {
        method: "POST",
        headers: {
          "Paddle-Signature": await signedHeader(body),
          "Content-Type": "application/json",
        },
        body,
      }),
    );
    assertEquals(response.status, 400);
    assertEquals(await response.json(), { code: "invalid_payload" });
  }
});

Deno.test("Paddle webhook still rejects malformed payloads for entitlement-bearing event types", async () => {
  const body = JSON.stringify({
    event_id: "evt_aaaaaaaaaaaaaaaaaaaaaaaaaa",
    event_type: "transaction.completed",
    occurred_at: "not-a-timestamp",
    data: [],
  });
  const response = await handleRequest(
    new Request("https://example.test", {
      method: "POST",
      headers: {
        "Paddle-Signature": await signedHeader(body),
        "Content-Type": "application/json",
      },
      body,
    }),
  );
  assertEquals(response.status, 400);
  assertEquals(await response.json(), { code: "invalid_payload" });
});

Deno.test("Paddle webhook sends a signature-verified event to the normalized entitlement RPC", async () => {
  const previous = globalThis.fetch;
  let rpcPayload: Record<string, unknown> | undefined;
  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    if (
      new URL(request.url).pathname ===
        "/rest/v1/rpc/process_paddle_webhook_event"
    ) {
      rpcPayload = await request.json();
    }
    return Response.json(true);
  };
  const body = JSON.stringify({
    event_id: "evt_aaaaaaaaaaaaaaaaaaaaaaaaaa",
    event_type: "transaction.completed",
    occurred_at: new Date().toISOString(),
    data: {
      id: "txn_aaaaaaaaaaaaaaaaaaaaaaaaaa",
      custom_data: {
        autumn_user_id: "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa",
        autumn_billing_period: "monthly",
        autumn_environment: "sandbox",
      },
      items: [
        {
          quantity: 1,
          price: {
            id: "pri_cccccccccccccccccccccccccc",
            product_id: productId,
            billing_cycle: { interval: "year" },
          },
        },
        {
          quantity: -1,
          price: {
            id: monthlyId,
            product_id: productId,
            billing_cycle: { interval: "month" },
          },
        },
      ],
    },
  });
  try {
    const signature = await signedHeader(body);
    const response = await handleRequest(
      new Request("https://example.test", {
        method: "POST",
        headers: {
          "Paddle-Signature": signature,
          "Content-Type": "application/json",
        },
        body,
      }),
    );
    assertEquals(response.status, 200);
    assertEquals(rpcPayload?.p_environment, "sandbox");
    assertEquals(rpcPayload?.p_event_id, "evt_aaaaaaaaaaaaaaaaaaaaaaaaaa");
    assertEquals(
      (rpcPayload?.p_payload as Record<string, unknown>)?.id,
      "txn_aaaaaaaaaaaaaaaaaaaaaaaaaa",
    );
    const customData = (rpcPayload?.p_payload as Record<string, unknown>)
      ?.custom_data as Record<string, unknown>;
    assertEquals(customData.autumn_billing_period, "monthly");
    assertEquals(customData.autumn_effective_billing_period, "annual");

    const simulationBody = body.replace(
      "evt_aaaaaaaaaaaaaaaaaaaaaaaaaa",
      "ntfsimevt_aaaaaaaaaaaaaaaaaaaaaaaaaa",
    );
    const simulationResponse = await handleRequest(
      new Request("https://example.test", {
        method: "POST",
        headers: {
          "Paddle-Signature": await signedHeader(simulationBody),
          "Content-Type": "application/json",
        },
        body: simulationBody,
      }),
    );
    assertEquals(simulationResponse.status, 200);
    assertEquals(
      rpcPayload?.p_event_id,
      "ntfsimevt_aaaaaaaaaaaaaaaaaaaaaaaaaa",
    );
  } finally {
    globalThis.fetch = previous;
  }
});

Deno.test("Paddle webhook ignores signed simulation events in Live before Supabase", async () => {
  const previousFetch = globalThis.fetch;
  const previousEnvironment = Deno.env.get("PADDLE_ENVIRONMENT");
  let called = false;
  Deno.env.set("PADDLE_ENVIRONMENT", "live");
  globalThis.fetch = async () => {
    called = true;
    return Response.json(true);
  };
  const body = JSON.stringify({
    event_id: "ntfsimevt_aaaaaaaaaaaaaaaaaaaaaaaaaa",
    event_type: "transaction.completed",
    occurred_at: new Date().toISOString(),
    data: {
      id: "txn_aaaaaaaaaaaaaaaaaaaaaaaaaa",
      items: [{
        quantity: 1,
        price: {
          id: "pri_cccccccccccccccccccccccccc",
          product_id: productId,
          billing_cycle: { interval: "year" },
        },
      }],
    },
  });
  try {
    const response = await handleRequest(
      new Request("https://example.test", {
        method: "POST",
        headers: {
          "Paddle-Signature": await signedHeader(body),
          "Content-Type": "application/json",
        },
        body,
      }),
    );
    assertEquals(response.status, 200);
    assertEquals(await response.json(), { received: true, ignored: true });
    assertEquals(called, false);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousEnvironment) {
      Deno.env.set("PADDLE_ENVIRONMENT", previousEnvironment);
    } else {
      Deno.env.delete("PADDLE_ENVIRONMENT");
    }
  }
});
