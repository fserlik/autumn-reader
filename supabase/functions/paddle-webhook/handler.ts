import { admin } from "../_shared/billing.ts";
import {
  configuredPrice,
  normalizePaddleBillingPeriod,
  noStoreJson,
  paddleEnvironment,
  verifyPaddleSignature,
} from "../_shared/paddle.ts";

type PaddleEvent = {
  event_id?: unknown;
  event_type?: unknown;
  occurred_at?: unknown;
  data?: unknown;
};

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const supportedEvents = new Set([
  "transaction.completed",
  "transaction.paid",
  "transaction.payment_failed",
  "transaction.past_due",
  "subscription.created",
  "subscription.activated",
  "subscription.updated",
  "subscription.canceled",
  "subscription.paused",
  "subscription.resumed",
  "subscription.past_due",
  "subscription.trialing",
  "subscription.imported",
  "adjustment.created",
  "adjustment.updated",
]);

function catalogMatches(
  eventType: string,
  value: Record<string, unknown>,
): boolean {
  if (
    !eventType.startsWith("subscription.") &&
    !eventType.startsWith("transaction.")
  ) return true;
  const items = value.items;
  if (!Array.isArray(items) || items.length === 0) {
    return !eventType.startsWith("subscription.");
  }
  const productId = Deno.env.get("PADDLE_PRODUCT_ID");
  const allowedPrices = new Map([
    [configuredPrice("monthly"), "monthly"],
    [configuredPrice("annual"), "annual"],
  ]);
  if (!productId) return false;
  return items.every((item) => {
    if (!item || typeof item !== "object") return false;
    const line = item as Record<string, unknown>;
    const price = line.price && typeof line.price === "object"
      ? line.price as Record<string, unknown>
      : {};
    const priceId = price.id;
    const actualProductId = price.product_id ?? line.product_id;
    return typeof priceId === "string" && allowedPrices.has(priceId) &&
      actualProductId === productId;
  });
}

export async function handleRequest(request: Request): Promise<Response> {
  if (request.method !== "POST") {
    return noStoreJson({ code: "method_not_allowed" }, 405);
  }
  const rawBody = await request.text();
  const valid = await verifyPaddleSignature(
    rawBody,
    request.headers.get("Paddle-Signature"),
  )
    .catch(() => false);
  if (!valid) return noStoreJson({ code: "invalid_signature" }, 401);

  let event: PaddleEvent;
  try {
    const parsed: unknown = JSON.parse(rawBody);
    if (!isJsonObject(parsed)) {
      return noStoreJson({ code: "invalid_payload" }, 400);
    }
    event = parsed as PaddleEvent;
  } catch {
    return noStoreJson({ code: "invalid_payload" }, 400);
  }
  if (
    typeof event.event_type !== "string" ||
    !/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/.test(event.event_type)
  ) return noStoreJson({ code: "invalid_payload" }, 400);

  // Paddle sends events for many resources beyond subscriptions and
  // transactions. Once the signed JSON envelope identifies a syntactically
  // valid event type, safely acknowledge events this integration does not
  // consume. This prevents retries for unrelated events and never writes an
  // entitlement or event ledger row.
  if (!supportedEvents.has(event.event_type)) {
    return noStoreJson({ received: true, ignored: true });
  }

  if (
    typeof event.event_id !== "string" ||
    !/^(?:evt|ntfsimevt)_[a-z0-9]{26}$/.test(event.event_id) ||
    typeof event.occurred_at !== "string" ||
    !Number.isFinite(Date.parse(event.occurred_at)) ||
    !isJsonObject(event.data)
  ) return noStoreJson({ code: "invalid_payload" }, 400);
  let environment: string;
  try {
    environment = paddleEnvironment();
  } catch {
    console.error("Paddle webhook rejected", {
      eventType: event.event_type,
      reason: "environment_unconfigured",
    });
    return noStoreJson({ code: "backend_not_configured" }, 503);
  }

  // Paddle's simulator uses a distinct event ID namespace. Accept signed
  // simulations in Sandbox for verification, but never pass them to the Live
  // entitlement RPC. PostgreSQL enforces the same rule as defense in depth.
  if (
    environment === "live" && event.event_id.startsWith("ntfsimevt_")
  ) {
    return noStoreJson({ received: true, ignored: true });
  }

  let catalogValid = false;
  try {
    catalogValid = catalogMatches(
      event.event_type,
      event.data as Record<string, unknown>,
    );
  } catch {
    return noStoreJson({ code: "backend_not_configured" }, 503);
  }
  if (!catalogValid) {
    console.error("Paddle webhook rejected", {
      eventId: event.event_id,
      eventType: event.event_type,
      reason: "catalog_mismatch",
    });
    return noStoreJson({ code: "catalog_mismatch" }, 400);
  }

  const normalizedPayload = normalizePaddleBillingPeriod(
    event.data as Record<string, unknown>,
  );
  const { error } = await admin().rpc("process_paddle_webhook_event", {
    p_event_id: event.event_id,
    p_event_type: event.event_type,
    p_occurred_at: event.occurred_at,
    p_environment: environment,
    p_payload: normalizedPayload,
  });
  if (error) {
    console.error("Paddle webhook processing failed", {
      eventId: event.event_id,
      eventType: event.event_type,
      errorType: error.code ?? "database_error",
    });
    // Paddle retries non-2xx responses. Do not mark the event as processed on
    // a transient SQL/API failure.
    return noStoreJson({ code: "webhook_processing_failed" }, 500);
  }
  return noStoreJson({ received: true });
}
