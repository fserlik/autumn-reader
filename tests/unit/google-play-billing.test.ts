import { afterEach, beforeEach, expect, test, vi } from "vitest";

const { invokeMock, functionsInvokeMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  functionsInvokeMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock, isTauri: () => true }));
vi.mock("../../src/services/auth", () => ({ auth: { requireUser: () => "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa" } }));
vi.mock("../../src/services/client", () => ({ cloud: () => ({ functions: { invoke: functionsInvokeMock } }) }));

const activePurchase = {
  products: ["autumn_pro"], purchaseToken: "opaque-existing-purchase-token", purchaseState: 1,
  isAcknowledged: false, isAutoRenewing: true, purchaseTime: 1_790_000_000_000,
  obfuscatedAccountId: null,
};

beforeEach(() => {
  invokeMock.mockReset();
  functionsInvokeMock.mockReset();
  vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Linux; Android 15)" });
  vi.stubGlobal("window", Object.assign(new EventTarget(), { setTimeout }));
});

afterEach(() => vi.unstubAllGlobals());

test("an already-owned verified subscription restores access without opening a second purchase", async () => {
  invokeMock.mockImplementation(async (command: string) => {
    if (command === "google_play_query_purchases") return { available: true, purchases: [activePurchase] };
    if (command === "google_play_purchase") throw new Error("must not start another purchase");
    throw new Error(`unexpected native command: ${command}`);
  });
  functionsInvokeMock.mockImplementation(async (name: string) => {
    if (name === "google-play-register-account") return { data: { registered: true }, error: null };
    if (name === "google-play-verify-purchase") return { data: { status: "active" }, error: null };
    throw new Error(`unexpected function: ${name}`);
  });

  const { billing } = await import("../../src/services/billing");
  const result = await billing.buyPlayPlan("monthly");

  expect(result).toMatchObject({ restored: 1, pending: 0, alreadyOwned: true });
  expect(invokeMock).toHaveBeenCalledTimes(1);
  expect(invokeMock).toHaveBeenCalledWith("google_play_query_purchases");
  expect(functionsInvokeMock).toHaveBeenCalledWith("google-play-verify-purchase", {
    body: { purchaseToken: "opaque-existing-purchase-token" },
  });
});

test("restore leaves pending purchases unentitled and reports their pending state", async () => {
  invokeMock.mockResolvedValue({ available: true, purchases: [{ ...activePurchase, purchaseState: 2 }] });
  functionsInvokeMock.mockReset();
  const { billing } = await import("../../src/services/billing");
  const result = await billing.restorePlayPurchases();
  expect(result).toEqual({ restored: 0, pending: 1 });
  expect(functionsInvokeMock).not.toHaveBeenCalled();
});

test("annual Google Play purchase uses the Play base plan and verifies before granting access", async () => {
  const purchased = { ...activePurchase, purchaseToken: "opaque-new-annual-purchase-token" };
  invokeMock.mockImplementation(async (command: string) => {
    if (command === "google_play_query_purchases") return { available: true, purchases: [] };
    if (command === "google_play_purchase") return { purchases: [purchased] };
    throw new Error(`unexpected native command: ${command}`);
  });
  functionsInvokeMock.mockImplementation(async (name: string) => {
    if (name === "google-play-register-account") return { data: { registered: true }, error: null };
    if (name === "google-play-verify-purchase") return { data: { status: "active" }, error: null };
    throw new Error(`unexpected function: ${name}`);
  });

  const { billing } = await import("../../src/services/billing");
  const result = await billing.buyPlayPlan("annual");

  expect(result).toMatchObject({ restored: 1, pending: 0 });
  expect(invokeMock.mock.calls.map(([command]) => command)).toEqual([
    "google_play_query_purchases",
    "google_play_purchase",
  ]);
  expect(invokeMock.mock.calls[1][1]).toMatchObject({ basePlanId: "annual", oldPurchaseToken: null });
  expect(functionsInvokeMock.mock.calls.map(([name]) => name)).toEqual([
    "google-play-register-account",
    "google-play-verify-purchase",
  ]);
});
