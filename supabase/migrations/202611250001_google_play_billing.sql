begin;

-- Two commercial billing periods map to one Premium tier. Historical
-- Lifetime purchases and all existing subscriptions/grants remain untouched.
alter table private.commercial_offers
  drop constraint if exists commercial_offers_purchase_type_check;
alter table private.commercial_offers
  add constraint commercial_offers_purchase_type_check
  check (purchase_type in ('monthly','annual','lifetime'));
alter table private.commercial_offers drop constraint if exists commercial_offers_code_check;
alter table private.commercial_offers add constraint commercial_offers_code_check
  check (code in ('premium_monthly','premium_annual','premium_lifetime'));

update private.commercial_offers
set available=false, updated_at=now()
where code='premium_lifetime';

insert into private.commercial_offers(code,tier_code,purchase_type,price_usd_cents,available)
values ('premium_monthly','premium','monthly',399,true),
       ('premium_annual','premium','annual',3499,true)
on conflict(code) do update set tier_code=excluded.tier_code,
  purchase_type=excluded.purchase_type,price_usd_cents=excluded.price_usd_cents,
  available=excluded.available,updated_at=now();

update private.plan_catalog set monthly_usd_cents=399,annual_usd_cents=3499
where code='premium';
update private.plan_catalog set annual_usd_cents=null
where code in ('free','plus','pro');

