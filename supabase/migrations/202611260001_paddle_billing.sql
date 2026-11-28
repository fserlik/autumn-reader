begin;

-- Paddle is a billing provider, not a second entitlement system. Successful
-- Paddle subscriptions continue to populate private.subscriptions, whose
-- existing trigger maintains private.access_grants alongside Google Play and
-- manual/admin grants.
alter table private.subscriptions
  add column if not exists provider_environment text;
alter table private.subscriptions
  add column if not exists provider_product_id text,
  add column if not exists provider_price_id text;
alter table private.subscriptions
  drop constraint if exists subscriptions_provider_environment_check;
alter table private.subscriptions
  add constraint subscriptions_provider_environment_check
  check (provider_environment is null or provider_environment in ('sandbox','live'));

-- Maintain the existing commercial catalog and normalized Premium tier.
-- Lifetime remains addressable for legacy rights but is not sold anymore.
alter table private.commercial_offers drop constraint if exists commercial_offers_code_check;
alter table private.commercial_offers add constraint commercial_offers_code_check
  check (code in ('premium_monthly','premium_annual','premium_lifetime'));
alter table private.commercial_offers drop constraint if exists commercial_offers_purchase_type_check;
alter table private.commercial_offers add constraint commercial_offers_purchase_type_check
  check (purchase_type in ('monthly','annual','lifetime'));
insert into private.commercial_offers(code,tier_code,purchase_type,price_usd_cents,available)
values ('premium_monthly','premium','monthly',399,true),
  ('premium_annual','premium','annual',3499,true)
on conflict(code) do update set tier_code=excluded.tier_code,purchase_type=excluded.purchase_type,
  price_usd_cents=excluded.price_usd_cents,available=true,updated_at=now();
update private.commercial_offers set available=false where code='premium_lifetime';
update private.plan_catalog set monthly_usd_cents=399,annual_usd_cents=3499,lifetime_usd_cents=null
  where code='premium';
update private.plan_catalog set lifetime_usd_cents=null where code='free';

-- The older catalog function required an available Lifetime offer, which
-- would hide both plans once Lifetime was retired. Keep the shared two-plan
-- catalog and return a null historical Lifetime price.
create or replace function public.plan_catalog() returns jsonb
language sql stable security definer set search_path='' as $$
  select case when auth.uid() is null then null else jsonb_build_array(
    jsonb_build_object(
      'code','free','monthly_usd_cents',0,'lifetime_usd_cents',null,
      'cloud_bytes',f.cloud_bytes,'max_devices',f.max_devices,
      'advanced_themes',f.advanced_themes,'advanced_stats',f.advanced_stats,
      'translation_monthly_characters',f.translation_monthly_characters,
      'cloud_tts_monthly_characters',f.cloud_tts_monthly_characters,
      'sync_enabled',f.sync_enabled,'offline_enabled',f.offline_enabled,
      'notes_and_highlights_enabled',f.notes_and_highlights_enabled
    ),
    jsonb_build_object(
      'code','premium','monthly_usd_cents',m.price_usd_cents,
      'lifetime_usd_cents',l.price_usd_cents,
      'cloud_bytes',p.cloud_bytes,'max_devices',p.max_devices,
      'advanced_themes',p.advanced_themes,'advanced_stats',p.advanced_stats,
      'translation_monthly_characters',p.translation_monthly_characters,
      'cloud_tts_monthly_characters',p.cloud_tts_monthly_characters,
      'sync_enabled',p.sync_enabled,'offline_enabled',p.offline_enabled,
      'notes_and_highlights_enabled',p.notes_and_highlights_enabled
    )
  ) end
  from private.access_tiers f
  join private.access_tiers p on p.code='premium'
  join private.commercial_offers m on m.code='premium_monthly' and m.available
  left join private.commercial_offers l on l.code='premium_lifetime' and l.available
  where f.code='free'
$$;
revoke all on function public.plan_catalog() from public,anon;
grant execute on function public.plan_catalog() to authenticated;

