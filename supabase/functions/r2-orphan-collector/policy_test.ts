import { assertEquals } from "jsr:@std/assert@1";
import { classifyCanonicalObject, classifyStagingObject, type R2ObjectMetadata } from "./policy.ts";

const NOW = new Date("2026-11-16T12:00:00.000Z");
const GRACE = 24 * 60 * 60 * 1000;
const key = "staging/04e7c3d5-3b62-47de-bc2e-7cae64a2d1d6/163f1a3f-8362-4c10-999c-f4e44bc1ad25";
const object = (overrides: Partial<R2ObjectMetadata> = {}): R2ObjectMetadata => ({
  key,
  size: 1024,
  lastModified: "2026-11-14T00:00:00.000Z",
  ...overrides,
});

Deno.test("active intent staging object is protected", () => {
  const result = classifyStagingObject(object(), { expiresAt: "2026-11-16T12:01:00.000Z", completedAt: null }, NOW, GRACE);
  assertEquals([result.status, result.reason], ["protected", "active_or_invalid_intent"]);
});

Deno.test("expired intent is a candidate only after intent and object grace", () => {
  const fresh = classifyStagingObject(object(), { expiresAt: "2026-11-16T11:30:00.000Z", completedAt: null }, NOW, GRACE);
  const old = classifyStagingObject(object(), { expiresAt: "2026-11-14T00:00:00.000Z", completedAt: null }, NOW, GRACE);
  assertEquals(fresh.reason, "expired_intent_within_grace_period");
  assertEquals([old.status, old.reason], ["candidate", "expired_intent_staging_object_after_grace"]);
});

Deno.test("completed intent staging object can be reported while canonical object stays protected", () => {
  const result = classifyStagingObject(object(), { expiresAt: "2026-11-14T00:00:00.000Z", completedAt: "2026-11-14T00:00:00.000Z" }, NOW, GRACE);
  const canonical = classifyCanonicalObject(object({ key: `books/${"a".repeat(64)}.epub` }), {
    candidate: true, activeReferences: 0, pendingUploads: 0,
  });
  assertEquals(result.status, "candidate");
  assertEquals([canonical.status, canonical.reason], ["protected", "canonical_deletion_disabled"]);
});

Deno.test("canonical object with an active library reference is always protected", () => {
  const result = classifyCanonicalObject(object({ key: `books/${"b".repeat(64)}.pdf` }), {
    candidate: false, activeReferences: 2, pendingUploads: 0,
  });
  assertEquals([result.status, result.reason], ["protected", "active_book_reference"]);
});

Deno.test("untracked old staging object is a candidate but a young object is protected", () => {
  const old = classifyStagingObject(object(), null, NOW, GRACE);
  const young = classifyStagingObject(object({ lastModified: "2026-11-16T11:59:00.000Z" }), null, NOW, GRACE);
  assertEquals(old.reason, "staging_key_has_no_intent_after_grace");
  assertEquals(young.reason, "object_within_grace_period");
});

Deno.test("invalid keys, timestamps and sizes fail closed", () => {
  assertEquals(classifyStagingObject(object({ key: "staging/../books/a" }), null, NOW, GRACE).status, "protected");
  assertEquals(classifyStagingObject(object({ lastModified: "invalid" }), null, NOW, GRACE).status, "protected");
  assertEquals(classifyStagingObject(object({ size: 0 }), null, NOW, GRACE).status, "protected");
});
