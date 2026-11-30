import { createSupabaseAdminClient } from "../_shared/supabase-admin.ts";
import { AwsClient } from "npm:aws4fetch";
import { isCanonicalObjectKey, isStagingObjectKey, type GcDecision, type R2ObjectMetadata } from "./policy.ts";
import { previewR2Inventory, type R2Page } from "./preview.ts";

type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];
type Database = {
  public: {
    Tables: Record<string, never>;
    Views: Record<string, never>;
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
    Functions: {
      preview_r2_staging_gc: { Args: { p_objects: Json; p_grace_seconds: number; p_limit: number }; Returns: Json };
      preview_r2_canonical_inventory: { Args: { p_keys: Json; p_limit: number }; Returns: Json };
      preview_r2_orphan_collection: { Args: { p_limit: number }; Returns: Json };
    };
  };
};

const STAGING_PROJECT_REF = "pcysaqvlrsbfytgrxgrb";
const PRODUCTION_PROJECT_REF = "xzgyvydmoejtshfxjybi";
const STAGING_BUCKET = "autumn-reader-staging";
const PRODUCTION_BUCKET = "autumn-reader-books";
export const ALLOWED_R2_ACCOUNT_ID = "4696a0c322c4864467c2c022886fa87f";
const DEFAULT_LIMIT = 500;
const MAX_LIMIT = 5000;
const MAX_PAGE_SIZE = 500;
const DEFAULT_GRACE_SECONDS = 7 * 24 * 60 * 60;
const MIN_GRACE_SECONDS = 24 * 60 * 60;
const MAX_GRACE_SECONDS = 30 * 24 * 60 * 60;

const required = (name: string): string => {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error("not_configured");
  return value;
};

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function assertTarget(): { environment: "staging" | "production"; projectRef: string; bucket: string; supabaseUrl: string; accountId: string } {
  const environment = required("R2_ORPHAN_COLLECTOR_TARGET");
  if (environment !== "staging" && environment !== "production") throw new Error("target_mismatch");
  const projectRef = environment === "staging" ? STAGING_PROJECT_REF : PRODUCTION_PROJECT_REF;
  const bucket = environment === "staging" ? STAGING_BUCKET : PRODUCTION_BUCKET;
  const supabaseUrl = required("SUPABASE_URL");
  const url = new URL(supabaseUrl);
  if (url.protocol !== "https:" || url.hostname !== `${projectRef}.supabase.co`) {
    throw new Error("target_mismatch");
  }
  if (required("R2_BUCKET") !== bucket) throw new Error("target_mismatch");
  const accountId = required("R2_ACCOUNT_ID");
  if (!/^[a-f0-9]{32}$/.test(accountId) || accountId !== ALLOWED_R2_ACCOUNT_ID) {
    throw new Error("target_mismatch");
  }
  return { environment, projectRef, bucket, supabaseUrl, accountId };
}