create table if not exists private.paddle_checkout_requests (
  request_id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  billing_period text not null check (billing_period in ('monthly','annual')),
  environment text not null check (environment in ('sandbox','live')),
  transaction_id text check (transaction_id is null or transaction_id ~ '^txn_[a-z0-9]{26}$'),
  status text not null default 'creating' check (status in ('creating','ready','completed','abandoned')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(environment,transaction_id)
);
create index if not exists paddle_checkout_requests_pending
  on private.paddle_checkout_requests(user_id, created_at desc)
  where status in ('creating','ready');
alter table private.paddle_checkout_requests enable row level security;
revoke all on private.paddle_checkout_requests from public,anon,authenticated;
grant select,insert,update,delete on private.paddle_checkout_requests to service_role;

create table if not exists private.paddle_transactions (
  transaction_id text not null check (transaction_id ~ '^txn_[a-z0-9]{26}$'),
  environment text not null check (environment in ('sandbox','live')),
  user_id uuid not null references auth.users(id) on delete cascade,
  customer_id text check (customer_id is null or customer_id ~ '^ctm_[a-z0-9]{26}$'),
  subscription_id text check (subscription_id is null or subscription_id ~ '^sub_[a-z0-9]{26}$'),
  price_id text check (price_id is null or price_id ~ '^pri_[a-z0-9]{26}$'),
  billing_period text not null check (billing_period in ('monthly','annual')),
  status text not null check (status in ('completed','past_due','adjusted','other')),
  occurred_at timestamptz not null,
  updated_at timestamptz not null default now(),
  primary key(environment,transaction_id)
);
create index if not exists paddle_transactions_subscription
  on private.paddle_transactions(environment, subscription_id, occurred_at desc);
alter table private.paddle_transactions enable row level security;
revoke all on private.paddle_transactions from public,anon,authenticated;
grant select,insert,update,delete on private.paddle_transactions to service_role;

create table if not exists private.paddle_adjustments (
  environment text not null check (environment in ('sandbox','live')),
  adjustment_id text not null check (adjustment_id ~ '^adj_[a-z0-9]{26}$'),
  transaction_id text not null check (transaction_id ~ '^txn_[a-z0-9]{26}$'),
  user_id uuid not null references auth.users(id) on delete cascade,
  subscription_id text check (subscription_id is null or subscription_id ~ '^sub_[a-z0-9]{26}$'),
  action text not null,
  adjustment_type text check (adjustment_type is null or adjustment_type in ('full','partial')),
  status text not null,
  occurred_at timestamptz not null,
  updated_at timestamptz not null default now(),
  primary key(environment,adjustment_id)
);
alter table private.paddle_adjustments enable row level security;
revoke all on private.paddle_adjustments from public,anon,authenticated;
grant select,insert,update,delete on private.paddle_adjustments to service_role;

create table if not exists private.paddle_webhook_events (
  environment text not null check (environment in ('sandbox','live')),
  event_id text not null check (event_id ~ '^evt_[a-z0-9]{26}$'),
  event_type text not null,
  occurred_at timestamptz not null,
  processed_at timestamptz not null default now(),
  primary key(environment,event_id)
);
alter table private.paddle_webhook_events enable row level security;
revoke all on private.paddle_webhook_events from public,anon,authenticated;
grant select,insert,update,delete on private.paddle_webhook_events to service_role;

create table if not exists private.paddle_reconcile_state (
  environment text primary key check (environment in ('sandbox','live')),
  last_event_id text check (last_event_id is null or last_event_id ~ '^evt_[a-z0-9]{26}$'),
  updated_at timestamptz not null default now()
);
alter table private.paddle_reconcile_state enable row level security;
revoke all on private.paddle_reconcile_state from public,anon,authenticated;
grant select,insert,update,delete on private.paddle_reconcile_state to service_role;

create or replace function public.paddle_reconciliation_cursor(p_environment text)
returns text language sql security definer set search_path='' as $$
  select s.last_event_id from private.paddle_reconcile_state s
  where s.environment=p_environment
$$;
revoke all on function public.paddle_reconciliation_cursor(text) from public,anon,authenticated;
grant execute on function public.paddle_reconciliation_cursor(text) to service_role;

create or replace function public.advance_paddle_reconciliation_cursor(p_environment text,p_event_id text)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_current text;
begin
  if p_environment not in ('sandbox','live') or p_event_id !~ '^evt_[a-z0-9]{26}$' then
    raise exception 'invalid_paddle_cursor';
  end if;
  insert into private.paddle_reconcile_state(environment,last_event_id)
    values(p_environment,null) on conflict(environment) do nothing;
  select last_event_id into v_current from private.paddle_reconcile_state
    where environment=p_environment for update;
  if v_current is null or p_event_id>v_current then
    update private.paddle_reconcile_state set last_event_id=p_event_id,updated_at=now()
      where environment=p_environment;
    return true;
  end if;
  return false;
end $$;
revoke all on function public.advance_paddle_reconciliation_cursor(text,text) from public,anon,authenticated;
grant execute on function public.advance_paddle_reconciliation_cursor(text,text) to service_role;

create or replace function public.reserve_paddle_checkout(
  p_user uuid,p_request_key uuid,p_billing_period text,p_environment text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_row private.paddle_checkout_requests; v_access text;
begin
  if p_user is null or p_request_key is null or p_billing_period not in ('monthly','annual')
    or p_environment not in ('sandbox','live') then raise exception 'invalid_paddle_checkout'; end if;
  select private.effective_access_tier(p_user) into v_access;
  if v_access='premium' then raise exception 'premium_already_active'; end if;

  select * into v_row from private.paddle_checkout_requests
    where request_id=p_request_key and user_id=p_user for update;
  if found then
    if v_row.billing_period<>p_billing_period or v_row.environment<>p_environment then
      raise exception 'invalid_paddle_checkout'; end if;
    return jsonb_build_object('requestId',v_row.request_id,'status',v_row.status,
      'transactionId',v_row.transaction_id);
  end if;

  if exists(select 1 from private.paddle_checkout_requests r where r.user_id=p_user
    and r.environment=p_environment and r.status in ('creating','ready')
    and r.created_at>now()-interval '15 minutes') then
    raise exception 'paddle_checkout_in_progress';
  end if;
  insert into private.paddle_checkout_requests(request_id,user_id,billing_period,environment)
    values(p_request_key,p_user,p_billing_period,p_environment)
    returning * into v_row;
  return jsonb_build_object('requestId',v_row.request_id,'status',v_row.status,
    'transactionId',v_row.transaction_id);
end $$;
revoke all on function public.reserve_paddle_checkout(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.reserve_paddle_checkout(uuid,uuid,text,text) to service_role;

create or replace function public.attach_paddle_checkout_transaction(
  p_request_id uuid,p_user uuid,p_transaction_id text,p_environment text
) returns boolean language plpgsql security definer set search_path='' as $$
declare v_count integer;
begin
  if p_request_id is null or p_user is null or p_transaction_id !~ '^txn_[a-z0-9]{26}$'
    or p_environment not in ('sandbox','live') then raise exception 'invalid_paddle_checkout'; end if;
  update private.paddle_checkout_requests set transaction_id=p_transaction_id,status='ready',updated_at=now()
    where request_id=p_request_id and user_id=p_user and environment=p_environment
      and status='creating' and transaction_id is null;
  get diagnostics v_count=row_count;
  if v_count=0 and not exists(select 1 from private.paddle_checkout_requests
    where request_id=p_request_id and user_id=p_user and environment=p_environment
      and transaction_id=p_transaction_id and status in ('ready','completed')) then
    raise exception 'paddle_checkout_binding_failed';
  end if;
  return true;
end $$;
revoke all on function public.attach_paddle_checkout_transaction(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.attach_paddle_checkout_transaction(uuid,uuid,text,text) to service_role;

create or replace function public.process_paddle_webhook_event(
  p_event_id text,p_event_type text,p_occurred_at timestamptz,
  p_environment text,p_payload jsonb
) returns boolean language plpgsql security definer set search_path='' as $$
declare
  v_inserted integer; v_custom jsonb; v_request uuid; v_user uuid; v_sub text;
  v_txn text; v_customer text; v_period text; v_status text; v_start timestamptz;
  v_end timestamptz; v_cancel boolean; v_price text; v_cycle text; v_row private.subscriptions;
  v_adjustment text; v_adjustment_status text; v_adjustment_type text; v_adjustment_id text;
  v_existing_user uuid; v_rows integer;
begin
  if p_environment not in ('sandbox','live') or p_event_id !~ '^evt_[a-z0-9]{26}$'
    or coalesce(length(p_event_type),0) not between 3 and 120 or p_occurred_at is null
    or jsonb_typeof(p_payload)<>'object' then raise exception 'invalid_paddle_event'; end if;
  insert into private.paddle_webhook_events(environment,event_id,event_type,occurred_at)
    values(p_environment,p_event_id,p_event_type,p_occurred_at) on conflict do nothing;
  get diagnostics v_inserted=row_count;
  if v_inserted=0 then return false; end if;

  v_custom:=coalesce(p_payload->'custom_data','{}'::jsonb);
  if v_custom ? 'autumn_environment' and v_custom->>'autumn_environment'<>p_environment then
    raise exception 'paddle_environment_mismatch'; end if;
  v_request:=nullif(v_custom->>'autumn_checkout_request_id','')::uuid;
  v_user:=nullif(v_custom->>'autumn_user_id','')::uuid;
  v_sub:=coalesce(p_payload->>'subscription_id',case when p_event_type like 'subscription.%' then p_payload->>'id' end);
  v_txn:=coalesce(p_payload->>'transaction_id',case when p_event_type like 'transaction.%' then p_payload->>'id' end);
  v_customer:=p_payload->>'customer_id';
  v_period:=v_custom->>'autumn_billing_period';
  v_start:=nullif(p_payload->'current_billing_period'->>'starts_at','')::timestamptz;
  v_end:=nullif(p_payload->'current_billing_period'->>'ends_at','')::timestamptz;
  v_cancel:=coalesce(p_payload->'scheduled_change'->>'action'='cancel',false);
  v_status:=p_payload->>'status';
  select entry->'price'->>'id',entry->'price'->'billing_cycle'->>'interval'
    into v_price,v_cycle from jsonb_array_elements(coalesce(p_payload->'items','[]'::jsonb)) as items(entry) limit 1;
  if v_period is null then v_period:=case v_cycle when 'month' then 'monthly' when 'year' then 'annual' end; end if;

  if v_request is not null then
    select r.user_id into v_existing_user from private.paddle_checkout_requests r
      where r.request_id=v_request and r.environment=p_environment
        and (r.transaction_id is null or r.transaction_id=v_txn);
    if v_existing_user is null or (v_user is not null and v_user<>v_existing_user) then
      raise exception 'paddle_checkout_account_mismatch'; end if;
    v_user:=v_existing_user;
    if v_txn is not null then
      update private.paddle_checkout_requests set transaction_id=coalesce(transaction_id,v_txn),
        status=case when p_event_type in ('transaction.completed','transaction.paid') then 'completed' else status end,updated_at=now()
        where request_id=v_request and environment=p_environment;
    end if;
  end if;
  if v_sub is not null then
    select * into v_row from private.subscriptions where provider='paddle'
      and provider_subscription_id=v_sub for update;
    if found then
      if v_row.provider_environment is not null and v_row.provider_environment<>p_environment then
        raise exception 'paddle_environment_mismatch'; end if;
      if v_user is not null and v_row.user_id<>v_user then raise exception 'paddle_subscription_account_mismatch'; end if;
      if v_customer is not null and v_row.provider_customer_id<>v_customer then raise exception 'paddle_customer_account_mismatch'; end if;
      v_user:=v_row.user_id;
      if v_customer is null then v_customer:=v_row.provider_customer_id; end if;
      if v_period is null then v_period:=v_row.billing_period; end if;
    end if;
  end if;

  if p_event_type like 'transaction.%' and v_txn is not null and v_user is not null then
    if v_period not in ('monthly','annual') then raise exception 'invalid_paddle_transaction'; end if;
    insert into private.paddle_transactions(transaction_id,environment,user_id,customer_id,subscription_id,
      price_id,billing_period,status,occurred_at)
    values(v_txn,p_environment,v_user,v_customer,v_sub,v_price,v_period,
      case when p_event_type in ('transaction.completed','transaction.paid') then 'completed'
        when p_event_type in ('transaction.payment_failed','transaction.past_due') then 'past_due' else 'other' end,p_occurred_at)
    on conflict(environment,transaction_id) do update set customer_id=coalesce(excluded.customer_id,private.paddle_transactions.customer_id),
      subscription_id=coalesce(excluded.subscription_id,private.paddle_transactions.subscription_id),
      price_id=coalesce(excluded.price_id,private.paddle_transactions.price_id),status=excluded.status,
      occurred_at=greatest(private.paddle_transactions.occurred_at,excluded.occurred_at),updated_at=now()
    where private.paddle_transactions.user_id=excluded.user_id
      and private.paddle_transactions.environment=excluded.environment;
    get diagnostics v_inserted=row_count;
    if v_inserted=0 then raise exception 'paddle_transaction_account_mismatch'; end if;
  end if;

  if p_event_type in ('adjustment.created','adjustment.updated') then
    v_txn:=coalesce(p_payload->>'transaction_id',p_payload->'transaction'->>'id');
    v_adjustment_id:=p_payload->>'id';
    v_adjustment:=p_payload->>'action';
    v_adjustment_status:=p_payload->>'status';
    v_adjustment_type:=p_payload->>'type';
    select user_id,subscription_id into v_user,v_sub from private.paddle_transactions
      where transaction_id=v_txn and environment=p_environment;
    if v_user is null or v_adjustment_id !~ '^adj_[a-z0-9]{26}$'
      or v_txn !~ '^txn_[a-z0-9]{26}$' or v_adjustment not in (
        'credit','refund','chargeback','chargeback_warning','chargeback_reverse',
        'chargeback_warning_reverse','credit_reverse'
      ) or v_adjustment_status not in ('pending_approval','approved','rejected','reversed') then
      raise exception 'invalid_paddle_adjustment';
    end if;
    v_sub:=coalesce(nullif(p_payload->>'subscription_id',''),v_sub);
    insert into private.paddle_adjustments(environment,adjustment_id,transaction_id,user_id,subscription_id,
      action,adjustment_type,status,occurred_at)
    values(p_environment,v_adjustment_id,v_txn,v_user,v_sub,v_adjustment,v_adjustment_type,v_adjustment_status,p_occurred_at)
    on conflict(environment,adjustment_id) do update set status=excluded.status,
      action=excluded.action,adjustment_type=excluded.adjustment_type,
      occurred_at=greatest(private.paddle_adjustments.occurred_at,excluded.occurred_at),updated_at=now()
    where private.paddle_adjustments.user_id=excluded.user_id
      and private.paddle_adjustments.transaction_id=excluded.transaction_id;
    get diagnostics v_rows=row_count;
    if v_rows=0 then raise exception 'paddle_adjustment_account_mismatch'; end if;
    if v_adjustment in ('chargeback','refund','credit') and v_adjustment_status='approved'
      and (v_adjustment='chargeback' or v_adjustment_type='full') and v_sub is not null then
      update private.subscriptions set status='expired',
        current_period_end=least(coalesce(current_period_end,now()),now()),cancel_at_period_end=false,
        grace_until=null,provider_updated_at=p_occurred_at,updated_at=now()
        where provider='paddle' and provider_subscription_id=v_sub and provider_environment=p_environment
          and provider_updated_at<=p_occurred_at;
    end if;
    return true;
  end if;

  if p_event_type in ('transaction.payment_failed','transaction.past_due') and v_sub is not null then
    update private.subscriptions set status='past_due',provider_updated_at=p_occurred_at,updated_at=now()
      where provider='paddle' and provider_subscription_id=v_sub and provider_environment=p_environment
        and provider_updated_at<=p_occurred_at and status not in ('canceled','expired');
    return true;
  end if;

  if p_event_type like 'subscription.%' then
    if v_user is null or v_sub is null or v_customer !~ '^ctm_[a-z0-9]{26}$' or v_period not in ('monthly','annual')
      or v_status not in ('active','trialing','past_due','canceled','paused') then
      raise exception 'invalid_paddle_subscription'; end if;
    v_status:=case when v_status='paused' then 'expired' else v_status end;
    insert into private.subscriptions(user_id,provider,provider_customer_id,provider_subscription_id,
      provider_environment,provider_product_id,provider_price_id,plan,offer_code,billing_period,status,
      current_period_start,current_period_end,cancel_at_period_end,grace_until,provider_updated_at,updated_at)
    values(v_user,'paddle',v_customer,v_sub,p_environment,p_payload->'items'->0->'price'->>'product_id',
      v_price,'premium',case when v_period='monthly' then 'premium_monthly' else 'premium_annual' end,
      v_period,v_status,v_start,v_end,v_cancel,
      case when v_status='past_due' then greatest(coalesce(v_end,now()),now()+interval '3 days') end,
      p_occurred_at,now())
    on conflict(provider,provider_subscription_id) where provider_subscription_id is not null do update set
      user_id=excluded.user_id,provider_customer_id=excluded.provider_customer_id,
      provider_environment=excluded.provider_environment,provider_product_id=coalesce(excluded.provider_product_id,private.subscriptions.provider_product_id),
      provider_price_id=coalesce(excluded.provider_price_id,private.subscriptions.provider_price_id),plan='premium',
      offer_code=excluded.offer_code,billing_period=excluded.billing_period,status=excluded.status,
      current_period_start=coalesce(excluded.current_period_start,private.subscriptions.current_period_start),
      current_period_end=excluded.current_period_end,cancel_at_period_end=excluded.cancel_at_period_end,
      grace_until=excluded.grace_until,provider_updated_at=excluded.provider_updated_at,updated_at=now()
    where private.subscriptions.provider_updated_at<=excluded.provider_updated_at
      and (private.subscriptions.provider_environment is null or private.subscriptions.provider_environment=excluded.provider_environment)
      and private.subscriptions.provider_customer_id=excluded.provider_customer_id;
  end if;
  return true;
end $$;
revoke all on function public.process_paddle_webhook_event(text,text,timestamptz,text,jsonb) from public,anon,authenticated;
grant execute on function public.process_paddle_webhook_event(text,text,timestamptz,text,jsonb) to service_role;

create or replace function public.paddle_reconciliation_batch(p_limit integer default 100)
returns table(subscription_id text,environment text)
language sql security definer set search_path='' as $$
  select s.provider_subscription_id,s.provider_environment
  from private.subscriptions s
  where s.provider='paddle' and s.provider_environment in ('sandbox','live')
    and s.status in ('active','trialing','past_due','canceled')
  order by s.provider_updated_at asc
  limit greatest(1,least(coalesce(p_limit,100),100))
$$;
revoke all on function public.paddle_reconciliation_batch(integer) from public,anon,authenticated;
grant execute on function public.paddle_reconciliation_batch(integer) to service_role;

-- Return the current normalized billing identity for the management screen.
create or replace function public.billing_customer(p_user uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('provider',s.provider,'customerId',s.provider_customer_id,
    'subscriptionId',s.provider_subscription_id,'environment',s.provider_environment)
  from private.subscriptions s where s.user_id=p_user and s.provider in ('paddle','google_play')
  order by case when s.status in ('active','trialing','past_due','canceled') then 0 else 1 end,
    s.updated_at desc limit 1
$$;
revoke all on function public.billing_customer(uuid) from public,anon,authenticated;
grant execute on function public.billing_customer(uuid) to service_role;

commit;
