begin;

-- Shared catalog/entitlement contract for the legacy Google Play and Paddle
-- base migrations. Those immutable base migrations are already applied in
-- Staging and both must precede this migration in Production, in either order.
-- Future provider-specific migrations must not redefine public.plan_catalog().
-- Safe to rerun: no-op row updates preserve operational timestamps. Never
-- remove historical offers, purchases, subscriptions, or grants.

do $$
begin
  if not exists (
    select 1 from pg_constraint c
    where c.conrelid='private.commercial_offers'::regclass
      and c.conname='commercial_offers_purchase_type_check'
      and position('annual' in pg_get_constraintdef(c.oid))>0
      and position('lifetime' in pg_get_constraintdef(c.oid))>0
  ) then
    alter table private.commercial_offers drop constraint if exists commercial_offers_purchase_type_check;
    alter table private.commercial_offers add constraint commercial_offers_purchase_type_check
      check (purchase_type in ('monthly','annual','lifetime'));
  end if;
  if not exists (
    select 1 from pg_constraint c
    where c.conrelid='private.commercial_offers'::regclass
      and c.conname='commercial_offers_code_check'
      and position('premium_annual' in pg_get_constraintdef(c.oid))>0
      and position('premium_lifetime' in pg_get_constraintdef(c.oid))>0
  ) then
    alter table private.commercial_offers drop constraint if exists commercial_offers_code_check;
    alter table private.commercial_offers add constraint commercial_offers_code_check
      check (code in ('premium_monthly','premium_annual','premium_lifetime'));
  end if;
end $$;

insert into private.commercial_offers(code,tier_code,purchase_type,price_usd_cents,available)
values ('premium_monthly','premium','monthly',399,true),
       ('premium_annual','premium','annual',3499,true)
on conflict(code) do update set
  tier_code=excluded.tier_code,
  purchase_type=excluded.purchase_type,
  price_usd_cents=excluded.price_usd_cents,
  available=true,
  updated_at=now()
where (private.commercial_offers.tier_code,
       private.commercial_offers.purchase_type,
       private.commercial_offers.price_usd_cents,
       private.commercial_offers.available)
  is distinct from (excluded.tier_code,excluded.purchase_type,
                    excluded.price_usd_cents,excluded.available);

-- Retire new Lifetime sales without deleting the historical offer or touching
-- purchases/access_grants that already refer to it.
update private.commercial_offers
set available=false, updated_at=now()
where code='premium_lifetime' and available is distinct from false;

do $$
begin
  if not exists(select 1 from private.access_tiers where code='free')
     or not exists(select 1 from private.access_tiers where code='premium') then
    raise exception 'unified_billing_requires_free_and_premium_access_tiers';
  end if;
end $$;

-- Reassert only the approved storage and device limits. This billing contract
-- deliberately preserves TTS, translation, and every other entitlement field.
update private.access_tiers
set cloud_bytes=case code when 'free' then 500000000 when 'premium' then 10000000000 end,
    max_devices=case code when 'free' then 2 when 'premium' then null end,
    updated_at=now()
where code in ('free','premium')
  and (cloud_bytes,max_devices) is distinct from
    (case code when 'free' then 500000000 when 'premium' then 10000000000 end,
     case code when 'free' then 2 when 'premium' then null end);

-- Keep the old private table coherent for any server-side compatibility code;
-- the RPC below is the sole public catalog and reads feature limits directly
-- from private.access_tiers.
update private.plan_catalog legacy
set monthly_usd_cents=case legacy.code when 'free' then 0 when 'premium' then 399 else legacy.monthly_usd_cents end,
    annual_usd_cents=case legacy.code when 'free' then null when 'premium' then 3499 else legacy.annual_usd_cents end,
    lifetime_usd_cents=null,
    cloud_bytes=tier.cloud_bytes,
    max_devices=tier.max_devices,
    advanced_themes=tier.advanced_themes,
    advanced_stats=tier.advanced_stats,
    sync_enabled=tier.sync_enabled,
    offline_enabled=tier.offline_enabled,
    notes_and_highlights_enabled=tier.notes_and_highlights_enabled
