import { assertEquals } from "jsr:@std/assert@1";
import { ALLOWED_R2_ACCOUNT_ID, handleOrphanCollector } from "./handler.ts";

const ALLOWED_REF = "pcysaqvlrsbfytgrxgrb";
const ACCOUNT_ID = ALLOWED_R2_ACCOUNT_ID;
const SECRET = "test-collector-secret";

function setStagingEnv(): void {
  Deno.env.set("SUPABASE_URL", `https://${ALLOWED_REF}.supabase.co`);
  Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "service-role-test");
  Deno.env.set("R2_ORPHAN_COLLECTOR_SECRET", SECRET);
  Deno.env.set("R2_BUCKET", "autumn-reader-staging");
  Deno.env.set("R2_ACCOUNT_ID", ACCOUNT_ID);
  Deno.env.set("R2_ACCESS_KEY_ID", "test-access");
  Deno.env.set("R2_SECRET_ACCESS_KEY", "test-secret");
}

const request = (body: unknown, authorization = `Bearer ${SECRET}`) => new Request(
  "https://example.test",
  { method: "POST", headers: { Authorization: authorization, "Content-Type": "application/json" }, body: JSON.stringify(body) },
);

function installFetchMock(options: { stagingObjects?: boolean; invalidPagination?: boolean } = {}): { restore: () => void; methods: string[]; rpcNames: string[] } {
  const original = globalThis.fetch;
  const methods: string[] = [];
  const rpcNames: string[] = [];
  globalThis.fetch = async (input, init) => {
    const req = input instanceof Request ? input : new Request(input, init);
    const url = new URL(req.url);
    methods.push(req.method);
    if (url.hostname === `${ACCOUNT_ID}.r2.cloudflarestorage.com`) {
      const prefix = url.searchParams.get("prefix");
      const contents = prefix === "staging/" && options.stagingObjects
        ? `<Contents><Key>staging/04e7c3d5-3b62-47de-bc2e-7cae64a2d1d6/163f1a3f-8362-4c10-999c-f4e44bc1ad25</Key><LastModified>2026-11-14T00:00:00.000Z</LastModified><Size>128</Size></Contents>`
        : "";
      const pagination = options.invalidPagination ? "" : "<IsTruncated>false</IsTruncated>";
      return new Response(`<?xml version="1.0"?><ListBucketResult>${pagination}${contents}</ListBucketResult>`, { status: 200 });
    }
    if (url.hostname !== `${ALLOWED_REF}.supabase.co`) return new Response("unexpected host", { status: 500 });
    const rpc = url.pathname.split("/").pop() ?? "";
    rpcNames.push(rpc);
    if (rpc === "preview_r2_staging_gc") {
      const body = await req.json() as { p_objects: Array<{ object_key: string; file_size: number; last_modified: string }> };
      return Response.json({
        dryRun: true,
        physicalDeletes: 0,
        inspected: body.p_objects.length,
        candidateCount: body.p_objects.length,
        protectedCount: 0,
        candidateBytes: body.p_objects.reduce((sum, item) => sum + item.file_size, 0),
        items: body.p_objects.map((item) => ({ key: item.object_key, size: item.file_size, lastModified: item.last_modified, status: "candidate", reason: "expired_intent_staging_object_after_grace" })),
      });
    }
    if (rpc === "preview_r2_canonical_inventory") return Response.json({ inspected: 0, items: [] });
    return Response.json({ message: "unexpected RPC" }, { status: 404 });
  };
  return { restore: () => { globalThis.fetch = original; }, methods, rpcNames };
}

Deno.test("dry-run scans Staging R2 and reports candidates without DELETE requests", async () => {
  setStagingEnv();
  const mock = installFetchMock({ stagingObjects: true });
  try {
    const response = await handleOrphanCollector(request({ dryRun: true, limit: 25, pageSize: 10, graceSeconds: 86400 }));
    const body = await response.json();
    assertEquals(response.status, 200);
    assertEquals(body.physicalDeletes, 0);
    assertEquals(body.inspected.staging, 1);
    assertEquals(body.candidates.staging, 1);
    assertEquals(body.items[0].reason, "expired_intent_staging_object_after_grace");
    assertEquals(mock.methods.some((method) => method === "DELETE"), false);
    assertEquals(mock.rpcNames.includes("preview_r2_staging_gc"), true);
    assertEquals(mock.rpcNames.includes("preview_r2_orphan_collection"), false);
  } finally { mock.restore(); }
});
Deno.test("collector rejects non-dry-run, invalid auth, invalid bounds and production target", async () => {
  setStagingEnv();
  assertEquals((await handleOrphanCollector(request({ dryRun: false }))).status, 400);
  assertEquals((await handleOrphanCollector(request({ dryRun: true }, "Bearer wrong"))).status, 403);
  assertEquals((await handleOrphanCollector(request({ dryRun: true, limit: 6000 }))).status, 400);
  Deno.env.set("SUPABASE_URL", "https://production-project.supabase.co");
  assertEquals((await handleOrphanCollector(request({ dryRun: true }))).status, 503);
});

Deno.test("collector refuses any bucket other than the fixed Staging bucket", async () => {
  setStagingEnv();
  Deno.env.set("R2_BUCKET", "autumn-reader-books");
  assertEquals((await handleOrphanCollector(request({ dryRun: true }))).status, 503);
});

Deno.test("collector fails closed when R2 pagination metadata is missing", async () => {
  setStagingEnv();
  const mock = installFetchMock({ invalidPagination: true });
  try {
    const response = await handleOrphanCollector(request({ dryRun: true }));
    const body = await response.json();
    assertEquals(response.status, 200);
    assertEquals(body.complete, false);
    assertEquals(body.errors.includes("staging_r2_list_failed"), true);
    assertEquals(mock.methods.some((method) => method === "DELETE"), false);
  } finally { mock.restore(); }
});
