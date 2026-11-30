-- Controlled quota-only Production operation.
-- Deliberately stored outside supabase/migrations: default `supabase db push`
-- must not run the pending R2 or Polly migrations as part of this change.
-- This file does not insert/update supabase_migrations.schema_migrations.

begin;

do $quota_preflight$
declare
  v_access_rows integer;
  v_plan_rows integer;
begin
  select count(*) into v_access_rows from private.access_tiers
    where code in ('free','premium');
  if v_access_rows <> 2 then
    raise exception 'quota_preflight_access_tiers_expected_2_rows';
  end if;

  if exists (
    select 1 from private.access_tiers
    where (code='free' and cloud_bytes not in (1073741824,500000000))
       or (code='premium' and cloud_bytes not in (26843545600,10000000000))
  ) then
    raise exception 'quota_preflight_unexpected_access_tier_value';
  end if;

  select count(*) into v_plan_rows from private.plan_catalog
    where code in ('free','plus','pro','premium');
  if v_plan_rows <> 4 then
    raise exception 'quota_preflight_plan_catalog_expected_4_rows';
  end if;

  if exists (
    select 1 from private.plan_catalog
    where (code='free' and cloud_bytes not in (1073741824,500000000))
       or (code='plus' and cloud_bytes not in (5368709120,10000000000))
       or (code='pro' and cloud_bytes not in (21474836480,10000000000))
       or (code='premium' and cloud_bytes not in (26843545600,10000000000))
  ) then
    raise exception 'quota_preflight_unexpected_plan_catalog_value';
  end if;

  perform 1 from private.access_tiers where code in ('free','premium') for update;
  perform 1 from private.plan_catalog where code in ('free','plus','pro','premium') for update;
end
$quota_preflight$;

update private.access_tiers
set cloud_bytes = case code
  when 'free' then 500000000
  when 'premium' then 10000000000
end
where code in ('free','premium')
  and cloud_bytes is distinct from case code
    when 'free' then 500000000
    when 'premium' then 10000000000
  end;

update private.plan_catalog
set cloud_bytes = case code
  when 'free' then 500000000
  when 'plus' then 10000000000
  when 'pro' then 10000000000
  when 'premium' then 10000000000
end
where code in ('free','plus','pro','premium')
  and cloud_bytes is distinct from case code
    when 'free' then 500000000
    when 'plus' then 10000000000
    when 'pro' then 10000000000
    when 'premium' then 10000000000
  end;

do $quota_postflight$
begin
  if (select count(*) from private.access_tiers
      where (code='free' and cloud_bytes=500000000)
         or (code='premium' and cloud_bytes=10000000000)) <> 2 then
    raise exception 'quota_postflight_access_tiers_mismatch';
  end if;
  if (select count(*) from private.plan_catalog
      where (code='free' and cloud_bytes=500000000)
         or (code in ('plus','pro','premium') and cloud_bytes=10000000000)) <> 4 then
    raise exception 'quota_postflight_plan_catalog_mismatch';
  end if;
end
$quota_postflight$;

commit;
