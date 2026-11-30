-- Paddle's official webhook simulator uses ntfsimevt_ IDs; accept only its documented prefix and shape.
alter table private.paddle_webhook_events drop constraint if exists paddle_webhook_events_event_id_check;
alter table private.paddle_webhook_events add constraint paddle_webhook_events_event_id_check
  check (event_id ~ '^(evt|ntfsimevt)_[a-z0-9]{26}$');
-- Subscription lifecycle events carry the checkout request custom data but do
-- not necessarily carry the originating transaction_id. If transaction_id is
-- present, keep enforcing that it matches the transaction bound to the request.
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
  if p_environment not in ('sandbox','live') or p_event_id !~ '^(evt|ntfsimevt)_[a-z0-9]{26}$'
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
  v_period:=coalesce(nullif(v_custom->>'autumn_effective_billing_period',''),
    case v_cycle when 'month' then 'monthly' when 'year' then 'annual' else v_custom->>'autumn_billing_period' end);
  v_start:=nullif(p_payload->'current_billing_period'->>'starts_at','')::timestamptz;
  v_end:=nullif(p_payload->'current_billing_period'->>'ends_at','')::timestamptz;
  v_cancel:=coalesce(p_payload->'scheduled_change'->>'action'='cancel',false);
  v_status:=p_payload->>'status';
  select entry->'price'->>'id',entry->'price'->'billing_cycle'->>'interval'
    into v_price,v_cycle from jsonb_array_elements(coalesce(p_payload->'items','[]'::jsonb)) as items(entry)
    order by case when (entry->>'quantity')::numeric>0 then 0 else 1 end limit 1;
  if v_period is null then v_period:=case v_cycle when 'month' then 'monthly' when 'year' then 'annual' end; end if;

  if v_request is not null then
    select r.user_id into v_existing_user from private.paddle_checkout_requests r
      where r.request_id=v_request and r.environment=p_environment
        and (v_txn is null or r.transaction_id is null or r.transaction_id=v_txn or exists(
          select 1 from private.subscriptions s where s.provider='paddle'
            and s.provider_subscription_id=v_sub and s.provider_environment=p_environment
            and s.user_id=r.user_id
        ));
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

