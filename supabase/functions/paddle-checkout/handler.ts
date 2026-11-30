import {
  admin,
  authenticatedUser,
  cors,
  json,
  originAllowed,
} from "../_shared/billing.ts";
import {
  checkoutBaseUrl,
  configuredPrice,
  paddleEnvironment,
  paddleRequest,
  transactionCheckoutUrl,
} from "../_shared/paddle.ts";

type PaddlePrice = {
  data?: {
    id?: string;
    status?: string;
    product_id?: string;
    unit_price?: { amount?: string; currency_code?: string };
    billing_cycle?: { interval?: string; frequency?: number } | null;
  };
};
type PaddleTransaction = {
  data?: { id?: string; checkout?: { url?: string } | null };
};
type CheckoutReservation = {
  requestId?: string;
  status?: "creating" | "ready" | "completed";
  transactionId?: string | null;
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === "object" && !Array.isArray(value));

async function verifyOffer(period: "monthly" | "annual"): Promise<string> {
  const environment = paddleEnvironment();
  const expectedProduct = Deno.env.get("PADDLE_PRODUCT_ID") ?? "";
  if (!/^pro_[a-z0-9]{26}$/.test(expectedProduct)) {
    throw new Error("backend_not_configured");
  }
  const priceId = configuredPrice(period);
  const { data } = await paddleRequest<PaddlePrice>(`/prices/${priceId}`);
  const cycleInterval = period === "monthly" ? "month" : "year";
  const amount = period === "monthly" ? "399" : "3499";
  if (
    data?.id !== priceId || data.status !== "active" ||
    data.product_id !== expectedProduct ||
    data.unit_price?.amount !== amount ||
    data.unit_price.currency_code !== "USD" ||
    data.billing_cycle?.interval !== cycleInterval ||
    data.billing_cycle.frequency !== 1
  ) throw new Error("paddle_offer_mismatch");
  // Sandbox and live catalogs are distinct. The endpoint and key are selected
  // only from the deployment's server-side environment setting.
  void environment;
  return priceId;
}

export async function handleRequest(request: Request): Promise<Response> {
  if (!originAllowed(request)) return json(request, { code: "forbidden" }, 403);
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors(request) });
  }
  if (request.method !== "POST") {
    return json(request, { code: "method_not_allowed" }, 405);
  }

  try {
    const userId = await authenticatedUser(request);
    if (!userId) return json(request, { code: "session_expired" }, 401);
    const body = await request.json().catch(() => null);
    if (!isObject(body)) return json(request, { code: "invalid_plan" }, 400);

    const environment = paddleEnvironment();
    const checkAvailability = body.checkAvailability === true;
    const period = body.billingPeriod;
    if (
      !checkAvailability &&
      (body.plan !== "premium" || (period !== "monthly" && period !== "annual"))
    ) {
      return json(request, { code: "invalid_plan" }, 400);
    }

    if (checkAvailability) {
      try {
        checkoutBaseUrl();
        const monthly = await verifyOffer("monthly");
        const annual = await verifyOffer("annual");
        return json(request, {
          available: true,
          environment,
          monthlyPriceId: monthly,
          annualPriceId: annual,
        });
      } catch {
        return json(request, { available: false, environment });
      }
    }

    const requestKey = body.requestId;
    if (
      typeof requestKey !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
        .test(requestKey)
    ) {
      return json(request, { code: "invalid_checkout_request" }, 400);
    }
    const billingPeriod = period as "monthly" | "annual";
    const priceId = await verifyOffer(billingPeriod);

    // Paddle does not accept client-supplied idempotency keys. Reserve the
    // account/request pair first and reuse any transaction already recorded.
    const { data: reservationData, error: reservationError } = await admin()
      .rpc(
        "reserve_paddle_checkout",
        {
          p_user: userId,
          p_request_key: requestKey,
          p_billing_period: billingPeriod,
          p_environment: environment,
        },
      );
    if (reservationError) {
      const message = reservationError.message ?? "";
      if (message.includes("premium_already_active")) {
        return json(request, { code: "premium_already_active" }, 409);
      }
      if (message.includes("paddle_checkout_in_progress")) {
        return json(request, { code: "checkout_in_progress" }, 409);
      }
      throw new Error("checkout_reservation_failed");
    }
    const reservation = reservationData as CheckoutReservation | null;
    if (!reservation || typeof reservation.requestId !== "string") {
      throw new Error("checkout_reservation_failed");
    }
    if (reservation.status === "creating" && reservation.transactionId) {
      return json(request, {
        transactionId: reservation.transactionId,
        checkoutUrl: transactionCheckoutUrl(null, reservation.transactionId),
      });
    }
    if (reservation.status !== "creating") {
      return json(request, { code: "checkout_in_progress" }, 409);
    }

    const transaction = await paddleRequest<PaddleTransaction>(
      "/transactions",
      {
        method: "POST",
        body: JSON.stringify({
          items: [{ price_id: priceId, quantity: 1 }],
          collection_mode: "automatic",
          custom_data: {
            autumn_user_id: userId,
            autumn_billing_period: billingPeriod,
            autumn_environment: environment,
            autumn_checkout_request_id: reservation.requestId,
          },
        }),
      },
    );
    const transactionId = transaction.data?.id;
    if (
      typeof transactionId !== "string" ||
      !/^txn_[a-z0-9]{26}$/.test(transactionId)
    ) {
      throw new Error("paddle_provider_unavailable");
    }

    const { error: attachError } = await admin().rpc(
      "attach_paddle_checkout_transaction",
      {
        p_request_id: reservation.requestId,
        p_user: userId,
        p_transaction_id: transactionId,
        p_environment: environment,
      },
    );
    if (attachError) throw new Error("checkout_reservation_failed");
    return json(request, {
      transactionId,
      checkoutUrl: transactionCheckoutUrl(
        transaction.data?.checkout?.url,
        transactionId,
      ),
    });
  } catch (error) {
    const code = error instanceof Error
      ? error.message
      : "paddle_provider_unavailable";
    console.error("Paddle checkout failed", {
      code: ["backend_not_configured", "paddle_offer_mismatch"].includes(code)
        ? code
        : "request_failed",
    });
    return json(request, {
      code: code === "backend_not_configured"
        ? code
        : "billing_provider_unavailable",
    }, code === "backend_not_configured" ? 503 : 503);
  }
}
