import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, test } from "vitest";
import { buildBillingMigrationPlan, SHARED_CONTRACT_MIGRATION } from "../../scripts/billing-migration-plan.mjs";

const migrationDir = "supabase/migrations";
const readMigration = (name: string) => readFileSync(`${migrationDir}/${name}`, "utf8");
const contractName = SHARED_CONTRACT_MIGRATION;
const contractVersion = contractName.slice(0, 12);
const coreMigrations = [
  "202609280001_cloud_schema.sql", "202609280002_storage_backend.sql", "202609280003_sync.sql",
  "202609280004_activity.sql", "202609280005_signup_username.sql", "202609280006_cloud_limits.sql",
  "202609280007_profile_avatars.sql", "202609290008_library_folders.sql",
  "202609290009_translation_limits.sql", "202609290010_review_catalog.sql",
  "202609290011_folder_note_colors.sql", "202609300001_private_book_metadata.sql",
  "202609300002_upload_quota_retries.sql", "202609300003_cloud_storage_management.sql",
  "202610010001_cloud_book_identities.sql", "202610010002_profile_banner.sql",
  "202610020001_account_plans.sql", "202610020002_device_revocation.sql",
  "202610030001_microsoft_store_subscriptions.sql", "202610040001_provider_agnostic_billing.sql",
  "202610060001_lemonsqueezy_billing.sql", "202610100001_premium_ai_speech.sql",
  "202610130001_reduce_paid_plan_storage.sql", "202610180001_premium_entitlements.sql",
  "202610180002_service_quotas.sql", "202610180003_provider_controls_billing_audit_and_r2_gc.sql",
];
// These provider follow-up migrations are deliberately applied after the
// common contract in a regression case. Their source must not redefine it.
// Staging-only schedules and both Lemon retirement migrations are excluded.
const providerFollowUps = [
  "202611250002_hide_lifetime_catalog_price.sql",
  "202611260003_paddle_reconciliation_budget.sql",
  "202611260005_fix_paddle_subscription_webhook_binding.sql",
  "202611260006_fix_paddle_plan_change_sync.sql",
  "202611260007_prefer_current_paddle_plan_item.sql",
  "202611260008_use_normalized_paddle_period.sql",
  "202611260009_accept_paddle_simulation_event_ids.sql",
  "202611270001_block_paddle_simulation_events_in_live.sql",
];

type DbOptions = { order?: ("google" | "paddle")[]; staging?: boolean; applyContract?: boolean };

