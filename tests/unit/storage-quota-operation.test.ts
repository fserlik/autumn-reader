import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";

// These test-only copies were recovered from the operator's ignored
// supabase/manual files and verified byte-for-byte. Keeping the fixtures under
// tests/fixtures makes clean checkouts independent of ignored local runbooks;
// they are not migrations and must not be used as deployment inputs.
const forward = readFileSync("tests/fixtures/storage-quota-operation.forward.fixture.sql", "utf8");
const rollback = readFileSync("tests/fixtures/storage-quota-operation.rollback.fixture.sql", "utf8");

const db = new PGlite();
async function seedOldState(): Promise<void> {
  await db.exec(`
    truncate private.access_tiers,private.plan_catalog,private.subscriptions,private.service_quota_config,public.user_books;
    insert into private.access_tiers values
      ('free',1073741824,0,2,'2026-01-01T00:00:00Z'),
      ('premium',26843545600,25000,null,'2026-01-01T00:00:00Z');
    insert into private.plan_catalog values
      ('free',1073741824,'none',0),('plus',5368709120,'limited',499),
      ('pro',21474836480,'full',999),('premium',26843545600,'full',599);
    insert into private.subscriptions values ('11111111-1111-4111-8111-111111111111','premium');
    insert into private.service_quota_config values ('amazon_polly_neural');
    insert into public.user_books values ('22222222-2222-4222-8222-222222222222');
  `);
}

describe("standalone cloud quota operation", () => {
  beforeAll(async () => {
    await db.exec(`create schema private;
      create table private.access_tiers(
        code text primary key, cloud_bytes bigint not null, cloud_tts_monthly_characters integer not null,
        max_devices integer, updated_at timestamptz not null default now());
      create table private.plan_catalog(
        code text primary key, cloud_bytes bigint not null, premium_tts_tier text not null,
        monthly_usd_cents integer not null);
      create table private.subscriptions(user_id uuid primary key, plan text not null);
      create table private.service_quota_config(service text primary key);
      create table public.user_books(book_id uuid primary key);`);
    await seedOldState();
  });
  beforeEach(seedOldState);
  afterAll(async () => { await db.close(); });

  test("forward and rollback scripts are limited to the two quota catalog tables", () => {
    const executableSql = forward.replace(/--.*$/gm, "");
    const rollbackSql = rollback.replace(/--.*$/gm, "");
    expect(executableSql.match(/\bupdate\s+/gi)).toHaveLength(2);
    expect(executableSql).toMatch(/update\s+private\.access_tiers[\s\S]*?set\s+cloud_bytes/i);
    expect(executableSql).toMatch(/update\s+private\.plan_catalog[\s\S]*?set\s+cloud_bytes/i);
    expect(executableSql).not.toMatch(/\b(insert|delete|drop|alter|truncate)\b/i);
    expect(rollbackSql.match(/\bupdate\s+/gi)).toHaveLength(2);
    expect(rollbackSql).not.toMatch(/\b(insert|delete|drop|alter|truncate)\b/i);
  });

  test("updates both server quota catalogs and preserves billing, TTS, and book state", async () => {
      await db.exec(forward);
      const tiers = await db.query<{code:string;cloud_bytes:string;cloud_tts_monthly_characters:number;max_devices:number|null;updated_at:string}>(
        "select code,cloud_bytes,cloud_tts_monthly_characters,max_devices,updated_at::text as updated_at from private.access_tiers order by code",
      );
      expect(tiers.rows).toMatchObject([
        {code:"free",cloud_bytes:500000000,cloud_tts_monthly_characters:0,max_devices:2},
        {code:"premium",cloud_bytes:10000000000,cloud_tts_monthly_characters:25000,max_devices:null},
      ]);
      expect(tiers.rows.every(row => new Date(row.updated_at).toISOString().startsWith("2026-01-01"))).toBe(true);
      expect((await db.query("select code,cloud_bytes,premium_tts_tier,monthly_usd_cents from private.plan_catalog order by code")).rows)
        .toEqual([
          {code:"free",cloud_bytes:500000000,premium_tts_tier:"none",monthly_usd_cents:0},
          {code:"plus",cloud_bytes:10000000000,premium_tts_tier:"limited",monthly_usd_cents:499},
          {code:"premium",cloud_bytes:10000000000,premium_tts_tier:"full",monthly_usd_cents:599},
          {code:"pro",cloud_bytes:10000000000,premium_tts_tier:"full",monthly_usd_cents:999},
        ]);
      expect((await db.query("select * from private.subscriptions")).rows).toHaveLength(1);
      expect((await db.query("select * from private.service_quota_config")).rows).toEqual([{service:"amazon_polly_neural"}]);
      expect((await db.query("select * from public.user_books")).rows).toHaveLength(1);

      await db.exec(forward);
      expect((await db.query("select code,cloud_bytes from private.access_tiers order by code")).rows)
        .toEqual([{code:"free",cloud_bytes:500000000},{code:"premium",cloud_bytes:10000000000}]);
  });

  test("fails closed on unknown live values before changing either catalog", async () => {
    await db.exec("update private.plan_catalog set cloud_bytes=123 where code='pro'");
    await expect(db.exec(forward)).rejects.toThrow("quota_preflight_unexpected_plan_catalog_value");
    await db.exec("rollback");
    expect((await db.query("select code,cloud_bytes from private.access_tiers order by code")).rows)
      .toEqual([{code:"free",cloud_bytes:1073741824},{code:"premium",cloud_bytes:26843545600}]);
  });

  test("rollback restores captured limits without touching entitlement columns", async () => {
      await db.exec(forward);
      await db.exec(rollback);
      expect((await db.query("select code,cloud_bytes,cloud_tts_monthly_characters from private.access_tiers order by code")).rows)
        .toEqual([
          {code:"free",cloud_bytes:1073741824,cloud_tts_monthly_characters:0},
          {code:"premium",cloud_bytes:26843545600,cloud_tts_monthly_characters:25000},
        ]);
      expect((await db.query("select code,cloud_bytes from private.plan_catalog order by code")).rows)
        .toEqual([
          {code:"free",cloud_bytes:1073741824},{code:"plus",cloud_bytes:5368709120},
          {code:"premium",cloud_bytes:26843545600},{code:"pro",cloud_bytes:21474836480},
        ]);
  });
});
