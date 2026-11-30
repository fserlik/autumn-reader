import { admin, required } from "../_shared/billing.ts";
import {
  normalizePaddleBillingPeriod,
  noStoreJson,
  paddleEnvironment,
  paddleRequest,
} from "../_shared/paddle.ts";

type PaddleEvent = {
  event_id?: string;
  event_type?: string;
  occurred_at?: string;
  data?: Record<string, unknown>;
};
type EventPage = {
  data?: PaddleEvent[];
  meta?: { pagination?: { has_more?: boolean } };
};
type SubscriptionCandidate = { subscription_id: string; environment: string };
type SubscriptionResponse = { data?: Record<string, unknown> };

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
const listedEvents = [...supportedEvents].join(",");

function constantTimeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index++) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

async function reconciliationEventId(
  subscriptionId: string,
  updatedAt: string,
): Promise<string> {
  // Version the synthetic identity so a previously reconciled object can be
  // safely re-applied after reconciliation semantics change.
  const input = new TextEncoder().encode(
    `${subscriptionId}:${updatedAt}:reconcile-v4`,
  );
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", input));
  const hex = [...hash].map((value) => value.toString(16).padStart(2, "0"))
    .join("");
  return `evt_${hex.slice(0, 26)}`;
}

async function reconcileEvents(
  environment: string,
): Promise<{ processed: number; hasMore: boolean }> {
  const { data: cursor, error: cursorError } = await admin().rpc(
    "paddle_reconciliation_cursor",
    {
      p_environment: environment,
    },
  );
  if (cursorError) throw new Error("reconciliation_cursor_unavailable");
  let path = `/events?event_type=${
    encodeURIComponent(listedEvents)
  }&order_by=id%5BASC%5D&per_page=50`;
  if (typeof cursor === "string" && /^evt_[a-z0-9]{26}$/.test(cursor)) {
    path += `&after=${cursor}`;
  }
  let processed = 0;
  let hasMore = false;

  // Bound work to two pages per invocation; persist each cursor only after its
  // event has been applied. A retry resumes safely, even if a webhook arrived
  // first, because process_paddle_webhook_event is idempotent by Paddle ID.
  for (let pageNumber = 0; pageNumber < 2; pageNumber++) {
    const page = await paddleRequest<EventPage>(path, {
      headers: { "Skip-Count": "true" },
    });
    const events = Array.isArray(page.data) ? page.data : [];
    for (const event of events) {
      if (
        !event.event_id || !/^evt_[a-z0-9]{26}$/.test(event.event_id) ||
        !event.event_type ||
        !event.occurred_at || !event.data ||
        !supportedEvents.has(event.event_type)
      ) {
        throw new Error("invalid_paddle_event_page");
      }
      const { error } = await admin().rpc("process_paddle_webhook_event", {
        p_event_id: event.event_id,
        p_event_type: event.event_type,
        p_occurred_at: event.occurred_at,
        p_environment: environment,
        p_payload: event.data,
      });
      if (error) throw new Error("paddle_event_replay_failed");
      const { error: advanceError } = await admin().rpc(
        "advance_paddle_reconciliation_cursor",
        {
          p_environment: environment,
          p_event_id: event.event_id,
        },
      );
      if (advanceError) throw new Error("reconciliation_cursor_advance_failed");
      processed++;
    }
    hasMore = page.meta?.pagination?.has_more === true;
    if (!hasMore || events.length === 0 || pageNumber === 1) break;
    const lastId = events.at(-1)?.event_id;
    if (!lastId) break;
    path = `/events?event_type=${
      encodeURIComponent(listedEvents)
    }&order_by=id%5BASC%5D&per_page=50&after=${lastId}`;
  }
  return { processed, hasMore };
}

Deno.serve(async (request) => {
  if (request.method !== "POST") {
    return noStoreJson({ code: "method_not_allowed" }, 405);
  }
  let expected: string;
  let environment: string;
  try {
    expected = required("PADDLE_RECONCILE_SECRET");
    environment = paddleEnvironment();
  } catch {
    return noStoreJson({ code: "backend_not_configured" }, 503);
  }
  const supplied =
    request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!supplied || !constantTimeEqual(supplied, expected)) {
    return noStoreJson({ code: "unauthorized" }, 401);
  }

  let checked = 0, updated = 0, deferred = 0;
  try {
    const replay = await reconcileEvents(environment);
    updated += replay.processed;

    // Event replay recovers missing transactions and lifecycle changes. This
    // bounded subscription pass repairs current period/status if an event was
    // pruned after Paddle's 90-day retention window.
    const { data, error } = await admin().rpc("paddle_reconciliation_batch", {
      p_limit: 50,
    });
    if (error || !Array.isArray(data)) {
      throw new Error("subscription_batch_unavailable");
    }
    const candidates = (data as SubscriptionCandidate[]).filter((candidate) =>
      candidate.environment === environment &&
      /^sub_[a-z0-9]{26}$/.test(candidate.subscription_id)
    );
    checked = candidates.length;
    let nextCandidate = 0;
    const reconcileWorker = async () => {
      while (nextCandidate < candidates.length) {
        const candidate = candidates[nextCandidate++];
        try {
          const response = await paddleRequest<SubscriptionResponse>(
            `/subscriptions/${candidate.subscription_id}`,
          );
          const subscription = response.data;
          if (!subscription || subscription.id !== candidate.subscription_id) {
            throw new Error("paddle_subscription_missing");
          }
          const paddleUpdatedAt = typeof subscription.updated_at === "string"
            ? subscription.updated_at
            : new Date().toISOString();
          // The subscription event's occurred_at can be a few seconds newer
          // than the resource updated_at. Since this is a fresh authoritative
          // Paddle read, use observation time so SQL's out-of-order guard does
          // not reject the correction as stale.
          const occurredAt = new Date().toISOString();
          const eventId = await reconciliationEventId(
            candidate.subscription_id,
            paddleUpdatedAt,
          );
          const result = await admin().rpc("process_paddle_webhook_event", {
            p_event_id: eventId,
            p_event_type: "subscription.updated",
            p_occurred_at: occurredAt,
            p_environment: environment,
            p_payload: normalizePaddleBillingPeriod(subscription),
          });
          if (result.error) throw new Error("paddle_subscription_sync_failed");
          const { error: markerError } = await admin().rpc(
            "mark_paddle_subscription_reconciled",
            {
              p_environment: environment,
              p_subscription_id: candidate.subscription_id,
            },
          );
          if (markerError) throw new Error("paddle_subscription_marker_failed");
          updated++;
        } catch (error) {
          deferred++;
          console.error("Paddle subscription reconciliation deferred", {
            errorType: error instanceof Error ? error.message : "unknown",
          });
        }
      }
    };
    await Promise.all(
      Array.from(
        { length: Math.min(5, candidates.length) },
        () => reconcileWorker(),
      ),
    );
    return noStoreJson({
      checked,
      updated,
      deferred,
      eventBacklog: replay.hasMore,
    });
  } catch (error) {
    console.error("Paddle event reconciliation failed", {
      errorType: error instanceof Error ? error.message : "unknown",
    });
    return noStoreJson({ code: "reconciliation_temporarily_unavailable" }, 503);
  }
});
