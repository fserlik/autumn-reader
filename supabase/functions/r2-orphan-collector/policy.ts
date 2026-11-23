export interface R2ObjectMetadata {
  key: string;
  size: number;
  lastModified: string;
}

export interface StagingIntentMetadata {
  expiresAt: string;
  completedAt: string | null;
}

export interface CanonicalSafetyMetadata {
  candidate: boolean;
  activeReferences: number;
  pendingUploads: number;
}

export interface GcDecision {
  key: string;
  size: number;
  lastModified: string;
  status: "candidate" | "protected";
  reason: string;
}

const UUID = "[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}";
const STAGING_KEY = new RegExp(`^staging/${UUID}/${UUID}$`, "i");
const CANONICAL_KEY = /^books\/[a-f0-9]{64}\.(epub|pdf)$/i;

export function isStagingObjectKey(key: string): boolean {
  return STAGING_KEY.test(key);
}

export function isCanonicalObjectKey(key: string): boolean {
  return CANONICAL_KEY.test(key);
}

export function classifyStagingObject(
  object: R2ObjectMetadata,
  intent: StagingIntentMetadata | null,
  now: Date,
  graceMs: number,
): GcDecision {
  const base = { key: object.key, size: object.size, lastModified: object.lastModified };
  if (!isStagingObjectKey(object.key)) return { ...base, status: "protected", reason: "invalid_staging_key" };
  if (!Number.isSafeInteger(object.size) || object.size <= 0) return { ...base, status: "protected", reason: "invalid_size" };
  const modified = Date.parse(object.lastModified);
  if (!Number.isFinite(modified) || modified > now.getTime()) return { ...base, status: "protected", reason: "invalid_or_future_timestamp" };
  if (modified > now.getTime() - graceMs) return { ...base, status: "protected", reason: "object_within_grace_period" };
  if (!intent) return { ...base, status: "candidate", reason: "staging_key_has_no_intent_after_grace" };

  if (intent.completedAt !== null) {
    const completed = Date.parse(intent.completedAt);
    if (!Number.isFinite(completed) || completed > now.getTime()) return { ...base, status: "protected", reason: "invalid_completion_timestamp" };
    return completed <= now.getTime() - graceMs
      ? { ...base, status: "candidate", reason: "completed_intent_staging_object_after_grace" }
      : { ...base, status: "protected", reason: "completed_intent_within_grace_period" };
  }

  const expires = Date.parse(intent.expiresAt);
  if (!Number.isFinite(expires) || expires > now.getTime()) return { ...base, status: "protected", reason: "active_or_invalid_intent" };
  return expires <= now.getTime() - graceMs
    ? { ...base, status: "candidate", reason: "expired_intent_staging_object_after_grace" }
    : { ...base, status: "protected", reason: "expired_intent_within_grace_period" };
}

export function classifyCanonicalObject(
  object: R2ObjectMetadata,
  metadata: CanonicalSafetyMetadata | null,
): GcDecision {
  const base = { key: object.key, size: object.size, lastModified: object.lastModified };
  if (!isCanonicalObjectKey(object.key)) return { ...base, status: "protected", reason: "invalid_canonical_key" };
  if (!metadata) return { ...base, status: "protected", reason: "canonical_deletion_disabled_or_untracked" };
  if (metadata.activeReferences > 0) return { ...base, status: "protected", reason: "active_book_reference" };
  if (metadata.pendingUploads > 0) return { ...base, status: "protected", reason: "pending_upload" };
  if (metadata.candidate) return { ...base, status: "protected", reason: "canonical_deletion_disabled" };
  return { ...base, status: "protected", reason: "canonical_deletion_disabled" };
}
