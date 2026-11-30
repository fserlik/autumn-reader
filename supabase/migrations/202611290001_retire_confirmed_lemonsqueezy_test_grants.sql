begin;

-- Owner-confirmed Lemon Squeezy test operations only. Preserve subscription,
-- purchase, webhook, adjustment, dispute, and grant rows for audit. Revoke the
-- three linked test grants; leave every other entitlement byte-for-byte intact.
create table if not exists private.billing_provider_retirement_archive (
  id bigint generated always as identity primary key,
  provider text not null,
  entity_type text not null,
  source_id text not null,
  payload jsonb not null,
  archived_at timestamptz not null default now(),
  unique (provider, entity_type, source_id)
);
alter table private.billing_provider_retirement_archive enable row level security;
revoke all on private.billing_provider_retirement_archive from public, anon, authenticated;
grant select, insert, update, delete on private.billing_provider_retirement_archive to service_role;

do $$
declare
  v_before_count bigint;
  v_before_snapshot jsonb;
  v_after_count bigint;
  v_after_snapshot jsonb;
begin
  -- Refuse to touch records unless the complete provider inventory is exactly
  -- the three test operations the owner identified.
  if (select count(*) from private.subscriptions where provider = 'lemonsqueezy') <> 2
     or (select count(*) from private.subscriptions
         where provider = 'lemonsqueezy'
           and provider_subscription_id in ('2587096', '2619082')) <> 2
     or exists (
       select 1 from private.subscriptions
       where provider = 'lemonsqueezy'
         and provider_subscription_id not in ('2587096', '2619082')
     ) then
    raise exception 'lemonsqueezy_subscription_inventory_changed';
  end if;

  if (select count(*) from private.purchases where provider = 'lemonsqueezy') <> 1
     or not exists (
       select 1 from private.purchases
       where provider = 'lemonsqueezy'
         and provider_order_id = '9795341'
         and offer_code = 'premium_lifetime'
     ) then
    raise exception 'lemonsqueezy_purchase_inventory_changed';
  end if;

  create temporary table _lemonsqueezy_test_grant_scope on commit drop as
  select g.id, g.source_type
  from private.access_grants g
  left join private.subscriptions s on s.id = g.subscription_id
  left join private.purchases p on p.id = g.purchase_id
  where (s.provider = 'lemonsqueezy' and s.provider_subscription_id in ('2587096', '2619082'))
     or (p.provider = 'lemonsqueezy' and p.provider_order_id = '9795341');

  if (select count(*) from _lemonsqueezy_test_grant_scope) <> 3
     or (select count(*) from _lemonsqueezy_test_grant_scope where source_type = 'subscription') <> 2
     or (select count(*) from _lemonsqueezy_test_grant_scope where source_type = 'purchase') <> 1
     or exists (
       select 1 from _lemonsqueezy_test_grant_scope
       where source_type not in ('subscription', 'purchase')
     ) then
    raise exception 'lemonsqueezy_test_grant_inventory_changed';
  end if;

  if (select count(*) from private.access_grants g
      join private.subscriptions s on s.id = g.subscription_id
      where s.provider = 'lemonsqueezy'
        and s.provider_subscription_id = '2587096'
        and g.source_type = 'subscription') <> 1
     or (select count(*) from private.access_grants g
         join private.subscriptions s on s.id = g.subscription_id
         where s.provider = 'lemonsqueezy'
           and s.provider_subscription_id = '2619082'
           and g.source_type = 'subscription') <> 1
     or (select count(*) from private.access_grants g
         join private.purchases p on p.id = g.purchase_id
         where p.provider = 'lemonsqueezy'
           and p.provider_order_id = '9795341'
           and g.source_type = 'purchase') <> 1 then
    raise exception 'lemonsqueezy_test_grant_binding_changed';
  end if;

  if exists (
    select 1 from private.access_grants g
    join _lemonsqueezy_test_grant_scope x on x.id = g.id
    where g.status = 'revoked'
      and g.revocation_reason is distinct from 'owner_confirmed_test_purchase_retired'
  ) then
    raise exception 'lemonsqueezy_test_grant_previously_revoked';
  end if;

  -- Snapshot every grant outside the exact Lemon test scope. This protects
  -- manual/admin grants and every other provider's entitlement, including
  -- grants that are future-dated, expired, or already revoked.
  create temporary table _lemonsqueezy_other_grants_before on commit drop as
  select count(*)::bigint as row_count,
         coalesce(jsonb_agg(to_jsonb(g) order by g.id), '[]'::jsonb) as row_snapshot
  from private.access_grants g
  where not exists (
    select 1 from _lemonsqueezy_test_grant_scope x where x.id = g.id
  );
  select row_count, row_snapshot into v_before_count, v_before_snapshot
  from _lemonsqueezy_other_grants_before;

  -- Keep immutable before-images while retaining the original source rows.
  insert into private.billing_provider_retirement_archive(provider, entity_type, source_id, payload)
  select 'lemonsqueezy', 'subscription', s.provider_subscription_id, to_jsonb(s)
  from private.subscriptions s
  where s.provider = 'lemonsqueezy'
    and s.provider_subscription_id in ('2587096', '2619082')
  on conflict (provider, entity_type, source_id) do nothing;

  insert into private.billing_provider_retirement_archive(provider, entity_type, source_id, payload)
  select 'lemonsqueezy', 'purchase', p.provider_order_id, to_jsonb(p)
  from private.purchases p
  where p.provider = 'lemonsqueezy' and p.provider_order_id = '9795341'
  on conflict (provider, entity_type, source_id) do nothing;

  insert into private.billing_provider_retirement_archive(provider, entity_type, source_id, payload)
  select 'lemonsqueezy', 'access_grant', g.id::text, to_jsonb(g)
  from private.access_grants g
  join _lemonsqueezy_test_grant_scope x on x.id = g.id
  on conflict (provider, entity_type, source_id) do nothing;

  update private.access_grants g
  set status = 'revoked',
      revocation_reason = 'owner_confirmed_test_purchase_retired',
      updated_at = now()
  from _lemonsqueezy_test_grant_scope x
  where g.id = x.id
    and g.status is distinct from 'revoked';

  if (select count(*) from private.access_grants g
      join _lemonsqueezy_test_grant_scope x on x.id = g.id
      where g.status = 'revoked'
        and g.revocation_reason = 'owner_confirmed_test_purchase_retired') <> 3 then
    raise exception 'lemonsqueezy_test_grant_revocation_incomplete';
  end if;

  select count(*)::bigint,
         coalesce(jsonb_agg(to_jsonb(g) order by g.id), '[]'::jsonb)
    into v_after_count, v_after_snapshot
  from private.access_grants g
  where not exists (
    select 1 from _lemonsqueezy_test_grant_scope x where x.id = g.id
  );
  if v_after_count <> v_before_count or v_after_snapshot is distinct from v_before_snapshot then
    raise exception 'unrelated_entitlements_changed';
  end if;

  if (select count(*) from private.subscriptions where provider = 'lemonsqueezy') <> 2
     or (select count(*) from private.purchases where provider = 'lemonsqueezy') <> 1 then
    raise exception 'lemonsqueezy_history_rows_changed';
  end if;
end
$$;

commit;
