// No network or real credentials. Mock fetch exercises Auth + RPC + R2 boundary.
import { assertEquals, assert } from "jsr:@std/assert@1";
import { mock as nodeMock } from "node:test";
import JSZip from "npm:jszip@3.10.1";
Deno.env.set("SUPABASE_URL", "https://example.supabase.co");
Deno.env.set("SUPABASE_SECRET_KEYS", '{"default":"sb_secret_synthetic"}');
Deno.env.set("R2_ACCOUNT_ID", "0".repeat(32));
Deno.env.set("R2_ACCESS_KEY_ID", "dummy-access");
Deno.env.set("R2_SECRET_ACCESS_KEY", "dummy-secret");
Deno.env.set("R2_BUCKET", "private-books");
Deno.env.set("ALLOWED_ORIGINS", "http://127.0.0.1:1420");
const { handleRequest } = await import("./handler.ts");
const owner = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa",
  book = "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb",
  intentId = "cccccccc-cccc-4ccc-cccc-cccccccccccc";
const session = "dddddddd-dddd-4ddd-dddd-dddddddddddd";
const accessToken = `test.${btoa(JSON.stringify({session_id:session}))}.signature`;
const file = new TextEncoder().encode("%PDF-1.4\nfixture\n%%EOF");
const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", file))]
  .map((n) => n.toString(16).padStart(2, "0"))
  .join("");
const request = (body: unknown, token = true, signal?: AbortSignal) =>
  new Request("https://example.supabase.co/functions/v1/book-storage", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "http://127.0.0.1:1420",
      ...(token ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify(body),
    signal,
  });