-- Google purchase tokens are never exposed to authenticated clients. The raw
-- token is encrypted by the Edge Function; the SHA-256 digest is the lookup
-- and anti-reuse key. Only service_role may access this table.
create table private.google_play_purchase_tokens (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  token_ciphertext text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  subscription_id uuid references private.subscriptions(id) on delete set null,
  package_name text not null check (package_name='app.autumnreader.reader'),
  product_id text not null check (product_id='autumn_pro'),
  base_plan_id text not null check (base_plan_id in ('monthly','annual')),
  status text not null check (status in ('active','trialing','past_due','canceled','expired','revoked','pending')),
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  acknowledged boolean not null default false,
  last_verified_at timestamptz not null default now(),
  provider_updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index google_play_tokens_reconcile
  on private.google_play_purchase_tokens(last_verified_at)
  where status in ('active','trialing','past_due','canceled');
alter table private.google_play_purchase_tokens enable row level security;
revoke all on private.google_play_purchase_tokens from public,anon,authenticated;
grant select,insert,update,delete on private.google_play_purchase_tokens to service_role;

create table private.google_play_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  obfuscated_account_id text not null unique check (obfuscated_account_id ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table private.google_play_accounts enable row level security;
revoke all on private.google_play_accounts from public,anon,authenticated;
grant select,insert,update,delete on private.google_play_accounts to service_role;

create or replace function public.register_google_play_account(p_user uuid,p_obfuscated_account_id text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if p_user is null or p_obfuscated_account_id !~ '^[0-9a-f]{64}$' then raise exception 'invalid_google_play_account'; end if;
  insert into private.google_play_accounts(user_id,obfuscated_account_id)
  values(p_user,p_obfuscated_account_id)
  on conflict(user_id) do update set obfuscated_account_id=excluded.obfuscated_account_id,updated_at=now()
  where private.google_play_accounts.obfuscated_account_id=excluded.obfuscated_account_id;
  if not exists(select 1 from private.google_play_accounts where user_id=p_user and obfuscated_account_id=p_obfuscated_account_id)
    then raise exception 'google_play_account_collision'; end if;
  return true;
end $$;
revoke all on function public.register_google_play_account(uuid,text) from public,anon,authenticated;
grant execute on function public.register_google_play_account(uuid,text) to service_role;

create table private.google_play_notification_events (
  message_id text primary key check (length(message_id) between 1 and 200),
  event_type text not null,
  token_hash text check (token_hash is null or token_hash ~ '^[0-9a-f]{64}$'),
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  outcome text not null default 'received' check (outcome in ('received','processed','ignored','retry'))
);
alter table private.google_play_notification_events enable row level security;
revoke all on private.google_play_notification_events from public,anon,authenticated;
grant select,insert,update,delete on private.google_play_notification_events to service_role;

-- Atomic, idempotent token binding and subscription/grant synchronization.
-- The caller has already verified package, product, base plan, account hash,
-- state and dates against Google Play Developer API.
create or replace function public.apply_google_play_entitlement(
  p_user uuid,p_token_hash text,p_token_ciphertext text,p_event_id text,
  p_event_type text,p_package_name text,p_product_id text,p_base_plan_id text,
  p_status text,p_period_start timestamptz,p_period_end timestamptz,
  p_cancel_at_period_end boolean,p_acknowledged boolean,p_occurred_at timestamptz
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_row private.google_play_purchase_tokens; v_subscription_id uuid;
  v_db_status text; v_access_until timestamptz; v_inserted integer;
begin
  if p_user is null or p_token_hash !~ '^[0-9a-f]{64}$'
    or coalesce(length(p_token_ciphertext),0) not between 20 and 12000
    or coalesce(length(p_event_id),0)>200
    or p_package_name<>'app.autumnreader.reader' or p_product_id<>'autumn_pro'
    or p_base_plan_id not in ('monthly','annual')
    or p_status not in ('active','trialing','past_due','canceled','expired','revoked','pending')
    or p_period_end is not null and p_period_start is not null and p_period_end<p_period_start
    or p_occurred_at is null then raise exception 'invalid_google_play_purchase'; end if;

  if p_event_id is not null then
    insert into private.google_play_notification_events(message_id,event_type,token_hash)
    values(p_event_id,p_event_type,p_token_hash) on conflict(message_id) do nothing;
    get diagnostics v_inserted=row_count;
    if v_inserted=0 then return jsonb_build_object('duplicate',true); end if;
  end if;

  select * into v_row from private.google_play_purchase_tokens
    where token_hash=p_token_hash for update;
  if found and v_row.user_id<>p_user then raise exception 'google_play_token_account_mismatch'; end if;

  v_db_status:=case when p_status='revoked' then 'expired' else p_status end;
  insert into private.subscriptions(
    user_id,provider,provider_customer_id,provider_subscription_id,plan,offer_code,
    billing_period,status,current_period_start,current_period_end,cancel_at_period_end,
    grace_until,provider_updated_at,updated_at
  ) values (
    p_user,'google_play',p_user::text,p_token_hash,'premium',
    case when p_base_plan_id='monthly' then 'premium_monthly' else 'premium_annual' end,
    p_base_plan_id,v_db_status,p_period_start,p_period_end,p_cancel_at_period_end,
    case when p_status='past_due' and p_period_end>now() then p_period_end else null end,
    p_occurred_at,now()
  ) on conflict(provider,provider_subscription_id) where provider_subscription_id is not null
  do update set user_id=excluded.user_id,provider_customer_id=excluded.provider_customer_id,
    plan=excluded.plan,offer_code=excluded.offer_code,billing_period=excluded.billing_period,
    status=excluded.status,current_period_start=excluded.current_period_start,
    current_period_end=excluded.current_period_end,cancel_at_period_end=excluded.cancel_at_period_end,
    grace_until=excluded.grace_until,provider_updated_at=excluded.provider_updated_at,updated_at=now()
  returning id into v_subscription_id;

  if v_subscription_id is null then
    select id into v_subscription_id from private.subscriptions
      where provider='google_play' and provider_subscription_id=p_token_hash;
  end if;

  insert into private.google_play_purchase_tokens(
    token_hash,token_ciphertext,user_id,subscription_id,package_name,product_id,
    base_plan_id,status,current_period_start,current_period_end,cancel_at_period_end,
    acknowledged,last_verified_at,provider_updated_at,updated_at
  ) values (
    p_token_hash,p_token_ciphertext,p_user,v_subscription_id,p_package_name,p_product_id,
    p_base_plan_id,p_status,p_period_start,p_period_end,p_cancel_at_period_end,
    p_acknowledged,now(),p_occurred_at,now()
  ) on conflict(token_hash) do update set token_ciphertext=excluded.token_ciphertext,
    subscription_id=excluded.subscription_id,package_name=excluded.package_name,
    product_id=excluded.product_id,base_plan_id=excluded.base_plan_id,status=excluded.status,
    current_period_start=excluded.current_period_start,current_period_end=excluded.current_period_end,
    cancel_at_period_end=excluded.cancel_at_period_end,acknowledged=excluded.acknowledged,
    last_verified_at=now(),provider_updated_at=excluded.provider_updated_at,updated_at=now()
  where private.google_play_purchase_tokens.user_id=excluded.user_id
    and private.google_play_purchase_tokens.provider_updated_at<=excluded.provider_updated_at;

  if p_event_id is not null then
    update private.google_play_notification_events set processed_at=now(),outcome='processed'
      where message_id=p_event_id;
  end if;
  select current_period_end into v_access_until from private.subscriptions where id=v_subscription_id;
  return jsonb_build_object('duplicate',false,'subscriptionId',v_subscription_id,
    'status',p_status,'currentPeriodEnd',v_access_until);
exception when others then
  if p_event_id is not null then
    update private.google_play_notification_events set outcome='retry'
      where message_id=p_event_id and processed_at is null;
  end if;
  raise;
end $$;
revoke all on function public.apply_google_play_entitlement(uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz,boolean,boolean,timestamptz) from public,anon,authenticated;
grant execute on function public.apply_google_play_entitlement(uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz,boolean,boolean,timestamptz) to service_role;

create or replace function public.google_play_reconciliation_batch(p_limit integer default 100)
returns table(token_hash text,token_ciphertext text,user_id uuid)
language sql security definer set search_path='' as $$
  select g.token_hash,g.token_ciphertext,g.user_id
  from private.google_play_purchase_tokens g
  where g.status in ('active','trialing','past_due','canceled')
  order by g.last_verified_at asc limit greatest(1,least(coalesce(p_limit,100),500))
$$;
revoke all on function public.google_play_reconciliation_batch(integer) from public,anon,authenticated;
grant execute on function public.google_play_reconciliation_batch(integer) to service_role;

create or replace function public.google_play_account_for_hash(p_hash text)
returns uuid language sql stable security definer set search_path='' as $$
  select user_id from private.google_play_accounts where obfuscated_account_id=p_hash limit 1
$$;
revoke all on function public.google_play_account_for_hash(text) from public,anon,authenticated;
grant execute on function public.google_play_account_for_hash(text) to service_role;

create or replace function public.google_play_token_record(p_hash text)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('userId',user_id,'tokenCiphertext',token_ciphertext)
  from private.google_play_purchase_tokens where token_hash=p_hash limit 1
$$;
revoke all on function public.google_play_token_record(text) from public,anon,authenticated;
grant execute on function public.google_play_token_record(text) to service_role;

-- Catalog values are reference-only. Android prices come from Play ProductDetails.
create or replace function public.plan_catalog() returns jsonb
language sql stable security definer set search_path='' as $$
  select case when auth.uid() is null then null else jsonb_build_array(
    jsonb_build_object('code','free','monthly_usd_cents',0,'annual_usd_cents',null,
      'lifetime_usd_cents',null,'cloud_bytes',f.cloud_bytes,'max_devices',f.max_devices,
      'advanced_themes',f.advanced_themes,'advanced_stats',f.advanced_stats,
      'translation_monthly_characters',f.translation_monthly_characters,
      'cloud_tts_monthly_characters',f.cloud_tts_monthly_characters,
      'sync_enabled',f.sync_enabled,'offline_enabled',f.offline_enabled,
      'notes_and_highlights_enabled',f.notes_and_highlights_enabled),
    jsonb_build_object('code','premium','monthly_usd_cents',399,'annual_usd_cents',3499,
      'lifetime_usd_cents',null,'cloud_bytes',p.cloud_bytes,'max_devices',p.max_devices,
      'advanced_themes',p.advanced_themes,'advanced_stats',p.advanced_stats,
      'translation_monthly_characters',p.translation_monthly_characters,
      'cloud_tts_monthly_characters',p.cloud_tts_monthly_characters,
      'sync_enabled',p.sync_enabled,'offline_enabled',p.offline_enabled,
      'notes_and_highlights_enabled',p.notes_and_highlights_enabled)) end
  from private.access_tiers f join private.access_tiers p on p.code='premium'
  where f.code='free'
$$;
revoke all on function public.plan_catalog() from public,anon;
grant execute on function public.plan_catalog() to authenticated;

create or replace function public.account_plan() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v jsonb;
begin
  if auth.uid() is null then return null; end if;
  if to_regclass('private.revoked_device_sessions') is not null and not public.device_session_allowed() then
    raise exception 'device_revoked' using errcode='42501';
  end if;
  v:=private.user_entitlements(auth.uid());
  return jsonb_build_object(
    'code',v->>'plan','monthly_usd_cents',case when v->>'plan'='premium' then 399 else 0 end,
    'annual_usd_cents',case when v->>'plan'='premium' then 3499 else null end,
    'lifetime_usd_cents',null,
    'cloud_bytes',(v->>'cloudStorageBytes')::bigint,'max_devices',(v->>'maxDevices')::integer,
    'advanced_themes',(v->>'advancedThemes')::boolean,'advanced_stats',(v->>'advancedStats')::boolean,
    'translation_monthly_characters',(v->>'translationMonthlyCharacters')::integer,
    'cloud_tts_monthly_characters',(v->>'cloudTtsMonthlyCharacters')::integer,
    'sync_enabled',(v->>'sync')::boolean,'offline_enabled',(v->>'offline')::boolean,
    'notes_and_highlights_enabled',(v->>'notesAndHighlights')::boolean,
    'subscription_status',v->>'subscriptionStatus','billing_cycle',v->>'billingPeriod',
    'starts_at',v->>'currentPeriodStart',
    'renews_at',case when (v->>'cancelAtPeriodEnd')::boolean then null else v->>'currentPeriodEnd' end,
    'expires_at',v->>'currentPeriodEnd','grace_until',null,
    'active_devices',(v->>'activeDevices')::integer
  );
end $$;

commit;
