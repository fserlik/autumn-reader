-- Restore the quota values observed in Production before the quota-only change.
-- This rollback changes only cloud_bytes and does not alter plan grants or data.

begin;

do $quota_rollback_preflight$
begin
  if (select count(*) from private.access_tiers
      where (code='free' and cloud_bytes=500000000)
         or (code='premium' and cloud_bytes=10000000000)) <> 2 then
    raise exception 'quota_rollback_preflight_access_tiers_mismatch';
  end if;
  if (select count(*) from private.plan_catalog
      where (code='free' and cloud_bytes=500000000)
         or (code in ('plus','pro','premium') and cloud_bytes=10000000000)) <> 4 then
    raise exception 'quota_rollback_preflight_plan_catalog_mismatch';
  end if;
  perform 1 from private.access_tiers where code in ('free','premium') for update;
  perform 1 from private.plan_catalog where code in ('free','plus','pro','premium') for update;
end
$quota_rollback_preflight$;

update private.access_tiers
set cloud_bytes = case code
  when 'free' then 1073741824
  when 'premium' then 26843545600
end
where code in ('free','premium');

update private.plan_catalog
set cloud_bytes = case code
  when 'free' then 1073741824
  when 'plus' then 5368709120
  when 'pro' then 21474836480
  when 'premium' then 26843545600
end
where code in ('free','plus','pro','premium');

commit;
