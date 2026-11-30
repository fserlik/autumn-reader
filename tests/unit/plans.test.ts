import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, afterAll, expect, test } from "vitest";

const db = new PGlite();
const a = randomUUID();
const b = randomUUID();
const legacyStoreUser = randomUUID();
const migration = (name: string) => readFileSync(`supabase/migrations/${name}`, "utf8");
beforeAll(async () => {
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key,raw_user_meta_data jsonb default '{}');
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create function auth.jwt() returns jsonb language sql stable as $$select nullif(current_setting('request.jwt.claims',true),'')::jsonb$$;
    grant usage on schema auth to anon,authenticated;
    grant execute on function auth.uid(),auth.jwt() to anon,authenticated;`);
  for (const name of [
    "202609280001_cloud_schema.sql","202609280002_storage_backend.sql","202609280003_sync.sql",
    "202609280004_activity.sql","202609280005_signup_username.sql","202609280006_cloud_limits.sql",
  ]) { try { await db.exec(migration(name)); } catch (error) { throw new Error(`Migration ${name}: ${JSON.stringify(error, Object.getOwnPropertyNames(error as object))}`); } }
  await db.exec(`create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,unique(bucket_id,name));
    alter table storage.objects enable row level security;
    grant usage on schema storage to anon,authenticated;
    grant select on storage.objects to anon;
    grant select,insert,update,delete on storage.objects to authenticated;`);
  for (const name of [
    "202609280007_profile_avatars.sql","202609290008_library_folders.sql",
    "202609290009_translation_limits.sql","202609290010_review_catalog.sql",
    "202609290011_folder_note_colors.sql","202609300001_private_book_metadata.sql",
    "202609300002_upload_quota_retries.sql","202609300003_cloud_storage_management.sql",
    "202610010001_cloud_book_identities.sql","202610010002_profile_banner.sql",
    "202610020001_account_plans.sql","202610020002_device_revocation.sql",
    "202610030001_microsoft_store_subscriptions.sql",
  ]) { try { await db.exec(migration(name)); } catch (error) { throw new Error(`Migration ${name}: ${JSON.stringify(error, Object.getOwnPropertyNames(error as object))}`); } }
  await db.query("insert into auth.users(id) values($1)",[legacyStoreUser]);
  await db.query(`insert into private.account_subscriptions(
    user_id,plan_code,status,billing_cycle,provider,external_subscription_id,expires_at
  ) values($1,'pro','active','annual','microsoft_store','legacy-store-sub',now()+interval '1 year')`,[legacyStoreUser]);
  try { await db.exec(migration("202610040001_provider_agnostic_billing.sql")); }
  catch (error) { throw new Error(`Migration 202610040001_provider_agnostic_billing.sql: ${JSON.stringify(error, Object.getOwnPropertyNames(error as object))}`); }
  try { await db.exec(migration(readdirSync("supabase/migrations").find(name => name.startsWith("202610060001_") && name.endsWith(".sql"))!)); }
  catch (error) { throw new Error(`Legacy billing schema migration: ${JSON.stringify(error, Object.getOwnPropertyNames(error as object))}`); }
  try { await db.exec(migration("202610100001_premium_ai_speech.sql")); }
  catch (error) { throw new Error(`Migration 202610100001_premium_ai_speech.sql: ${JSON.stringify(error, Object.getOwnPropertyNames(error as object))}`); }
  try { await db.exec(migration("202610130001_reduce_paid_plan_storage.sql")); }
  catch (error) { throw new Error(`Migration 202610130001_reduce_paid_plan_storage.sql: ${JSON.stringify(error, Object.getOwnPropertyNames(error as object))}`); }
  for (const name of [
    "202610180001_premium_entitlements.sql",
    "202610180002_service_quotas.sql",
    "202610180003_provider_controls_billing_audit_and_r2_gc.sql",
    "202611180001_cloud_storage_tiers_and_local_tts.sql",
  ]) {
    try { await db.exec(migration(name)); }
    catch (error) { throw new Error(`Migration ${name}: ${JSON.stringify(error, Object.getOwnPropertyNames(error as object))}`); }
  }
  try { await db.exec(migration("202611260001_paddle_billing.sql")); }
  catch (error) { throw new Error(`Paddle billing migration: ${JSON.stringify(error, Object.getOwnPropertyNames(error as object))}`); }
  try { await db.exec(migration("202611260003_paddle_reconciliation_budget.sql")); }
  catch (error) { throw new Error(`Paddle reconciliation migration: ${JSON.stringify(error, Object.getOwnPropertyNames(error as object))}`); }
  await db.query("insert into auth.users(id) values($1),($2)",[a,b]);
}, 40000);
afterAll(async () => db.close());

async function asUser<T>(owner: string, fn: () => Promise<T>, session = randomUUID()): Promise<T> {
  await db.exec("set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[owner]);
  await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:owner,session_id:session})]);
  try { return await fn(); }
  finally { await db.exec("reset role"); }
}
async function addBooks(owner: string, count: number, bytes: number): Promise<void> {
  const tag = `plan_${randomUUID().replaceAll("-","")}_`;
  await db.query("insert into public.books(title,format) select $1||n,'pdf' from generate_series(1,$2::integer) n",[tag,count]);
  await db.query(`insert into private.book_files(book_id,file_hash,format,file_size,r2_key)
    select id,lpad(replace(id::text,'-',''),64,'0'),'pdf',$2::bigint,
      'books/'||lpad(replace(id::text,'-',''),64,'0')||'.pdf' from public.books where title like $1||'%'`,[tag,bytes]);
  await db.query(`insert into public.user_books(user_id,book_id)
    select $2::uuid,id from public.books where title like $1||'%'`,[tag,owner]);
}
const hash = (n: number) => `a${n.toString(16).padStart(63,"0")}`;
async function prepare(owner: string, number: number, bytes: number) {
  return (await db.query<{value:{id:string}}>("select public.reserve_book_upload($1,$2,'pdf',$3,'Plan test','') as value",[owner,hash(number),bytes])).rows[0].value;
}

test("public catalog exposes only Free and Premium while historical rows remain internal", async () => {
  await addBooks(a,55,100);
  const tiers=(await db.query<{code:string;cloud_bytes:number;cloud_tts_monthly_characters:number}>(
    "select code,cloud_bytes,cloud_tts_monthly_characters from private.access_tiers order by code")).rows;
  expect(tiers.map(tier=>[tier.code,Number(tier.cloud_bytes),tier.cloud_tts_monthly_characters])).toEqual([
    ["free",500000000,0],["premium",10000000000,0],
  ]);
  const catalog=(await db.query<{code:string;cloud_bytes:number;max_devices:number|null}>("select code,cloud_bytes,max_devices from private.plan_catalog order by cloud_bytes")).rows;
  expect(catalog.map(p=>[p.code,Number(p.cloud_bytes),p.max_devices])).toEqual([
    ["free",500000000,2],["plus",10000000000,null],["pro",10000000000,null],["premium",10000000000,null],
  ]);
  expect((await db.query<{count:number}>("select count(*)::integer as count from public.user_books where user_id=$1 and deleted_at is null",[a])).rows[0].count).toBe(55);
  await asUser(a,async()=>{
    const device=randomUUID(); await db.query("select public.register_device($1,$2,'web','Catalog test')",[device,device]);
    const publicCatalog=(await db.query<{value:Array<{code:string;lifetime_usd_cents:number|null}>}>("select public.plan_catalog() as value")).rows[0].value;
    expect(publicCatalog.map(plan=>plan.code)).toEqual(["free","premium"]);
    expect(publicCatalog[1].lifetime_usd_cents).toBe(null);
    const usage=(await db.query<{value:Record<string,number|string>}>("select public.library_quota() as value")).rows[0].value;
    expect(usage).toMatchObject({used_books:55,used_bytes:5500,max_bytes:500000000,plan:"free"});
    expect(usage).not.toHaveProperty("max_books");
    const entitlements=(await db.query<{value:Record<string,unknown>}>("select public.get_user_entitlements() as value")).rows[0].value;
    expect(entitlements).toMatchObject({plan:"free",cloudStorageBytes:500000000,maxDevices:2,sync:true,offline:true,notesAndHighlights:true});
    await expect(db.exec("update private.subscriptions set plan='pro'")).rejects.toThrow();
  });
});

test("Free reserves by bytes only; valid pending bytes count, expired bytes do not",async()=>{
  const owner=randomUUID(); await db.query("insert into auth.users(id) values($1)",[owner]);
  await addBooks(owner,23,20_000_000);
  const first=await prepare(owner,2001,30_000_000);
  await expect(prepare(owner,2002,30_000_000)).rejects.toThrow("storage_limit");
  await db.query("update private.upload_intents set expires_at=now()-interval '1 minute' where id=$1",[first.id]);
  await prepare(owner,2002,30_000_000);
});

test("Premium accepts reservations up to exactly 10 GB and rejects the next byte",async()=>{
  const owner=randomUUID(); await db.query("insert into auth.users(id) values($1)",[owner]);
  await db.query("insert into private.subscriptions(user_id,provider,plan,status) values($1,'manual','plus','active')",[owner]);
  const session=randomUUID();
  await asUser(owner,async()=>db.query("select public.register_device($1,$2,'windows','Quota test')",[randomUUID(),randomUUID()]),session);
  // Production caps a cloud book at 32 MiB per file, so model the near-limit
  // account using valid existing rows rather than bypassing that constraint.
  const usedBytes=298*32*1024*1024;
  const finalReservation=10_000_000_000-usedBytes;
  await addBooks(owner,298,32*1024*1024);
  await prepare(owner,2101,finalReservation);
  await expect(prepare(owner,2102,1)).rejects.toThrow("storage_limit");
  const usage=await asUser(owner,async()=>(await db.query<{usage:{used_bytes:number;reserved_bytes:number;max_bytes:number}}>("select public.library_quota() as usage")).rows[0].usage,session);
  expect(usage).toMatchObject({used_bytes:usedBytes,reserved_bytes:finalReservation,max_bytes:10_000_000_000});
});

test("concurrent Free reservations serialize against the 500 MB tier limit",async()=>{
  const owner=randomUUID(); await db.query("insert into auth.users(id) values($1)",[owner]);
  const usedBytes=14*32*1024*1024;
  await addBooks(owner,14,32*1024*1024);
  const outcomes=await Promise.allSettled([prepare(owner,2201,20_000_000),prepare(owner,2202,20_000_000)]);
  expect(outcomes.filter(result=>result.status==="fulfilled")).toHaveLength(1);
  expect(outcomes.filter(result=>result.status==="rejected")).toHaveLength(1);
  const pending=(await db.query<{count:number;bytes:number}>(
    "select count(*)::integer as count,coalesce(sum(file_size),0)::bigint as bytes from private.upload_intents where user_id=$1 and completed_at is null and expires_at>now()",
    [owner],
  )).rows[0];
  expect(pending).toMatchObject({count:1,bytes:20_000_000});
  expect(usedBytes+Number(pending.bytes)).toBeLessThanOrEqual(500_000_000);
});

test("downgrade preserves existing over-quota books and downloads but blocks new cloud uploads",async()=>{
  const owner=randomUUID(); await db.query("insert into auth.users(id) values($1)",[owner]);
  await db.query("insert into private.subscriptions(user_id,provider,plan,status) values($1,'manual','plus','active')",[owner]);
  await addBooks(owner,34,32*1024*1024);
  const existing=(await db.query<{book_id:string}>("select book_id from public.user_books where user_id=$1 limit 1",[owner])).rows[0].book_id;
  await db.query("update private.subscriptions set status='expired',current_period_end=now()-interval '1 day' where user_id=$1",[owner]);
  await expect(prepare(owner,3001,100)).rejects.toThrow("storage_limit");
  expect((await db.query<{value:{file_size:number}}>("select public.authorize_book_download($1,$2) as value",[owner,existing])).rows[0].value.file_size).toBe(32*1024*1024);
  expect((await db.query<{count:number}>("select count(*)::integer as count from public.user_books where user_id=$1 and deleted_at is null",[owner])).rows[0].count).toBe(34);
});

test("Free allows two registered devices, denies a third, and a legacy paid right maps to unlimited Premium",async()=>{
  const first=randomUUID(),second=randomUUID(),third=randomUUID();
  await asUser(b,async()=>{
    const register=async(id:string,secret=id)=>(await db.query<{value:{allowed:boolean;active_devices:number}}>("select public.register_device($1,$2,'android','Test device') as value",[id,secret])).rows[0].value;
    expect((await register(first)).allowed).toBe(true);
    await expect(register(first,randomUUID())).rejects.toThrow("device_mismatch");
    expect((await register(second)).allowed).toBe(true);
    expect((await register(third)).allowed).toBe(false);
    expect((await db.query<{value:unknown[]}>("select public.account_devices() as value")).rows[0].value).toHaveLength(2);
    expect((await register(third)).allowed).toBe(false);
  });
  await db.query("insert into private.subscriptions(user_id,provider,plan,status) values($1,'manual','plus','active')",[b]);
  await asUser(b,async()=>{
    for(let n=0;n<4;n++) expect((await db.query<{value:{allowed:boolean}}>("select public.register_device($1,$2,'web','Browser') as value",[randomUUID(),randomUUID()])).rows[0].value.allowed).toBe(true);
  });
});
test("cloud library RLS stays private until the signed-in installation registers",async()=>{
  await asUser(a,async()=>{
    const count=async()=>(await db.query<{count:number}>("select count(*)::integer as count from public.user_books where user_id=$1",[a])).rows[0].count;
    expect(await count()).toBe(0);
    const id=randomUUID(),secret=randomUUID();
    await db.query("select public.register_device($1,$2,'windows','Reader PC')",[id,secret]);
    expect(await count()).toBe(55);
    expect((await db.query("select * from public.cloud_book_identities()")).rows).toHaveLength(55);
    expect((await db.query("select * from public.cloud_storage_books(0,5,'recent')")).rows).toHaveLength(5);
    expect((await db.query<{value:unknown[]}>("select public.sync_changes('[]'::jsonb) as value")).rows[0].value).toEqual([]);
    await db.query("select public.remove_account_device($1)",[id]);
    expect(await count()).toBe(0);
    await expect(db.query("select * from private.subscriptions")).rejects.toThrow();
  });
});

test("subscription state falls back to Free after expiration and maps valid legacy plans to Premium",async()=>{
  const owner=randomUUID(); await db.query("insert into auth.users(id) values($1)",[owner]);
  await db.query("insert into private.subscriptions(user_id,provider,plan,status) values($1,'manual','pro','active')",[owner]);
  const effective=async()=> (await db.query<{code:string}>("select private.effective_plan_code($1) as code",[owner])).rows[0].code;
  expect(await effective()).toBe("premium");
  await db.query("update private.subscriptions set status='canceled',current_period_end=now()+interval '1 day' where user_id=$1",[owner]);
  expect(await effective()).toBe("premium");
  await db.query("update private.subscriptions set current_period_end=now()-interval '1 day' where user_id=$1",[owner]);
  expect(await effective()).toBe("free");
  await db.query("update private.subscriptions set status='past_due',grace_until=now()+interval '1 day' where user_id=$1",[owner]);
  expect(await effective()).toBe("premium");
  await db.query("update private.subscriptions set grace_until=now()-interval '1 day' where user_id=$1",[owner]);
  expect(await effective()).toBe("free");
});
test("paid-to-Free downgrade pauses cloud access above two devices until the user chooses one to remove",async()=>{
  const owner=randomUUID(),ids=[randomUUID(),randomUUID(),randomUUID()];
  await db.query("insert into auth.users(id) values($1)",[owner]);
  await db.query("insert into private.subscriptions(user_id,provider,plan,status) values($1,'manual','plus','active')",[owner]);
  await asUser(owner,async()=>{
    for(const id of ids) expect((await db.query<{value:{allowed:boolean}}>(
      "select public.register_device($1,$2,'android','Test') as value",[id,id])).rows[0].value.allowed).toBe(true);
    expect((await db.query<{allowed:boolean}>("select public.device_session_allowed() as allowed")).rows[0].allowed).toBe(true);
    await db.exec("reset role");
    await db.query("update private.subscriptions set status='expired' where user_id=$1",[owner]);
    await db.exec("set role authenticated");
    expect((await db.query<{allowed:boolean}>("select public.device_session_allowed() as allowed")).rows[0].allowed).toBe(false);
    expect((await db.query<{value:{allowed:boolean}}>(
      "select public.register_device($1,$2,'android','Test') as value",[ids[0],ids[0]])).rows[0].value.allowed).toBe(false);
    expect((await db.query<{value:unknown[]}>("select public.account_devices() as value")).rows[0].value).toHaveLength(3);
    await db.query("select public.remove_account_device($1)",[ids[2]]);
    expect((await db.query<{allowed:boolean}>("select public.device_session_allowed() as allowed")).rows[0].allowed).toBe(false);
  });
  await asUser(owner,async()=>{
    expect((await db.query<{value:{allowed:boolean} }>(
      "select public.register_device($1,$2,'android','Test') as value",[ids[0],ids[0]])).rows[0].value.allowed).toBe(true);
    expect((await db.query<{allowed:boolean}>("select public.device_session_allowed() as allowed")).rows[0].allowed).toBe(true);
  });
});

test("valid Microsoft Store records map to Premium without changing their economics",async()=>{
  const owner=randomUUID(); await db.query("insert into auth.users(id) values($1)",[owner]);
  await db.query(`insert into private.subscriptions(
    user_id,provider,provider_customer_id,provider_subscription_id,plan,status,billing_period,current_period_end
  ) values($1,'microsoft_store','legacy-customer','legacy-subscription','pro','active','annual',now()+interval '1 year')`,[owner]);
  expect((await db.query<{code:string}>("select private.effective_plan_code($1) as code",[owner])).rows[0].code).toBe("premium");
});

test("migration preserves an archived valid Microsoft Store right as Premium",async()=>{
  expect((await db.query<{count:number}>("select count(*)::integer as count from private.legacy_billing_records where user_id=$1",[legacyStoreUser])).rows[0].count).toBe(1);
  expect((await db.query<{count:number}>("select count(*)::integer as count from private.subscriptions where user_id=$1",[legacyStoreUser])).rows[0].count).toBe(0);
  expect((await db.query<{code:string}>("select private.effective_plan_code($1) as code",[legacyStoreUser])).rows[0].code).toBe("premium");
});

test("authenticated clients cannot mutate subscription state",async()=>{
  const owner=randomUUID(); await db.query("insert into auth.users(id) values($1)",[owner]);
  await asUser(owner,async()=>{
    await expect(db.query("insert into private.subscriptions(user_id,provider,plan,status) values($1,'manual','pro','active')",[owner])).rejects.toThrow();
    await expect(db.query("update private.subscriptions set status='active'")).rejects.toThrow();
  });
});

test("DeepL enforces Free quota atomically against fresh provider and lifetime ceilings",async()=>{
  const owner=randomUUID(); await db.query("insert into auth.users(id) values($1)",[owner]);
  await db.exec("set role service_role");
  try {
    await db.query("select public.record_deepl_provider_usage(0,500000,null,null,now())");
    const id=(await db.query<{value:string}>(
      "select public.reserve_deepl_translation($1,1000,$2,250000,1000000,0) value",
      [owner,"2".repeat(64)])).rows[0].value;
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    const usage=(await db.query<{value:{plan:string;includedCharacters:number;usedCharacters:number;remainingCharacters:number;providerUsageVerified:boolean}}>(
      "select public.translation_usage_for_user($1) value",[owner])).rows[0].value;
    expect(usage).toMatchObject({plan:"free",includedCharacters:2000,usedCharacters:1000,remainingCharacters:1000,providerUsageVerified:true});
    await expect(db.query(
      "select public.reserve_deepl_translation($1,1001,$2,250000,1000000,0)",
      [owner,"3".repeat(64)])).rejects.toThrow("translation_quota");
    expect((await db.query<{enabled:boolean}>("select tier_limits_enabled enabled from private.service_quota_config where service='deepl'")).rows[0].enabled).toBe(true);
    expect((await db.query<{value:boolean}>(
      "select public.finalize_deepl_translation($1,$2,'succeeded',null,'trace-1') value",
      [owner,id])).rows[0].value).toBe(true);
  } finally { await db.exec("reset role"); }
  await asUser(owner,async()=>{
    await expect(db.query("update private.service_quota_config set tier_limits_enabled=true where service='deepl'")).rejects.toThrow();
  });
});

test("DeepL blocks conservatively when provider usage is stale or lifetime capacity is exhausted",async()=>{
  const owner=randomUUID(); await db.query("insert into auth.users(id) values($1)",[owner]);
  await db.exec("set role service_role");
  try {
    await db.query("select public.record_deepl_provider_usage(499999,500000,null,null,now())");
    const providerBlocked=(await db.query<{value:string}>(
      "select public.reserve_deepl_translation($1,2,$2,250000,1000000,0) value",
      [owner,"4".repeat(64)])).rows[0].value;
    expect(providerBlocked).toBe("quota_exceeded");
    await db.query("select public.record_deepl_provider_usage(0,500000,null,null,now())");
    const lifetimeBlocked=(await db.query<{value:string}>(
      "select public.reserve_deepl_translation($1,2,$2,250000,1000000,999999) value",
      [owner,"5".repeat(64)])).rows[0].value;
    expect(lifetimeBlocked).toBe("quota_exceeded");
    await db.query("update private.provider_usage_snapshots set fetched_at=now()-interval '16 minutes' where service='deepl'");
    await expect(db.query(
      "select public.reserve_deepl_translation($1,1,$2,250000,1000000,0)",
      [owner,"6".repeat(64)])).rejects.toThrow("provider_usage_unverified");
    expect((await db.query<{count:number}>(
      "select count(*)::integer count from private.service_consumption_alerts where service='deepl' and threshold=100"
    )).rows[0].count).toBeGreaterThanOrEqual(2);
  } finally { await db.exec("reset role"); }
});

test("R2 orphan collection remains a dry run and excludes active references",async()=>{
  const owner=randomUUID(); await db.query("insert into auth.users(id) values($1)",[owner]);
  await addBooks(owner,2,321);
  const books=(await db.query<{book_id:string}>("select book_id from public.user_books where user_id=$1 order by book_id",[owner])).rows;
  await db.query("update public.user_books set deleted_at=now() where user_id=$1 and book_id=$2",[owner,books[0].book_id]);
  await db.exec("set role service_role");
  try {
    const preview=(await db.query<{value:{dryRun:boolean;physicalDeletes:number;items:Array<{bookId:string}>}}>(
      "select public.preview_r2_orphan_collection(500) value"
    )).rows[0].value;
    expect(preview.dryRun).toBe(true);
    expect(preview.physicalDeletes).toBe(0);
    expect(preview.items.some(item=>item.bookId===books[0].book_id)).toBe(true);
    expect(preview.items.some(item=>item.bookId===books[1].book_id)).toBe(false);
    expect((await db.query<{count:number}>("select count(*)::integer count from private.book_files where book_id=$1",[books[0].book_id])).rows[0].count).toBe(1);
  } finally { await db.exec("reset role"); }
});

test("Paddle webhook uses the shared entitlement model and cannot revoke Google Play Premium", async () => {
  const now = new Date();
  const future = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  const past = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const product = "pro_aaaaaaaaaaaaaaaaaaaaaaaaaa";
  const price = "pri_bbbbbbbbbbbbbbbbbbbbbbbbbb";
  const subscription = "sub_cccccccccccccccccccccccccc";
  const customer = "ctm_dddddddddddddddddddddddddd";
  const user = a;
  const activePayload = {
    id: subscription, customer_id: customer, status: "active",
    custom_data: { autumn_user_id: user, autumn_billing_period: "monthly", autumn_environment: "sandbox" },
    current_billing_period: { starts_at: now.toISOString(), ends_at: future.toISOString() },
    items: [{ price: { id: price, product_id: product, billing_cycle: { interval: "month" } } }],
  };
  await db.query(`select public.process_paddle_webhook_event($1,'subscription.activated',$2,'sandbox',$3::jsonb)`,[
    "evt_eeeeeeeeeeeeeeeeeeeeeeeeee", now.toISOString(), JSON.stringify(activePayload),
  ]);
  expect((await db.query<{tier:string}>("select private.effective_access_tier($1) as tier",[user])).rows[0].tier).toBe("premium");

  await db.query(`insert into private.subscriptions(user_id,provider,provider_customer_id,provider_subscription_id,
    plan,status,billing_period,current_period_start,current_period_end)
    values($1,'google_play','play_customer','play_subscription','premium','active','monthly',$2,$3)`,[
    user, now.toISOString(), future.toISOString(),
  ]);
  const cancelledPayload = { ...activePayload, status: "canceled",
    current_billing_period: { starts_at: now.toISOString(), ends_at: past.toISOString() },
    scheduled_change: { action: "cancel" },
  };
  await db.query(`select public.process_paddle_webhook_event($1,'subscription.canceled',$2,'sandbox',$3::jsonb)`,[
    "evt_ffffffffffffffffffffffffff", new Date(now.getTime() + 1000).toISOString(), JSON.stringify(cancelledPayload),
  ]);
  expect((await db.query<{tier:string}>("select private.effective_access_tier($1) as tier",[user])).rows[0].tier).toBe("premium");
  expect((await db.query<{count:number}>("select count(*)::integer as count from private.subscriptions where user_id=$1 and provider='paddle'",[user])).rows[0].count).toBe(1);
});

test("the staged retirement migration runs cleanly for an empty retired-provider set", async () => {
  const supported = "('paddle','google_play','apple','microsoft_store','manual')";
  await db.exec(`update private.subscriptions set status='expired',current_period_end=now()-interval '1 day',grace_until=null
    where provider not in ${supported}`);
  await db.exec(`update private.purchases set status='refunded'
    where provider not in ${supported}`);
  await db.exec(`update private.access_grants set status='revoked',valid_until=now()
    where status='active' and (subscription_id in
      (select id from private.subscriptions where provider not in ${supported}) or purchase_id in
      (select id from private.purchases where provider not in ${supported}))`);
  try { await db.exec(migration("202611260002_retire_legacy_billing_provider.sql")); }
  catch (error) { throw new Error(`Billing provider retirement migration: ${JSON.stringify(error, Object.getOwnPropertyNames(error as object))}`); }
  const remaining = (await db.query<{count:number}>(`select count(*)::integer as count from (
    select provider from private.subscriptions where provider not in ${supported}
    union all select provider from private.purchases where provider not in ${supported}
  ) retired`)).rows[0].count;
  expect(remaining).toBe(0);
  expect((await db.query<{exists:boolean}>("select to_regclass('private.billing_provider_retirement_archive') is not null as exists")).rows[0].exists).toBe(true);
});
