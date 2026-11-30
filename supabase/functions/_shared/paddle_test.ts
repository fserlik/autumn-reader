import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  normalizePaddleBillingPeriod,
  verifyPaddleSignature,
} from "./paddle.ts";

Deno.env.set("PADDLE_MONTHLY_PRICE_ID", "pri_bbbbbbbbbbbbbbbbbbbbbbbbbb");
Deno.env.set("PADDLE_ANNUAL_PRICE_ID", "pri_cccccccccccccccccccccccccc");

Deno.test("normalizes a plan-change item over the original checkout custom data", () => {
  const payload = normalizePaddleBillingPeriod({
    custom_data: { autumn_billing_period: "monthly" },
    items: [
      { quantity: 1, price: { id: "pri_cccccccccccccccccccccccccc" } },
      { quantity: -1, price: { id: "pri_bbbbbbbbbbbbbbbbbbbbbbbbbb" } },
    ],
  });
  assertEquals(
    (payload.custom_data as Record<string, unknown>)
      .autumn_effective_billing_period,
    "annual",
  );
});

Deno.test("Paddle webhook signature authenticates the exact raw body and timestamp", async () => {
  const body = '{"event_id":"evt_test"}';
  const secret = "sandbox-signing-secret";
  const timestamp = String(Math.floor(Date.now() / 1000));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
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
  const header = `ts=${timestamp};h1=${signature}`;
  assert(await verifyPaddleSignature(body, header, secret));
  assertEquals(await verifyPaddleSignature(`${body} `, header, secret), false);
  assertEquals(
    await verifyPaddleSignature(body, `ts=1;h1=${signature}`, secret),
    false,
  );
  assertEquals(await verifyPaddleSignature(body, null, secret), false);
});
