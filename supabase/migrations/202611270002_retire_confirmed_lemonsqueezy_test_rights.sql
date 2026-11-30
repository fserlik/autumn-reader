begin;

-- Retire only the three Lemon Squeezy operations confirmed by the account
-- owner as tests. Preserve the source subscription/order rows and an immutable
-- before-image for billing audit. This migration does not delete provider
-- history, user data, or manual/admin grants.
create table if not exists private.billing_provider_retirement_archive (
  id bigint generated always as identity primary key,
  provider text not null,
  entity_type text not null,
  source_id text not null,
  payload jsonb not null,
  archived_at timestamptz not null default now(),
  unique(provider, entity_type, source_id)
);
alter table private.billing_provider_retirement_archive enable row level security;
revoke all on private.billing_provider_retirement_archive from public, anon, authenticated;
grant select, insert, update, delete on private.billing_provider_retirement_archive to service_role;

do $$
declare
  v_manual_active_before bigint;
  v_grants bigint;
begin
  -- Refuse to run if the provider store has acquired any unreviewed records.
  if (select count(*) from private.subscriptions where provider='lemonsqueezy') <> 2
    or exists (
      select 1 from private.subscriptions
      where provider='lemonsqueezy'
        and provider_subscription_id not in ('2587096','2619082')
    ) then
    raise exception 'lemonsqueezy_subscription_inventory_changed';
  end if;

  if (select count(*) from private.purchases where provider='lemonsqueezy') <> 1
    or not exists (
      select 1 from private.purchases
      where provider='lemonsqueezy' and provider_order_id='9795341'
        and offer_code='premium_lifetime'
    ) then
    raise exception 'lemonsqueezy_purchase_inventory_changed';
  end if;

  if (select count(*) from private.subscriptions s
      where s.provider='lemonsqueezy'
        and s.provider_subscription_id='2587096') <> 1
    or (select count(*) from private.subscriptions s
      where s.provider='lemonsqueezy'
        and s.provider_subscription_id='2619082') <> 1
    or (select count(*) from private.purchases p
      where p.provider='lemonsqueezy'
        and p.provider_order_id='9795341'
        and p.offer_code='premium_lifetime') <> 1 then
    raise exception 'lemonsqueezy_confirmed_operation_missing_or_duplicated';
  end if;

  select count(*) into v_grants
  from private.access_grants g
  left join private.subscriptions s on s.id=g.subscription_id
  left join private.purchases p on p.id=g.purchase_id
  where s.provider='lemonsqueezy' or p.provider='lemonsqueezy';
  if v_grants <> 3 or exists (
    select 1 from private.access_grants g
    left join private.subscriptions s on s.id=g.subscription_id
    left join private.purchases p on p.id=g.purchase_id
    where (s.provider='lemonsqueezy' or p.provider='lemonsqueezy')
      and not (
        (s.provider_subscription_id in ('2587096','2619082') and g.source_type='subscription')
        or (p.provider_order_id='9795341' and g.source_type='purchase')
      )
  ) then
    raise exception 'lemonsqueezy_grant_inventory_changed';
  end if;

  if (select count(*) from private.access_grants g
      join private.subscriptions s on s.id=g.subscription_id
      where s.provider='lemonsqueezy'
        and s.provider_subscription_id='2587096'
        and g.source_type='subscription') <> 1
    or (select count(*) from private.access_grants g
      join private.subscriptions s on s.id=g.subscription_id
      where s.provider='lemonsqueezy'
        and s.provider_subscription_id='2619082'
        and g.source_type='subscription') <> 1
    or (select count(*) from private.access_grants g
      join private.purchases p on p.id=g.purchase_id
      where p.provider='lemonsqueezy'
        and p.provider_order_id='9795341'
        and g.source_type='purchase') <> 1 then
    raise exception 'lemonsqueezy_confirmed_grant_missing_or_duplicated';
  end if;

  select count(*) into v_manual_active_before
  from private.access_grants g
  left join private.subscriptions s on s.id=g.subscription_id
  where g.status='active' and (g.source_type='manual' or s.provider='manual');
  -- Retain before-images; the original billing rows below remain in place.
  insert into private.billing_provider_retirement_archive(provider,entity_type,source_id,payload)
  select 'lemonsqueezy','subscription',s.provider_subscription_id,to_jsonb(s)
  from private.subscriptions s
  where s.provider='lemonsqueezy'
    and s.provider_subscription_id in ('2587096','2619082')
  on conflict(provider,entity_type,source_id) do nothing;

  insert into private.billing_provider_retirement_archive(provider,entity_type,source_id,payload)
  select 'lemonsqueezy','purchase',p.provider_order_id,to_jsonb(p)
  from private.purchases p
  where p.provider='lemonsqueezy' and p.provider_order_id='9795341'
  on conflict(provider,entity_type,source_id) do nothing;

  insert into private.billing_provider_retirement_archive(provider,entity_type,source_id,payload)
  select 'lemonsqueezy','access_grant',g.id::text,to_jsonb(g)
  from private.access_grants g
  left join private.subscriptions s on s.id=g.subscription_id
  left join private.purchases p on p.id=g.purchase_id
  where (s.provider='lemonsqueezy' and s.provider_subscription_id in ('2587096','2619082'))
     or (p.provider='lemonsqueezy' and p.provider_order_id='9795341')
  on conflict(provider,entity_type,source_id) do nothing;

  -- Normalize only these two ended test subscriptions. The existing trigger
  -- recalculates their linked grants, then the scoped update marks them revoked.
  update private.subscriptions
  set status='canceled', cancel_at_period_end=false, grace_until=null, updated_at=now()
  where provider='lemonsqueezy'
    and provider_subscription_id in ('2587096','2619082');

  update private.access_grants g
  set status='revoked', revocation_reason='owner_confirmed_test_purchase_retired', updated_at=now()
  from private.subscriptions s
  where g.subscription_id=s.id and s.provider='lemonsqueezy'
    and s.provider_subscription_id in ('2587096','2619082');

  update private.access_grants g
  set status='revoked', revocation_reason='owner_confirmed_test_purchase_retired', updated_at=now()
  from private.purchases p
  where g.purchase_id=p.id and p.provider='lemonsqueezy'
    and p.provider_order_id='9795341';

  if (select count(*) from private.access_grants g
      left join private.subscriptions s on s.id=g.subscription_id
      left join private.purchases p on p.id=g.purchase_id
      where (
        (s.provider='lemonsqueezy' and s.provider_subscription_id in ('2587096','2619082'))
        or (p.provider='lemonsqueezy' and p.provider_order_id='9795341')
      ) and g.status='revoked') <> 3 then
    raise exception 'lemonsqueezy_test_grant_revocation_incomplete';
  end if;

  if (select count(*) from private.access_grants g
      left join private.subscriptions s on s.id=g.subscription_id
      where g.status='active' and (g.source_type='manual' or s.provider='manual')) <> v_manual_active_before then
    raise exception 'manual_admin_grants_changed';
  end if;

  if (select count(*) from private.purchases where provider='lemonsqueezy') <> 1
    or (select count(*) from private.subscriptions where provider='lemonsqueezy') <> 2 then
    raise exception 'lemonsqueezy_audit_rows_changed';
  end if;
end
$$;

commit;