async function coreDb(options: DbOptions = {}) {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key,raw_user_meta_data jsonb default '{}');
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create function auth.jwt() returns jsonb language sql stable as $$select nullif(current_setting('request.jwt.claims',true),'')::jsonb$$;
    grant usage on schema auth to anon,authenticated;
    grant execute on function auth.uid(),auth.jwt() to anon,authenticated;`);
  for (const name of coreMigrations.slice(0, 6)) await db.exec(readMigration(name));
  // Supabase-managed Storage is represented only for the historical migrations
  // that depend on its schema; the billing contract itself does not touch it.
  await db.exec(`create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,unique(bucket_id,name));
    alter table storage.objects enable row level security;
    grant usage on schema storage to anon,authenticated;
    grant select on storage.objects to anon;
    grant select,insert,update,delete on storage.objects to authenticated;`);
  for (const name of coreMigrations.slice(6)) await db.exec(readMigration(name));

  // Staging has the independent local-TTS migration; Production's inspected
  // migration ledger does not. Preserve both real benefit values in fixtures.
  if (options.staging) {
    await db.exec(readMigration("202611180001_cloud_storage_tiers_and_local_tts.sql"));
  } else {
    await db.exec(`update private.access_tiers set cloud_bytes=500000000,max_devices=2 where code='free';
      update private.access_tiers set cloud_bytes=10000000000,max_devices=null where code='premium';`);
  }
  const order = (options.order ?? ["google", "paddle"]).map(provider => provider === "google" ? "google_play" : "paddle");
  const migrationPlan = buildBillingMigrationPlan(order);
  for (const name of migrationPlan.slice(0, -1)) await db.exec(readMigration(name));
  // The plan generator always appends this owner migration; disposable install
  // uses that generated final step unless a test explicitly seeds pre-contract data.
  if (options.applyContract !== false) await db.exec(readMigration(migrationPlan.at(-1)!));
  return db;
}

async function installContract(db: PGlite) {
  await db.exec(readMigration(contractName));
}

async function planCatalog(db: PGlite) {
  const user = randomUUID();
  await db.query("insert into auth.users(id) values ($1)", [user]);
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  return (await db.query<{ value: Record<string, unknown>[] }>(
    "select public.plan_catalog() as value",
  )).rows[0].value;
}

async function rowsForUser(db: PGlite, user: string) {
  const subs = await db.query<{ row: unknown }>(
    "select to_jsonb(s) row from private.subscriptions s where user_id=$1 order by provider,provider_subscription_id",
    [user],
  );
  const purchases = await db.query<{ row: unknown }>(
    "select to_jsonb(p) row from private.purchases p where user_id=$1 order by provider,provider_order_id",
    [user],
  );
  const grants = await db.query<{ row: unknown }>(
    "select to_jsonb(g) row from private.access_grants g where user_id=$1 order by id",
    [user],
  );
  const tokens = await db.query<{ row: unknown }>(
    "select to_jsonb(t) row from private.google_play_purchase_tokens t where user_id=$1 order by token_hash",
    [user],
  );
  return {
    subscriptions: subs.rows.map((row) => row.row),
    purchases: purchases.rows.map((row) => row.row),
    grants: grants.rows.map((row) => row.row),
    googlePlayTokens: tokens.rows.map((row) => row.row),
  };
}

async function seedRealProviderRights(db: PGlite, user = randomUUID()) {
  await db.query("insert into auth.users(id) values($1)", [user]);
  const googleToken = "a".repeat(64);
  const googleSubscription = (await db.query<{ id: string }>(`insert into private.subscriptions
    (user_id,provider,provider_customer_id,provider_subscription_id,plan,offer_code,billing_period,status,current_period_start,current_period_end)
    values($1,'google_play',$2,$3,'premium','premium_monthly','monthly','active',now(),now()+interval '1 day') returning id`,
    [user, user, googleToken])).rows[0].id;
  const paddleSubscription = (await db.query<{ id: string }>(`insert into private.subscriptions
    (user_id,provider,provider_customer_id,provider_subscription_id,provider_environment,
      provider_product_id,provider_price_id,plan,offer_code,billing_period,status,current_period_start,current_period_end)
    values($1,'paddle','ctm_aaaaaaaaaaaaaaaaaaaaaaaaaa','sub_bbbbbbbbbbbbbbbbbbbbbbbbbb','sandbox',
      'pro_cccccccccccccccccccccccccc','pri_dddddddddddddddddddddddddd',
      'premium','premium_monthly','monthly','active',now(),now()+interval '1 day') returning id`,
    [user])).rows[0].id;
  const lemonActive = (await db.query<{ id: string }>(`insert into private.subscriptions
    (user_id,provider,provider_customer_id,provider_subscription_id,plan,offer_code,billing_period,status,current_period_start,current_period_end)
    values($1,'lemonsqueezy','lemon-customer-1','2587096','premium','premium_monthly','monthly','active',now(),now()+interval '1 day') returning id`,
    [user])).rows[0].id;
  const lemonCanceled = (await db.query<{ id: string }>(`insert into private.subscriptions
    (user_id,provider,provider_customer_id,provider_subscription_id,plan,offer_code,billing_period,status,current_period_start,current_period_end,cancel_at_period_end)
    values($1,'lemonsqueezy','lemon-customer-2','2619082','premium','premium_monthly','monthly','canceled',now(),now()+interval '1 day',true) returning id`,
    [user])).rows[0].id;
  const lemonLifetime = (await db.query<{ id: string }>(`insert into private.purchases
    (user_id,provider,provider_customer_id,provider_order_id,offer_code,status,purchased_at,provider_updated_at,created_at,updated_at)
    values($1,'lemonsqueezy','lemon-customer-1','9795341','premium_lifetime','paid',
      '2025-01-02T03:04:05Z','2025-01-02T03:04:05Z','2025-01-02T03:04:05Z','2025-01-02T03:04:05Z') returning id`,
    [user])).rows[0].id;
  const googleTokenRow = await db.query(`insert into private.google_play_purchase_tokens
    (token_hash,token_ciphertext,user_id,subscription_id,package_name,product_id,base_plan_id,status,
      current_period_start,current_period_end,acknowledged,last_verified_at,provider_updated_at)
    values($1,'sealed-test-token',$2,$3,'app.autumnreader.reader','autumn_pro','monthly','active',
      now(),now()+interval '1 day',true,'2025-02-03T04:05:06Z','2025-02-03T04:05:06Z')`,
    [googleToken, user, googleSubscription]);
  void googleTokenRow;
  await db.query(`insert into private.access_grants(user_id,tier_code,source_type,status,valid_from,created_at,updated_at)
    values($1,'premium','manual','active',now(),'2024-01-02T03:04:05Z','2024-01-02T03:04:05Z'),
          ($1,'premium','manual','active',now(),'2024-02-03T04:05:06Z','2024-02-03T04:05:06Z')`, [user]);
  return { user, googleSubscription, paddleSubscription, lemonActive, lemonCanceled, lemonLifetime };
}

async function functionSecurity(db: PGlite, name: string) {
  return (await db.query<{
    security_definer: boolean;
    empty_search_path: boolean;
    public_execute: boolean;
    anon_execute: boolean;
    authenticated_execute: boolean;
    service_role_execute: boolean;
  }>(`select p.prosecdef as security_definer,
        coalesce(p.proconfig,array[]::text[]) @> array['search_path=""']::text[] as empty_search_path,
        has_function_privilege('public',$1,'EXECUTE') as public_execute,
        has_function_privilege('anon',$1,'EXECUTE') as anon_execute,
        has_function_privilege('authenticated',$1,'EXECUTE') as authenticated_execute,
        has_function_privilege('service_role',$1,'EXECUTE') as service_role_execute
      from pg_proc p where p.oid=$1::regprocedure`, [name])).rows[0];
}

async function tableSecurity(db: PGlite) {
  return (await db.query<{ table_name: string; rls: boolean; public_privileges: boolean[]; anon_privileges: boolean[]; auth_privileges: boolean[]; service_select: boolean }>(`
    select relname as table_name,relrowsecurity as rls,
      array[has_table_privilege('public',oid,'SELECT'),has_table_privilege('public',oid,'INSERT'),
            has_table_privilege('public',oid,'UPDATE'),has_table_privilege('public',oid,'DELETE')] public_privileges,
      array[has_table_privilege('anon',oid,'SELECT'),has_table_privilege('anon',oid,'INSERT'),
            has_table_privilege('anon',oid,'UPDATE'),has_table_privilege('anon',oid,'DELETE')] anon_privileges,
      array[has_table_privilege('authenticated',oid,'SELECT'),has_table_privilege('authenticated',oid,'INSERT'),
            has_table_privilege('authenticated',oid,'UPDATE'),has_table_privilege('authenticated',oid,'DELETE')] auth_privileges,
      has_table_privilege('service_role',oid,'SELECT') service_select
    from pg_class where oid in (
      'private.access_tiers'::regclass,'private.commercial_offers'::regclass,
      'private.plan_catalog'::regclass,'private.subscriptions'::regclass,
      'private.purchases'::regclass,'private.access_grants'::regclass
    ) order by relname`)).rows;
}

test("initial Google/Paddle migrations converge in either order, then the shared contract fixes one catalog", async () => {
  const results: string[] = [];
  for (const order of [["google", "paddle"], ["paddle", "google"], ["google"], ["paddle"]] as ("google" | "paddle")[][]) {
    const db = await coreDb({ order, staging: true });
    const rows = await planCatalog(db);
    expect(rows.map((p) => p.code)).toEqual(["free", "premium"]);
    expect(rows[0]).toMatchObject({ monthly_usd_cents: 0, annual_usd_cents: null, lifetime_usd_cents: null, cloud_bytes: 500000000, max_devices: 2 });
    expect(rows[1]).toMatchObject({ monthly_usd_cents: 399, annual_usd_cents: 3499, lifetime_usd_cents: null, cloud_bytes: 10000000000, max_devices: null });
    results.push(JSON.stringify(rows));
    await db.close();
  }
  expect(new Set(results).size).toBe(1);
}, 90000);

test("a provider update applied after the common contract cannot replace the catalog", async () => {
  const db = await coreDb({ order: ["paddle", "google"], staging: true });
  const before = await planCatalog(db);
  const beforeDef = await db.query<{ definition: string }>(
    "select pg_get_functiondef('public.plan_catalog()'::regprocedure) definition",
  );

  for (const name of providerFollowUps) await db.exec(readMigration(name));

  expect(await planCatalog(db)).toEqual(before);
  expect((await db.query<{ definition: string }>(
    "select pg_get_functiondef('public.plan_catalog()'::regprocedure) definition",
  )).rows).toEqual(beforeDef.rows);
  await db.close();
}, 90000);

test("future migration source is guarded against redefining the common public catalog", () => {
  const later = readdirSync(migrationDir).filter((name) =>
    /^\d{12}_.*\.sql$/.test(name) && name.slice(0, 12) > contractVersion
  );
  const redefinitions = later.filter((name) =>
    /create\s+or\s+replace\s+function\s+public\.plan_catalog\s*\(/i.test(readMigration(name))
  );
  expect(redefinitions).toEqual([]);
});

test("contract preserves actual linked provider grants and their historical data", async () => {
  const db = await coreDb({ order: ["google", "paddle"], staging: false, applyContract: false });
  const identities = await seedRealProviderRights(db);
  const before = await rowsForUser(db, identities.user);
  await installContract(db);
  const after = await rowsForUser(db, identities.user);
  expect(after).toEqual(before);
  expect((await db.query<{ count: number }>(`select count(*)::int count from private.access_grants
    where user_id=$1 and status='active'`, [identities.user])).rows[0].count).toBe(7);
  expect((await db.query<{ code: string }>("select private.effective_access_tier($1) code", [identities.user])).rows[0].code).toBe("premium");
  expect((await db.query<{ available: boolean }>("select available from private.commercial_offers where code='premium_lifetime'")).rows[0].available).toBe(false);

  await db.query("update private.subscriptions set status='expired',current_period_end=now()-interval '1 second' where id=$1", [identities.googleSubscription]);
  expect((await db.query<{ status: string }>("select status from private.access_grants where subscription_id=$1", [identities.googleSubscription])).rows[0].status).toBe("expired");
  expect((await db.query<{ status: string }>("select status from private.access_grants where subscription_id=$1", [identities.paddleSubscription])).rows[0].status).toBe("active");
  expect((await db.query<{ code: string }>("select private.effective_access_tier($1) code", [identities.user])).rows[0].code).toBe("premium");

  await db.query("update private.subscriptions set status='expired',current_period_end=now()-interval '1 second' where id=$1", [identities.paddleSubscription]);
  expect((await db.query<{ status: string }>("select status from private.access_grants where subscription_id=$1", [identities.lemonActive])).rows[0].status).toBe("active");
  expect((await db.query<{ status: string }>("select status from private.access_grants where subscription_id=$1", [identities.lemonCanceled])).rows[0].status).toBe("active");
  expect((await db.query<{ code: string }>("select private.effective_access_tier($1) code", [identities.user])).rows[0].code).toBe("premium");

  await db.query("update private.purchases set status='refunded' where id=$1", [identities.lemonLifetime]);
  expect((await db.query<{ status: string }>("select status from private.access_grants where purchase_id=$1", [identities.lemonLifetime])).rows[0].status).toBe("revoked");
  await db.query("update private.subscriptions set status='expired',current_period_end=now()-interval '1 second' where id in ($1,$2)", [identities.lemonActive, identities.lemonCanceled]);
  expect((await db.query<{ code: string }>("select private.effective_access_tier($1) code", [identities.user])).rows[0].code).toBe("premium");
  const manual = await db.query<{ id: string }>(`select id from private.access_grants
    where user_id=$1 and source_type='manual' order by created_at`, [identities.user]);
  await db.query("update private.access_grants set status='revoked' where id=$1", [manual.rows[0].id]);
  expect((await db.query<{ code: string }>("select private.effective_access_tier($1) code", [identities.user])).rows[0].code).toBe("premium");
  await db.query("update private.access_grants set status='revoked' where id=$1", [manual.rows[1].id]);
  expect((await db.query<{ code: string }>("select private.effective_access_tier($1) code", [identities.user])).rows[0].code).toBe("free");
  await db.close();
}, 90000);

test("future, expired-by-date, and manually revoked grants do not confer Premium", async () => {
  const db = await coreDb({ order: ["google", "paddle"], staging: true });
  const user = randomUUID();
  await db.query("insert into auth.users(id) values($1)", [user]);
  const future = (await db.query<{ id: string }>(`insert into private.access_grants
    (user_id,tier_code,source_type,status,valid_from) values($1,'premium','manual','active',now()+interval '1 hour') returning id`, [user])).rows[0].id;
  await db.query(`insert into private.access_grants(user_id,tier_code,source_type,status,valid_from,valid_until)
    values($1,'premium','manual','active',now()-interval '2 days',now()-interval '1 day'),
          ($1,'premium','manual','revoked',now()-interval '1 day',null)`, [user]);
  expect((await db.query<{ code: string }>("select private.effective_access_tier($1) code", [user])).rows[0].code).toBe("free");
  await db.query("update private.access_grants set valid_from=now()-interval '1 second' where id=$1", [future]);
  expect((await db.query<{ code: string }>("select private.effective_access_tier($1) code", [user])).rows[0].code).toBe("premium");
  await db.query("update private.access_grants set status='revoked' where id=$1", [future]);
  expect((await db.query<{ code: string }>("select private.effective_access_tier($1) code", [user])).rows[0].code).toBe("free");
  await db.close();
});

test("production and staging TTS/translation benefits remain unchanged", async () => {
  for (const staging of [false, true]) {
    const db = await coreDb({ order: ["google", "paddle"], staging, applyContract: false });
    const before = await db.query<{ code: string; cloud_tts: number; translation: number; themes: boolean }>(`
      select code,cloud_tts_monthly_characters cloud_tts,translation_monthly_characters translation,advanced_themes themes
      from private.access_tiers order by code`);
    await installContract(db);
    const after = await db.query<{ code: string; cloud_tts: number; translation: number; themes: boolean }>(`
      select code,cloud_tts_monthly_characters cloud_tts,translation_monthly_characters translation,advanced_themes themes
      from private.access_tiers order by code`);
    expect(after.rows).toEqual(before.rows);
    expect(Number(after.rows.find((row) => row.code === "premium")?.cloud_tts)).toBe(staging ? 0 : 25000);
    const quotasBefore = await db.query("select * from private.service_quota_config order by service");
    await installContract(db);
    expect((await db.query("select * from private.service_quota_config order by service")).rows).toEqual(quotasBefore.rows);
    await db.close();
  }
}, 90000);

test("reference prices are correct; a second run preserves timestamps and provider records", async () => {
  const db = await coreDb({ order: ["google", "paddle"], staging: true, applyContract: false });
  const identities = await seedRealProviderRights(db);
  await installContract(db);
  const historicRows = await rowsForUser(db, identities.user);
  const tableState = await db.query(`
    select 'offer:'||code key,to_jsonb(o) value from private.commercial_offers o
      where code in ('premium_monthly','premium_annual','premium_lifetime')
    union all
    select 'tier:'||code,to_jsonb(t) from private.access_tiers t where code in ('free','premium')
    union all
    select 'legacy:'||code,to_jsonb(p) from private.plan_catalog p where code in ('free','premium')
    order by key`);
  const priceRows = await db.query<{ code: string; price: number; available: boolean }>(`
    select code,price_usd_cents price,available from private.commercial_offers
    where code in ('premium_monthly','premium_annual','premium_lifetime') order by code`);
  expect(priceRows.rows).toEqual([
    { code: "premium_annual", price: 3499, available: true },
    { code: "premium_lifetime", price: 11999, available: false },
    { code: "premium_monthly", price: 399, available: true },
  ]);
  const catalog = await planCatalog(db);
  expect(catalog[1]).toMatchObject({ monthly_usd_cents: 399, annual_usd_cents: 3499, lifetime_usd_cents: null });
  await installContract(db);
  expect((await db.query("select 'offer:'||code key,to_jsonb(o) value from private.commercial_offers o where code in ('premium_monthly','premium_annual','premium_lifetime') union all select 'tier:'||code,to_jsonb(t) from private.access_tiers t where code in ('free','premium') union all select 'legacy:'||code,to_jsonb(p) from private.plan_catalog p where code in ('free','premium') order by key")).rows).toEqual(tableState.rows);
  expect(await rowsForUser(db, identities.user)).toEqual(historicRows);
  await db.close();
});

test("functions and private tables retain the security contract", async () => {
  const db = await coreDb({ order: ["google", "paddle"], staging: true });
  for (const name of [
    "private.effective_access_tier(uuid)",
    "private.effective_plan_code(uuid)",
    "private.user_entitlements(uuid)",
  ]) {
    expect(await functionSecurity(db, name)).toEqual({
      security_definer: true, empty_search_path: true,
      public_execute: false, anon_execute: false,
      authenticated_execute: false, service_role_execute: false,
    });
  }
  expect(await functionSecurity(db, "public.plan_catalog()")).toEqual({
    security_definer: true, empty_search_path: true,
    public_execute: false, anon_execute: false,
    authenticated_execute: true, service_role_execute: false,
  });
  const tables = await tableSecurity(db);
  expect(tables).toHaveLength(6);
  for (const table of tables) {
    expect(table.rls, table.table_name).toBe(true);
    expect(table.public_privileges, table.table_name).toEqual([false, false, false, false]);
    expect(table.anon_privileges, table.table_name).toEqual([false, false, false, false]);
    expect(table.auth_privileges, table.table_name).toEqual([false, false, false, false]);
    expect(table.service_select, table.table_name).toBe(true);
  }
  await db.close();
});

test("a failure before commit rolls back tier, catalog, and offer changes", async () => {
  const db = await coreDb({ order: ["google"], staging: true, applyContract: false });
  await db.exec(`update private.access_tiers set cloud_bytes=123 where code='free';
    update private.commercial_offers set available=false where code='premium_monthly';`);
  const broken = readMigration(contractName).replace(/commit;\s*$/i, "select 1/0;");
  await expect(db.exec(broken)).rejects.toThrow();
  await db.exec("rollback");
  expect((await db.query<{ bytes: number }>("select cloud_bytes bytes from private.access_tiers where code='free'")).rows[0].bytes).toBe(123);
  expect((await db.query<{ available: boolean }>("select available from private.commercial_offers where code='premium_monthly'")).rows[0].available).toBe(false);
  expect((await planCatalog(db)).map((row) => row.code)).toContain("premium");
  await db.close();
});