function parseListBucketXml(xml: string): R2Page {
  if (!/<\s*ListBucketResult(?:\s|>)/.test(xml) || /<\s*Error(?:\s|>)/.test(xml) ||
      !/<\s*\/\s*ListBucketResult\s*>\s*$/.test(xml)) throw new Error("r2_list_invalid_xml");
  const decodeXml = (value: string): string => value
    .replace(/&#x([0-9a-f]+);/gi, (_all, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_all, decimal: string) => String.fromCodePoint(parseInt(decimal, 10)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
  const elementText = (fragment: string, tag: string): string | null => {
    const match = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}\\s*>`, "i").exec(fragment);
    return match ? decodeXml(match[1].replace(/<[^>]+>/g, "").trim()) : null;
  };
  const contents = Array.from(xml.matchAll(/<Contents(?:\s[^>]*)?>([\s\S]*?)<\/Contents\s*>/gi));
  const objects: R2ObjectMetadata[] = [];
  for (const content of contents) {
    const key = elementText(content[1], "Key") ?? "";
    const sizeText = elementText(content[1], "Size") ?? "";
    const lastModified = elementText(content[1], "LastModified") ?? "";
    const size = Number(sizeText);
    if (!key || !Number.isSafeInteger(size) || !lastModified) throw new Error("r2_list_invalid_object");
    objects.push({ key, size, lastModified });
  }
  const root = xml.substring(xml.indexOf(">") + 1, xml.lastIndexOf("</"));
  const truncatedText = elementText(root, "IsTruncated")?.toLowerCase();
  const nextToken = elementText(root, "NextContinuationToken");
  if (truncatedText !== "true" && truncatedText !== "false") throw new Error("r2_list_missing_truncation_state");
  if (truncatedText === "true" && !nextToken) throw new Error("r2_list_missing_continuation_token");
  return { objects, nextToken: truncatedText === "true" ? nextToken : null };
}

function jsonObject(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("database_unavailable");
  return value as Record<string, unknown>;
}

function jsonArray(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) throw new Error("database_unavailable");
  return value.map(jsonObject);
}

async function listR2Page(
  accountId: string,
  bucket: string,
  pagePrefix: "staging/" | "books/",
  token: string | null,
  pageSize: number,
): Promise<R2Page> {
  const url = new URL(`https://${accountId}.r2.cloudflarestorage.com/${bucket}`);
  url.searchParams.set("list-type", "2");
  url.searchParams.set("prefix", pagePrefix);
  url.searchParams.set("max-keys", String(pageSize));
  if (token) url.searchParams.set("continuation-token", token);
  const signer = new AwsClient({
    accessKeyId: required("R2_ACCESS_KEY_ID"),
    secretAccessKey: required("R2_SECRET_ACCESS_KEY"),
    service: "s3",
    region: "auto",
  });
  const response = await signer.fetch(url, { method: "GET", signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error("r2_list_failed");
  return parseListBucketXml(await response.text());
}

async function collectPreview(request: Request): Promise<Response> {
  const reply = (body: unknown, status = 200) => Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
  if (request.method !== "POST") return reply({ code: "forbidden" }, 405);

  let collectorSecret: string;
  let target: ReturnType<typeof assertTarget>;
  try {
    collectorSecret = required("R2_ORPHAN_COLLECTOR_SECRET");
    target = assertTarget();
  } catch (error) {
    return reply({ code: error instanceof Error && error.message === "target_mismatch" ? "target_mismatch" : "not_configured" }, 503);
  }
  const bearer = request.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1] ?? "";
  if (!constantTimeEqual(collectorSecret, bearer)) return reply({ code: "forbidden" }, 403);

  const body = await request.json().catch(() => null) as {
    dryRun?: unknown;
    limit?: unknown;
    pageSize?: unknown;
    graceSeconds?: unknown;
  } | null;
  if (!body || body.dryRun !== true) return reply({ code: "dry_run_required" }, 400);
  const limit = body.limit === undefined ? DEFAULT_LIMIT : Number(body.limit);
  const pageSize = body.pageSize === undefined ? Math.min(DEFAULT_LIMIT, MAX_PAGE_SIZE) : Number(body.pageSize);
  const graceSeconds = body.graceSeconds === undefined ? DEFAULT_GRACE_SECONDS : Number(body.graceSeconds);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIMIT ||
      !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE ||
      !Number.isSafeInteger(graceSeconds) || graceSeconds < MIN_GRACE_SECONDS || graceSeconds > MAX_GRACE_SECONDS) {
    return reply({ code: "invalid_gc_limits" }, 400);
  }

  try {
    const admin = createSupabaseAdminClient<Database>(target.supabaseUrl);
    if (target.environment === "production") {
      const { data, error } = await admin.rpc("preview_r2_orphan_collection", { p_limit: limit });
      if (error || !data) throw new Error("production_database_preview_failed");
      const preview = jsonObject(data);
      if (preview.dryRun !== true || preview.physicalDeletes !== 0 ||
          !Number.isSafeInteger(preview.candidateCount) || !Number.isSafeInteger(preview.eligibleCount) ||
          !Number.isSafeInteger(preview.candidateBytes) || (preview.candidateCount as number) < 0 ||
          (preview.eligibleCount as number) < 0 || (preview.candidateBytes as number) < 0) {
        throw new Error("unsafe_production_preview_response");
      }
      // The SQL RPC intentionally returns R2 keys for operator review. The HTTP
      // endpoint returns aggregate counts only; keys and book IDs never leave
      // the trusted function boundary or appear in logs.
      let inspected = 0;
      let token: string | null = null;
      const seen = new Set<string>();
      const objectKeys = new Set<string>();
      let r2Complete = true;
      do {
        const requested = Math.min(pageSize, limit - inspected);
        const page = await listR2Page(target.accountId, target.bucket, "books/", token, requested);
        if (page.objects.length > requested) throw new Error("r2_page_exceeded_requested_limit");
        inspected += page.objects.length;
        for (const object of page.objects) objectKeys.add(object.key);
        token = page.nextToken;
        if (token && seen.has(token)) throw new Error("r2_pagination_token_repeated");
        if (token) seen.add(token);
        if (inspected >= limit && token) r2Complete = false;
      } while (token && inspected < limit);
      const candidateItems = jsonArray(preview.items);
      const candidateCount = preview.candidateCount as number;
      const candidateKeys = candidateItems.map((item) => {
        if (typeof item.r2Key !== "string" || !item.r2Key.startsWith("books/")) {
          throw new Error("invalid_production_candidate_key");
        }
        return item.r2Key;
      });
      if (candidateKeys.length > candidateCount) throw new Error("production_candidate_count_mismatch");
      const r2CompleteForCandidates = r2Complete && candidateKeys.length === candidateCount;
      const present = candidateKeys.filter((key) => objectKeys.has(key)).length;
      return reply({
        environment: "production",
        dryRun: true,
        complete: r2CompleteForCandidates,
        objectLimit: limit,
        r2BooksInspected: inspected,
        databaseOrphanCandidates: candidateCount,
        candidateObjectsPresentInR2: present,
        candidateObjectsMissingFromR2: r2CompleteForCandidates ? candidateCount - present : null,
        eligibleAfterGracePeriod: preview.eligibleCount,
        candidateBytes: preview.candidateBytes,
        physicalDeletes: 0,
        errors: [],
      });
    }
    const adapter = {
      listPage: (prefix: "staging/" | "books/", token: string | null, size: number) =>
        listR2Page(target.accountId, target.bucket, prefix, token, size),
      async classifyStaging(objects: R2ObjectMetadata[]): Promise<GcDecision[]> {
        const valid = objects.filter((object) => isStagingObjectKey(object.key));
        const invalid = objects.filter((object) => !isStagingObjectKey(object.key)).map((object) => ({
          ...object, status: "protected" as const, reason: "invalid_staging_key",
        }));
        if (valid.length === 0) return invalid;
        const { data, error } = await admin.rpc("preview_r2_staging_gc", {
          p_objects: valid.map((object) => ({ object_key: object.key, file_size: object.size, last_modified: object.lastModified })),
          p_grace_seconds: graceSeconds,
          p_limit: valid.length,
        });
        if (error || !data) throw new Error("staging_database_preview_failed");
        const result = jsonObject(data);
        if (result.dryRun !== true || result.physicalDeletes !== 0) throw new Error("unsafe_staging_preview_response");
        const items = jsonArray(result.items).map((item) => ({
          key: String(item.key), size: Number(item.size), lastModified: String(item.lastModified),
          status: item.status === "candidate" ? "candidate" as const : "protected" as const,
          reason: String(item.reason),
        }));
        return [...items, ...invalid];
      },
      async classifyCanonical(objects: R2ObjectMetadata[]): Promise<GcDecision[]> {
        const valid = objects.filter((object) => isCanonicalObjectKey(object.key));
        const invalid = objects.filter((object) => !isCanonicalObjectKey(object.key)).map((object) => ({
          ...object, status: "protected" as const, reason: "invalid_canonical_key",
        }));
        if (valid.length === 0) return invalid;
        const { data, error } = await admin.rpc("preview_r2_canonical_inventory", {
          p_keys: valid.map((object) => ({ object_key: object.key, file_size: object.size, last_modified: object.lastModified })),
          p_limit: valid.length,
        });
        if (error || !data) throw new Error("canonical_database_inventory_failed");
        const result = jsonObject(data);
        const items = jsonArray(result.items).map((item) => ({
          key: String(item.key), size: Number(item.size), lastModified: String(item.lastModified),
          status: "protected" as const,
          reason: String(item.reason ?? "canonical_deletion_disabled"),
        }));
        return [...items, ...invalid];
      },
    };
    const result = await previewR2Inventory(adapter, { limit, pageSize });
    console.info("r2 staging gc dry-run", {
      project_ref: target.projectRef,
      bucket: target.bucket,
      complete: result.complete,
      inspected: result.inspected,
      candidates: result.candidates,
      protected: result.protected,
      errors: result.errors,
      physical_deletes: 0,
    });
    return reply(result);
  } catch {
    return reply({ code: "gc_preview_unavailable" }, 503);
  }
}

export async function handleOrphanCollector(request: Request): Promise<Response> {
  return await collectPreview(request);
}
