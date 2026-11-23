import type { GcDecision, R2ObjectMetadata } from "./policy.ts";

export interface R2Page {
  objects: R2ObjectMetadata[];
  nextToken: string | null;
}

export interface PreviewAdapter {
  listPage(prefix: "staging/" | "books/", token: string | null, pageSize: number): Promise<R2Page>;
  classifyStaging(objects: R2ObjectMetadata[]): Promise<GcDecision[]>;
  classifyCanonical(objects: R2ObjectMetadata[]): Promise<GcDecision[]>;
}

export interface PreviewResult {
  dryRun: true;
  physicalDeletes: 0;
  complete: boolean;
  objectLimit: number;
  pageSize: number;
  inspected: { staging: number; canonical: number; total: number };
  candidates: { staging: number; canonical: 0 };
  protected: { staging: number; canonical: number };
  bytes: { stagingCandidates: number; canonicalProtected: number };
  items: GcDecision[];
  errors: string[];
}

export async function previewR2Inventory(
  adapter: PreviewAdapter,
  options: { limit: number; pageSize: number },
): Promise<PreviewResult> {
  const result: PreviewResult = {
    dryRun: true,
    physicalDeletes: 0,
    complete: true,
    objectLimit: options.limit,
    pageSize: options.pageSize,
    inspected: { staging: 0, canonical: 0, total: 0 },
    candidates: { staging: 0, canonical: 0 },
    protected: { staging: 0, canonical: 0 },
    bytes: { stagingCandidates: 0, canonicalProtected: 0 },
    items: [],
    errors: [],
  };
  let remaining = options.limit;
  for (const prefix of ["staging/", "books/"] as const) {
    let token: string | null = null;
    let prefixHasMore = false;
    const seenTokens = new Set<string>();
    while (remaining > 0) {
      let page: R2Page;
      try {
        page = await adapter.listPage(prefix, token, Math.min(options.pageSize, remaining));
      } catch {
        result.errors.push(prefix === "staging/" ? "staging_r2_list_failed" : "canonical_r2_list_failed");
        result.complete = false;
        break;
      }
      if (page.objects.length > remaining) {
        result.errors.push("r2_page_exceeded_requested_limit");
        result.complete = false;
        break;
      }
      prefixHasMore = page.nextToken !== null;
      remaining -= page.objects.length;
      result.inspected.total += page.objects.length;
      if (prefix === "staging/") {
        result.inspected.staging += page.objects.length;
        let decisions: GcDecision[];
        try {
          decisions = await adapter.classifyStaging(page.objects);
          if (decisions.length !== page.objects.length) throw new Error("classification_count_mismatch");
        } catch {
          decisions = page.objects.map((object) => ({
            ...object,
            status: "protected" as const,
            reason: "staging_database_preview_failed",
          }));
          result.errors.push("staging_database_preview_failed");
          result.complete = false;
        }
        for (const item of decisions) {
          result.items.push(item);
          if (item.status === "candidate") {
            result.candidates.staging++;
            result.bytes.stagingCandidates += item.size;
          } else result.protected.staging++;
        }
      } else {
        result.inspected.canonical += page.objects.length;
        let decisions: GcDecision[];
        try {
          decisions = await adapter.classifyCanonical(page.objects);
          if (decisions.length !== page.objects.length) throw new Error("classification_count_mismatch");
        } catch {
          decisions = page.objects.map((object) => ({ ...object, status: "protected", reason: "canonical_database_preview_failed" }));
          result.complete = false;
          result.errors.push("canonical_database_preview_failed");
        }
        for (const item of decisions) {
          result.items.push(item);
          result.protected.canonical++;
          result.bytes.canonicalProtected += item.size;
        }
      }
      if (!page.nextToken) break;
      if (seenTokens.has(page.nextToken)) {
        result.errors.push("r2_pagination_token_repeated");
        result.complete = false;
        break;
      }
      seenTokens.add(page.nextToken);
      token = page.nextToken;
    }
    if (remaining === 0) {
      if (prefix === "staging/" || prefixHasMore) result.complete = false;
      break;
    }
  }
  return result;
}