type Deferred<T = void> = { promise: Promise<T>; resolve: (value: T) => void };
function deferred<T = void>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
type TestIntent = { id: string; bytes: Uint8Array<ArrayBuffer>; hash: string; format: "epub" | "pdf" };
function mock(
  overrides: {
    authorized?: boolean;
    bytes?: Uint8Array;
    completed?: boolean;
    hash?: string;
    format?: "epub" | "pdf";
    quotaReason?: "storage_limit" | "pending_upload_limit" | "upload_rate_limited";
    removeDenied?: boolean;
    deviceDenied?: boolean;
    intents?: TestIntent[];
    holdR2Gets?: boolean;
    waitForR2Abort?: boolean;
    failR2Gets?: number;
    holdCanonicalPuts?: boolean;
    waitForCanonicalPutAbort?: boolean;
    failFinalizeCalls?: number;
    completionBusy?: boolean;
  } = {},
) {
  const previous = globalThis.fetch;
  const calls: { url: string; method: string; headers: Headers }[] = [];
  const intents = new Map((overrides.intents ?? [{ id: intentId, bytes: overrides.bytes ?? file,
    hash: overrides.hash ?? hash, format: overrides.format ?? "pdf" }]).map(value => [value.id, value]));
  const completedIntents = new Set<string>();
  const activeCompletionLeases = new Set<string>();
  const canonicalObjects = new Set<string>();
  const firstR2Get = deferred<void>(), secondR2Get = deferred<void>(), releaseR2Gets = deferred<void>();
  const secondCompletionBegin = deferred<void>();
  const canonicalPutStarted = deferred<void>(), releaseCanonicalPuts = deferred<void>();
  let r2GetCount = 0, activeR2Gets = 0, maxConcurrentR2Gets = 0, canonicalWrites = 0, finalizeCalls = 0, committedFinalizations = 0;
  const r2Signals: AbortSignal[] = [];
  const canonicalPutSignals: AbortSignal[] = [];
  let remainingR2GetFailures = overrides.failR2Gets ?? 0;
  let remainingFinalizeFailures = overrides.failFinalizeCalls ?? 0;
  let completionBeginCalls = 0;
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = input instanceof Request ? input : new Request(input, init);
    const url = new URL(req.url);
    calls.push({ url: req.url, method: req.method, headers: req.headers });
    if (url.pathname === "/auth/v1/user")
      return Response.json({
        id: owner,
        aud: "authenticated",
        role: "authenticated",
        email: "test@example.org",
      });
    if (url.pathname.endsWith("authorize_account_device")) {
      const input = await req.json() as {p_user:string;p_session:string};
      return Response.json(!overrides.deviceDenied && input.p_user===owner && input.p_session===session);
    }
    if (url.pathname.endsWith("reserve_book_upload") && overrides.quotaReason)
      return Response.json({ code: "P0001", message: overrides.quotaReason,
        details: JSON.stringify({used_books:14,active_pending_uploads:0,used_bytes:19600000,reserved_bytes:0}) }, {status:400});
    if (url.pathname.endsWith("reserve_book_upload"))
      return Response.json({
        id: intentId,
        user_id: owner,
        file_hash: overrides.hash ?? hash,
        file_size: overrides.bytes?.length ?? file.length,
        format: overrides.format ?? "pdf",
        staging_key: `staging/${owner}/${intentId}`,
        completed_at: null,
        book_id: null,
      });
    if (url.pathname.endsWith("get_upload_intent")) {
      const input = await req.json() as { p_id: string };
      const intent = intents.get(input.p_id);
      if (!intent) return Response.json(null);
      return Response.json({
        id: intent.id,
        user_id: owner,
        file_hash: intent.hash,
        file_size: intent.bytes.length,
        format: intent.format,
        staging_key: `staging/${owner}/${intent.id}`,
        completed_at: overrides.completed || completedIntents.has(intent.id) ? new Date().toISOString() : null,
        book_id: overrides.completed || completedIntents.has(intent.id) ? book : null,
      });
    }
    if (url.pathname.endsWith("authorize_book_download"))
      return Response.json(
        overrides.authorized
          ? {
              file_hash: hash,
              file_size: file.length,
              format: "pdf",
              r2_key: `books/${hash}.pdf`,
            }
          : null,
      );
    if (url.pathname.endsWith("begin_book_upload_completion")) {
      completionBeginCalls++;
      if (completionBeginCalls === 2) secondCompletionBegin.resolve();
      const input = await req.json() as { p_id: string };
      if (overrides.completionBusy || activeCompletionLeases.has(input.p_id))
        return Response.json({ code: "55P03", message: "completion_in_progress" }, { status: 400 });
      if (completedIntents.has(input.p_id))
        return Response.json({ already_completed: true, book_id: book });
      activeCompletionLeases.add(input.p_id);
      return Response.json({ already_completed: false, lease_token: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" });
    }
    if (url.pathname.endsWith("finish_book_upload_completion")) {
      const input = await req.json() as { p_id: string };
      activeCompletionLeases.delete(input.p_id);
      return Response.json(true);
    }
    if (url.pathname.endsWith("complete_book_upload")) {
      finalizeCalls++;
      const input = await req.json() as { p_id: string };
      if (remainingFinalizeFailures > 0) {
        remainingFinalizeFailures--;
        return Response.json({ code: "XX000", message: "temporary database error" }, { status: 500 });
      }
      if (!completedIntents.has(input.p_id)) committedFinalizations++;
      completedIntents.add(input.p_id);
      return Response.json({ book_id: book });
    }
    if (url.pathname.endsWith("remove_cloud_book")) {
      const payload = await req.json() as { p_user: string; p_book: string };
      if (overrides.removeDenied || payload.p_user !== owner || payload.p_book !== book)
        return Response.json({ message: "forbidden" }, { status: 400 });
      return Response.json({ removed: true, remaining_references: 1,
        cancelled_staging_keys: [`staging/${owner}/${intentId}`],
        usage: { used_books: 13, used_bytes: 15000000, max_bytes: 1073741824 } });
    }
    if (url.hostname.endsWith("r2.cloudflarestorage.com")) {
      if (req.method === "GET") {
        r2GetCount++;
        activeR2Gets++;
        maxConcurrentR2Gets = Math.max(maxConcurrentR2Gets, activeR2Gets);
        r2Signals.push(req.signal);
        if (r2GetCount === 1) firstR2Get.resolve();
        if (r2GetCount === 2) secondR2Get.resolve();
        try {
          if (overrides.waitForR2Abort) {
            await Promise.race([
              new Promise<never>((_resolve, reject) => {
                if (req.signal.aborted) reject(req.signal.reason);
                else req.signal.addEventListener("abort", () => reject(req.signal.reason), { once: true });
              }),
              releaseR2Gets.promise,
            ]);
          }
          if (overrides.holdR2Gets) await releaseR2Gets.promise;
        } finally { activeR2Gets--; }
        if (remainingR2GetFailures > 0) {
          remainingR2GetFailures--;
          // R2 4xx is not retried by AwsClient; exercise the handler's retryable error mapping.
          return new Response("R2 unavailable", { status: 403 });
        }
        const intent = [...intents.values()].find(value => url.pathname.includes(`/staging/${owner}/${value.id}`));
        const bytes = intent?.bytes ?? overrides.bytes ?? file;
        return new Response(new Uint8Array(bytes), {
          headers: { "content-length": String(bytes.length), etag: '"etag"' },
        });
      }
      if (req.method === "PUT") {
        if (canonicalObjects.has(url.pathname)) return new Response(null, { status: 412 });
        canonicalPutSignals.push(req.signal);
        canonicalPutStarted.resolve();
        if (overrides.waitForCanonicalPutAbort) {
          await Promise.race([
            new Promise<never>((_resolve, reject) => {
              if (req.signal.aborted) reject(req.signal.reason);
              else req.signal.addEventListener("abort", () => reject(req.signal.reason), { once: true });
            }),
            releaseCanonicalPuts.promise,
          ]);
        }
        if (overrides.holdCanonicalPuts) await releaseCanonicalPuts.promise;
        canonicalObjects.add(url.pathname);
        canonicalWrites++;
      }
      return new Response(null, { status: 200 });
    }
    throw new Error(`Unexpected mock request ${url.pathname}`);
  };
  return {
    calls,
    firstR2Get: firstR2Get.promise,
    secondR2Get: secondR2Get.promise,
    secondCompletionBegin: secondCompletionBegin.promise,
    releaseR2Gets: () => releaseR2Gets.resolve(),
    canonicalPutStarted: canonicalPutStarted.promise,
    releaseCanonicalPuts: () => releaseCanonicalPuts.resolve(),
    get maxConcurrentR2Gets() { return maxConcurrentR2Gets; },
    get canonicalWrites() { return canonicalWrites; },
    get finalizeCalls() { return finalizeCalls; },
    get committedFinalizations() { return committedFinalizations; },
    r2Signals,
    canonicalPutSignals,
    setR2GetFailures(count: number) { remainingR2GetFailures = count; },
    restore: () => {
      globalThis.fetch = previous;
    },
  };
}
Deno.test("requires authentication and exact Origin", async () => {
  assertEquals(
    (await handleRequest(request({ action: "download", bookId: book }, false)))
      .status,
    401,
  );
  const bad = new Request(
    "https://example.supabase.co/functions/v1/book-storage",
    { method: "POST", headers: { Origin: "https://evil.test" }, body: "{}" },
  );
  assertEquals((await handleRequest(bad)).status, 403);
});
Deno.test("a signed-in third device cannot prepare or download private book files", async () => {
  const m = mock({ authorized: true, deviceDenied: true });
  try {
    const denied = await handleRequest(request({ action: "download", bookId: book }));
    assertEquals(denied.status, 403);
    assertEquals(await denied.json(), { code: "device_limit" });
    assertEquals(m.calls.filter(c => c.url.includes("r2.cloudflarestorage.com")).length, 0);
  } finally { m.restore(); }
});
Deno.test(
  "signed upload fixes length, type, object and immutable condition",
  async () => {
    const m = mock();
    try {
      const response = await handleRequest(
        request({
          action: "prepare",
          hash,
          format: "pdf",
          size: file.length,
          title: "Title",
        }),
      );
      assertEquals(response.status, 200);
      const body = await response.json();
      const url = new URL(body.url);
      assert(url.pathname.includes(`/staging/${owner}/${intentId}`));
      assertEquals(url.searchParams.get("X-Amz-Expires"), "300");
      assertEquals(
        url.searchParams.get("X-Amz-SignedHeaders"),
        "content-length;content-type;host;if-none-match",
      );
      assertEquals(body.headers["If-None-Match"], "*");
    } finally {
      m.restore();
    }
  },
);
Deno.test(
  "public metadata or known UUID cannot authorize download",
  async () => {
    const m = mock();
    try {
      const response = await handleRequest(
        request({ action: "download", bookId: book }),
      );
      assertEquals(response.status, 403);
      assertEquals(
        m.calls.filter((c) => c.url.includes("r2.cloudflarestorage.com"))
          .length,
        0,
      );
    } finally {
      m.restore();
    }
  },
);
Deno.test(
  "authorized download is short lived and never lists the bucket",
  async () => {
    const m = mock({ authorized: true });
    try {
      const response = await handleRequest(
        request({ action: "download", bookId: book }),
      );
      assertEquals(response.status, 200);
      const body = await response.json();
      assertEquals(new URL(body.url).searchParams.get("X-Amz-Expires"), "120");
      assertEquals(body.hash, hash);
    } finally {
      m.restore();
    }
  },
);
Deno.test(
  "tampered bytes never reach canonical storage or database authorization",
  async () => {
    const bytes = file.slice();
    bytes[10] = 0;
    const m = mock({ bytes });
    try {
      const response = await handleRequest(
        request({ action: "complete", intentId }),
      );
      assertEquals(response.status, 400);
      assertEquals(m.calls.filter((c) => c.method === "PUT").length, 0);
      assertEquals(
        m.calls.filter((c) => c.url.endsWith("complete_book_upload")).length,
        0,
      );
    } finally {
      m.restore();
    }
  },
);
Deno.test(
  "validation precedes conditional canonical PUT and authorization",
  async () => {
    const m = mock();
    try {
      const response = await handleRequest(
        request({ action: "complete", intentId }),
      );
      assertEquals(response.status, 200);
      const write = m.calls.find((c) => c.method === "PUT")!;
      assert(write.url.includes(`/books/${hash}.pdf`));
      assertEquals(write.headers.get("If-None-Match"), "*");
      assert(
        m.calls.findIndex((c) => c === write) <
          m.calls.findIndex((c) => c.url.endsWith("complete_book_upload")),
      );
    } finally {
      m.restore();
    }
  },
);
Deno.test("duplicate completion is serialized and remains idempotent after the first request finishes", async () => {
  const m = mock({ holdR2Gets: true });
  const first = handleRequest(request({ action: "complete", intentId }));
  try {
    await m.firstR2Get;
    const second = handleRequest(request({ action: "complete", intentId }));
    await m.secondCompletionBegin;
    const secondResponse = await second;
    assertEquals(secondResponse.status, 503);
    assertEquals(await secondResponse.json(), { code: "storage_unavailable" });
    assertEquals(m.calls.filter((call) => call.url.includes("r2.cloudflarestorage.com") && call.method === "GET").length, 1);
    m.releaseR2Gets();
    const firstResponse = await first;
    assertEquals(firstResponse.status, 200);
    assertEquals(m.canonicalWrites, 1);
    assertEquals(m.finalizeCalls, 1);
    const replay = await handleRequest(request({ action: "complete", intentId }));
    assertEquals(replay.status, 200);
    assertEquals(m.calls.filter((call) => call.url.includes("r2.cloudflarestorage.com") && call.method === "GET").length, 1);
    assertEquals(m.finalizeCalls, 1);
  } finally {
    m.releaseR2Gets();
    m.restore();
  }
});
Deno.test("complete accepts a valid EPUB with mimetype after the first ZIP member", async () => {
  const zip = new JSZip();
  zip.file("META-INF/container.xml", '<container><rootfile full-path="OPS/book.opf"/></container>');
  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
  zip.file("OPS/book.opf", '<package version="3.0"><metadata/><manifest/><spine/></package>');
  const bytes = await zip.generateAsync({ type: "uint8array", compression: "STORE" });
  const copy = new Uint8Array(new ArrayBuffer(bytes.length)); copy.set(bytes);
  const epubHash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", copy.buffer))]
    .map(value => value.toString(16).padStart(2, "0")).join("");
  const m = mock({ bytes, hash: epubHash, format: "epub" });
  try {
    const response = await handleRequest(request({ action: "complete", intentId }));
    assertEquals(response.status, 200);
    const write = m.calls.find(call => call.method === "PUT");
    assert(write?.url.includes(`/books/${epubHash}.epub`));
  } finally { m.restore(); }
});

Deno.test("prepare distinguishes storage and technical upload limits without signing R2", async () => {
  for (const reason of ["storage_limit", "pending_upload_limit", "upload_rate_limited"] as const) {
    const m=mock({quotaReason:reason});
    try {
      const response=await handleRequest(request({action:"prepare",hash,format:"pdf",size:file.length,title:"Quota"}));
      assertEquals(response.status,429);
      assertEquals(await response.json(),{code:reason});
      assertEquals(m.calls.filter(call=>call.url.includes("r2.cloudflarestorage.com")).length,0);
    } finally { m.restore(); }
  }
});
Deno.test("remove derives ownership from JWT, cancels staging and never deletes a shared canonical object", async () => {
  const m = mock();
  try {
    const response = await handleRequest(request({ action: "remove", bookId: book, userId: "victim" }));
    assertEquals(response.status, 200);
    assertEquals((await response.json()).usage.used_books, 13);
    assert(m.calls.some(call => call.method === "DELETE" && call.url.includes(`/staging/${owner}/`)));
    assert(!m.calls.some(call => call.method === "DELETE" && call.url.includes("/books/")));
  } finally { m.restore(); }
  const denied = mock({ removeDenied: true });
  try { assertEquals((await handleRequest(request({ action: "remove", bookId: book }))).status, 403); }
  finally { denied.restore(); }
});

function testPdf(marker: number, size = 96): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(size)).fill(32);
  bytes.set(new TextEncoder().encode("%PDF-1.4\n"), 0);
  const tail = new TextEncoder().encode(`\nfixture-${marker}\n%%EOF`);
  bytes.set(tail, bytes.length - tail.length);
  return bytes;
}
async function testIntent(index: number, size?: number): Promise<TestIntent> {
  const id = `cccccccc-cccc-4ccc-8ccc-${index.toString(16).padStart(12, "0")}`;
  const bytes = testPdf(index, size);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const fileHash = [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, "0")).join("");
  return { id, bytes, hash: fileHash, format: "pdf" };
}
async function assertConcurrentCompletions(intents: TestIntent[]): Promise<void> {
  const m = mock({ intents, holdR2Gets: true });
  const tasks: Promise<Response>[] = [];
  try {
    tasks.push(handleRequest(request({ action: "complete", intentId: intents[0].id })));
    await m.firstR2Get;
    const remaining = intents.slice(1).map(intent => handleRequest(request({ action: "complete", intentId: intent.id })));
    tasks.push(...remaining);
    const reachedSecondR2 = await Promise.race([
      m.secondR2Get.then(() => true),
      Promise.all(remaining).then(() => false),
    ]);
    assert(reachedSecondR2, `only ${m.maxConcurrentR2Gets} R2 validations entered concurrently`);
    assertEquals(m.maxConcurrentR2Gets, 2);
    m.releaseR2Gets();
    const responses = await Promise.all(tasks);
    for (const response of responses) assertEquals(response.status, 200);
    assertEquals(m.canonicalWrites, new Set(intents.map(intent => `books/${intent.hash}.pdf`)).size);
    assertEquals(m.finalizeCalls, intents.length);
    assertEquals(m.committedFinalizations, new Set(intents.map(intent => intent.id)).size);
  } finally {
    m.releaseR2Gets();
    await Promise.allSettled(tasks);
    m.restore();
  }
}
Deno.test("two different upload intents validate at the same time", async () => {
  await assertConcurrentCompletions([await testIntent(1), await testIntent(2)]);
});
Deno.test("five distinct completions share the bounded validation capacity", async () => {
  await assertConcurrentCompletions(await Promise.all(Array.from({ length: 5 }, (_, index) => testIntent(10 + index))));
});
Deno.test("ten distinct completions share the bounded validation capacity", async () => {
  await assertConcurrentCompletions(await Promise.all(Array.from({ length: 10 }, (_, index) => testIntent(20 + index))));
});
Deno.test("the request beyond two active slots and eight waiters is rejected for retry", async () => {
  const intents = await Promise.all(Array.from({ length: 11 }, (_, index) => testIntent(60 + index)));
  const m = mock({ intents, holdR2Gets: true });
  const tasks: Promise<Response>[] = [];
  const overflow = deferred<Response>();
  try {
    tasks.push(...intents.map(intent => handleRequest(request({ action: "complete", intentId: intent.id }))));
    for (const task of tasks) task.then(response => { if (response.status === 503) overflow.resolve(response); });
    await m.firstR2Get;
    const rejected = await overflow.promise;
    assert(rejected, "one request beyond the active+queued capacity should be rejected");
    assertEquals(rejected.headers.get("retry-after"), "2");
    await m.secondR2Get;
    assertEquals(m.maxConcurrentR2Gets, 2);
    m.releaseR2Gets();
    const responses = await Promise.all(tasks);
    assertEquals(responses.filter(response => response.status === 503).length, 1);
    assertEquals(responses.filter(response => response.status === 200).length, 10);
    assertEquals(m.canonicalWrites, 10);
    assertEquals(m.finalizeCalls, 10);
  } finally {
    m.releaseR2Gets();
    await Promise.allSettled(tasks);
    m.restore();
  }
});
Deno.test("a queued completion expires after ten seconds of controlled time", async () => {
  const intents = await Promise.all([testIntent(80), testIntent(81), testIntent(82)]);
  const m = mock({ intents, holdR2Gets: true });
  const activeTasks = intents.slice(0, 2).map(intent =>
    handleRequest(request({ action: "complete", intentId: intent.id })));
  const waitTimerScheduled = deferred<void>();
  const realSetTimeout = globalThis.setTimeout;
  let queuedTask: Promise<Response> | undefined;
  try {
    await m.firstR2Get;
    await m.secondR2Get;
    nodeMock.timers.enable({ apis: ["setTimeout"] });
    const fakeSetTimeout = globalThis.setTimeout;
    globalThis.setTimeout = ((handler: Parameters<typeof setTimeout>[0], delay?: number, ...args: unknown[]) => {
      if (delay === 10_000) waitTimerScheduled.resolve();
      return fakeSetTimeout(handler as never, delay, ...args as never[]);
    }) as typeof setTimeout;
    queuedTask = handleRequest(request({ action: "complete", intentId: intents[2].id }));
    let settled = false;
    queuedTask.then(() => { settled = true; });
    await waitTimerScheduled.promise;
    nodeMock.timers.tick(9_999);
    assertEquals(settled, false);
    nodeMock.timers.tick(1);
    const response = await queuedTask;
    assertEquals(response.status, 503);
    assertEquals(response.headers.get("retry-after"), "2");
    assertEquals(await response.json(), { code: "storage_unavailable" });
    assertEquals(m.maxConcurrentR2Gets, 2);
  } finally {
    nodeMock.timers.reset();
    globalThis.setTimeout = realSetTimeout;
    m.releaseR2Gets();
    await Promise.allSettled([...activeTasks, ...(queuedTask ? [queuedTask] : [])]);
    m.restore();
  }
});
Deno.test("an R2 validation error is retryable and the same intent can complete on retry", async () => {
  const m = mock({ failR2Gets: 1 });
  try {
    const failed = await handleRequest(request({ action: "complete", intentId }));
    assertEquals(failed.status, 503);
    assertEquals((await failed.json()).code, "storage_unavailable");
    assertEquals(m.canonicalWrites, 0);
    assertEquals(m.finalizeCalls, 0);
    m.setR2GetFailures(0);
    const retry = await handleRequest(request({ action: "complete", intentId }));
    const retryBody = await retry.json();
    if (retry.status !== 200) throw new Error(JSON.stringify({ status: retry.status, retryBody,
      calls: m.calls.map(call => [new URL(call.url).pathname, call.method]) }));
    assertEquals(retryBody, { bookId: book });
    assertEquals(m.canonicalWrites, 1);
    assertEquals(m.finalizeCalls, 1);
  } finally { m.restore(); }
});
Deno.test("client cancellation aborts the active R2 validation and frees its slot", async () => {
  const intent = await testIntent(40);
  const m = mock({ intents: [intent], waitForR2Abort: true, holdR2Gets: true });
  const controller = new AbortController();
  let task: Promise<Response> | undefined;
  try {
    task = handleRequest(request({ action: "complete", intentId: intent.id }, true, controller.signal));
    await m.firstR2Get;
    controller.abort(new DOMException("Client cancelled", "AbortError"));
    assertEquals(m.r2Signals[0].aborted, true);
    const response = await task;
    assertEquals(response.status, 503);
    assertEquals(m.finalizeCalls, 0);
  } finally {
    m.releaseR2Gets();
    if (task) await Promise.allSettled([task]);
    m.restore();
  }
});
Deno.test("client cancellation aborts a canonical R2 PUT before database finalization", async () => {
  const intent = await testIntent(83);
  const m = mock({ intents: [intent], waitForCanonicalPutAbort: true });
  const controller = new AbortController();
  let task: Promise<Response> | undefined;
  try {
    task = handleRequest(request({ action: "complete", intentId: intent.id }, true, controller.signal));
    await m.canonicalPutStarted;
    controller.abort(new DOMException("Client cancelled during PUT", "AbortError"));
    assertEquals(m.canonicalPutSignals[0].aborted, true);
    const response = await task;
    assertEquals(response.status, 503);
    assertEquals(m.canonicalWrites, 0);
    assertEquals(m.finalizeCalls, 0);
  } finally {
    m.releaseCanonicalPuts();
    if (task) await Promise.allSettled([task]);
    m.restore();
  }
});
Deno.test("a PostgreSQL failure after canonical R2 PUT recovers by retry without another object write", async () => {
  const intent = await testIntent(84);
  const m = mock({ intents: [intent], failFinalizeCalls: 1 });
  try {
    const first = await handleRequest(request({ action: "complete", intentId: intent.id }));
    assertEquals(first.status, 503);
    assertEquals(m.canonicalWrites, 1);
    assertEquals(m.committedFinalizations, 0);
    assert(m.calls.some(call => call.method === "GET" && call.url.includes("/staging/")));
    assert(!m.calls.some(call => call.method === "DELETE" && call.url.includes("/staging/")));

    const retry = await handleRequest(request({ action: "complete", intentId: intent.id }));
    assertEquals(retry.status, 200);
    assertEquals(m.canonicalWrites, 1);
    assertEquals(m.finalizeCalls, 2);
    assertEquals(m.committedFinalizations, 1);
  } finally { m.restore(); }
});
Deno.test("synthetic files of 1, 16 and 32 MiB complete and record local resource samples", async () => {
  for (const sizeMiB of [1, 16, 32]) {
    const intent = await testIntent(90 + sizeMiB, sizeMiB * 1024 * 1024);
    const m = mock({ intents: [intent] });
    const rssBeforeValidation = Deno.memoryUsage().rss;
    let rssPeakSampled = rssBeforeValidation;
    const sampler = setInterval(() => {
      rssPeakSampled = Math.max(rssPeakSampled, Deno.memoryUsage().rss);
    }, 1);
    const started = performance.now();
    try {
      const response = await handleRequest(request({ action: "complete", intentId: intent.id }));
      assertEquals(response.status, 200);
      assertEquals(m.canonicalWrites, 1);
      assertEquals(m.finalizeCalls, 1);
    } finally {
      clearInterval(sampler);
      m.restore();
    }
    rssPeakSampled = Math.max(rssPeakSampled, Deno.memoryUsage().rss);
    console.info("book-storage synthetic resource sample", {
      file_size_mib: sizeMiB,
      wall_ms: Number((performance.now() - started).toFixed(1)),
      rss_before_validation_bytes: rssBeforeValidation,
      rss_peak_sampled_bytes: rssPeakSampled,
      rss_delta_validation_bytes: Math.max(0, rssPeakSampled - rssBeforeValidation),
      note: "process-wide 1 ms RSS samples; not hosted Edge or CPU profiling",
    });
  }
});
Deno.test("two maximum-size validations run in parallel and sample local RSS", async () => {
  const intents = await Promise.all([testIntent(130, 32 * 1024 * 1024), testIntent(131, 32 * 1024 * 1024)]);
  const m = mock({ intents, holdR2Gets: true });
  let rssPeakSampled = Deno.memoryUsage().rss;
  const rssBeforeValidation = rssPeakSampled;
  const sampler = setInterval(() => {
    rssPeakSampled = Math.max(rssPeakSampled, Deno.memoryUsage().rss);
  }, 1);
  const started = performance.now();
  const tasks = intents.map(intent => handleRequest(request({ action: "complete", intentId: intent.id })));
  try {
    await m.firstR2Get;
    await m.secondR2Get;
    assertEquals(m.maxConcurrentR2Gets, 2);
    m.releaseR2Gets();
    const responses = await Promise.all(tasks);
    for (const response of responses) assertEquals(response.status, 200);
    assertEquals(m.canonicalWrites, 2);
    assertEquals(m.committedFinalizations, 2);
  } finally {
    clearInterval(sampler);
    m.releaseR2Gets();
    await Promise.allSettled(tasks);
    m.restore();
  }
  rssPeakSampled = Math.max(rssPeakSampled, Deno.memoryUsage().rss);
  console.info("book-storage parallel maximum resource sample", {
    concurrent_files: 2,
    file_size_mib_each: 32,
    wall_ms: Number((performance.now() - started).toFixed(1)),
    rss_before_validation_bytes: rssBeforeValidation,
    rss_peak_sampled_bytes: rssPeakSampled,
    rss_delta_validation_bytes: Math.max(0, rssPeakSampled - rssBeforeValidation),
    note: "process-wide 1 ms RSS samples include Deno/test harness; not hosted Edge profiling",
  });
});
