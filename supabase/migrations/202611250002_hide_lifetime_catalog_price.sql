begin;

-- Lifetime remains in historical purchases/grants and in the disabled offer
-- row for audit and foreign-key compatibility, but it is not a new catalog
-- price on any currently offered plan.
update private.plan_catalog
set lifetime_usd_cents=null
where code in ('free','premium');

commit;