from private.access_tiers tier
where tier.code=legacy.code and legacy.code in ('free','premium')
  and (legacy.monthly_usd_cents,legacy.annual_usd_cents,legacy.lifetime_usd_cents,
       legacy.cloud_bytes,legacy.max_devices,legacy.advanced_themes,legacy.advanced_stats,
       legacy.sync_enabled,legacy.offline_enabled,legacy.notes_and_highlights_enabled)
    is distinct from
      (case legacy.code when 'free' then 0 when 'premium' then 399 end,
       case legacy.code when 'free' then null when 'premium' then 3499 end,
       null,tier.cloud_bytes,tier.max_devices,tier.advanced_themes,tier.advanced_stats,
       tier.sync_enabled,tier.offline_enabled,tier.notes_and_highlights_enabled);

-- Any grant that is active now conveys Premium. A provider's subscription
-- trigger only updates the grant with its own subscription_id, so expiry or a
-- refund cannot revoke an independent provider, Lifetime, Lemon or admin grant.
create or replace function private.effective_access_tier(p_user uuid) returns text
language sql stable security definer set search_path='' as $$
  select case when exists(
    select 1 from private.access_grants g
    where g.user_id=p_user and g.tier_code='premium' and g.status='active'
      and g.valid_from<=now() and (g.valid_until is null or g.valid_until>now())
  ) then 'premium' else 'free' end
$$;
revoke all on function private.effective_access_tier(uuid) from public,anon,authenticated;

create or replace function private.effective_plan_code(p_user uuid) returns text
language sql stable security definer set search_path='' as $$
  select private.effective_access_tier(p_user)
$$;
revoke all on function private.effective_plan_code(uuid) from public,anon,authenticated;

create or replace function private.user_entitlements(p_user uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  with selected_grant as (
    select g.*,s.status subscription_status,s.billing_period,s.current_period_start,
      s.current_period_end,s.cancel_at_period_end,s.provider
    from private.access_grants g
    left join private.subscriptions s on s.id=g.subscription_id
    where g.user_id=p_user and g.status='active' and g.valid_from<=now()
      and (g.valid_until is null or g.valid_until>now())
    order by case g.source_type when 'purchase' then 0 when 'subscription' then 1 else 2 end,
      g.valid_until desc nulls first limit 1
  )
  select jsonb_build_object(
    'plan',t.code,'cloudStorageBytes',t.cloud_bytes,'maxDevices',t.max_devices,
    'sync',t.sync_enabled,'offline',t.offline_enabled,
    'notesAndHighlights',t.notes_and_highlights_enabled,
    'advancedThemes',t.advanced_themes,'advancedStats',t.advanced_stats,
    'translationMonthlyCharacters',t.translation_monthly_characters,
    'cloudTtsMonthlyCharacters',t.cloud_tts_monthly_characters,
    'subscriptionStatus',coalesce(g.subscription_status,case when g.source_type='purchase' then 'active' when g.source_type is not null then 'legacy' else 'free' end),
    'billingPeriod',case when g.source_type='purchase' then 'lifetime' else g.billing_period end,
    'purchaseType',case
      when g.source_type='purchase' then 'lifetime'
      when g.source_type='legacy' then 'legacy'
      when g.source_type='subscription' and g.billing_period='monthly' and
        exists(select 1 from private.subscriptions sx where sx.id=g.subscription_id and sx.plan='premium') then 'monthly'
      when g.source_type is not null then 'legacy'
      else null end,
    'accessSource',coalesce(g.source_type,'free'),
    'currentPeriodStart',coalesce(g.current_period_start,g.valid_from),
    'currentPeriodEnd',g.valid_until,
    'cancelAtPeriodEnd',coalesce(g.cancel_at_period_end,false),
    'provider',g.provider,
    'activeDevices',(select count(*) from private.account_devices d where d.user_id=p_user and d.revoked_at is null)
  )
  from private.access_tiers t
  left join selected_grant g on true
  where t.code=private.effective_access_tier(p_user)
$$;
revoke all on function private.user_entitlements(uuid) from public,anon,authenticated;

-- Stable API contract. Prices are reference USD cents only; Paddle price IDs
-- and Google Play ProductDetails remain the charging authorities per provider.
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

commit;
