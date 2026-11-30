begin;

-- Staging preflight from 2026-11-26 found zero provider subscriptions,
-- purchases, grants, and webhook events. This archive is still populated
-- before deletion so a future Production run has a transactional backup.
create table if not exists private.billing_provider_retirement_archive (
  id bigint generated always as identity primary key,
  provider text not null,
  entity_type text not null,
  source_id text not null,
  payload jsonb not null,
  archived_at timestamptz not null default now(),
  unique(provider,entity_type,source_id)
);
alter table private.billing_provider_retirement_archive enable row level security;
revoke all on private.billing_provider_retirement_archive from public,anon,authenticated;
grant select,insert,update,delete on private.billing_provider_retirement_archive to service_role;

do $$
begin
  if exists (
    select 1 from private.subscriptions s
    where s.provider='lemonsqueezy'
      and s.status in ('active','trialing','past_due','canceled')
      and (s.current_period_end is null or s.current_period_end>now() or s.grace_until>now())
  ) or exists (
    select 1 from private.purchases p where p.provider='lemonsqueezy' and p.status='paid'
  ) or exists (
    select 1 from private.access_grants g
    left join private.subscriptions s on s.id=g.subscription_id
    left join private.purchases p on p.id=g.purchase_id
    where g.status='active' and (g.valid_until is null or g.valid_until>now())
      and (s.provider='lemonsqueezy' or p.provider='lemonsqueezy')
  ) then
    raise exception 'provider_retirement_blocked_by_active_commercial_rights';
  end if;
end $$;

insert into private.billing_provider_retirement_archive(provider,entity_type,source_id,payload)
select 'lemonsqueezy','subscription',coalesce(provider_subscription_id,id::text),to_jsonb(s)
from private.subscriptions s where provider='lemonsqueezy'
on conflict(provider,entity_type,source_id) do nothing;
insert into private.billing_provider_retirement_archive(provider,entity_type,source_id,payload)
select 'lemonsqueezy','purchase',coalesce(provider_order_id,id::text),to_jsonb(p)
from private.purchases p where provider='lemonsqueezy'
on conflict(provider,entity_type,source_id) do nothing;
insert into private.billing_provider_retirement_archive(provider,entity_type,source_id,payload)
select 'lemonsqueezy','access_grant',g.id::text,to_jsonb(g)
from private.access_grants g
left join private.subscriptions s on s.id=g.subscription_id
left join private.purchases p on p.id=g.purchase_id
where s.provider='lemonsqueezy' or p.provider='lemonsqueezy'
on conflict(provider,entity_type,source_id) do nothing;
insert into private.billing_provider_retirement_archive(provider,entity_type,source_id,payload)
select 'lemonsqueezy','billing_adjustment',a.id::text,to_jsonb(a)
from private.billing_adjustments a where provider='lemonsqueezy'
on conflict(provider,entity_type,source_id) do nothing;
insert into private.billing_provider_retirement_archive(provider,entity_type,source_id,payload)
select 'lemonsqueezy','billing_dispute',d.id::text,to_jsonb(d)
from private.billing_disputes d where provider='lemonsqueezy'
on conflict(provider,entity_type,source_id) do nothing;
insert into private.billing_provider_retirement_archive(provider,entity_type,source_id,payload)
select 'lemonsqueezy','webhook_event',e.event_id,to_jsonb(e)
from private.billing_webhook_events e where provider='lemonsqueezy'
on conflict(provider,entity_type,source_id) do nothing;
insert into private.billing_provider_retirement_archive(provider,entity_type,source_id,payload)
select 'lemonsqueezy','legacy_billing_record',r.id::text,to_jsonb(r)
from private.legacy_billing_records r where provider='lemonsqueezy'
on conflict(provider,entity_type,source_id) do nothing;

delete from private.billing_adjustments where provider='lemonsqueezy';
delete from private.billing_disputes where provider='lemonsqueezy';
delete from private.billing_webhook_events where provider='lemonsqueezy';
delete from private.legacy_billing_records where provider='lemonsqueezy';
delete from private.purchases where provider='lemonsqueezy';
delete from private.subscriptions where provider='lemonsqueezy';

alter table private.subscriptions drop constraint if exists subscriptions_provider_check;
alter table private.subscriptions add constraint subscriptions_provider_check
  check (provider in ('paddle','google_play','apple','microsoft_store','manual'));
alter table private.purchases drop constraint if exists purchases_provider_check;
alter table private.purchases add constraint purchases_provider_check
  check (provider in ('paddle','google_play','apple','microsoft_store','manual'));
alter table private.billing_webhook_events drop constraint if exists billing_webhook_events_provider_check;
alter table private.billing_webhook_events add constraint billing_webhook_events_provider_check
  check (provider in ('paddle','google_play','apple','microsoft_store','manual'));
alter table private.billing_adjustments add constraint billing_adjustments_provider_check
  check (provider in ('paddle','google_play','apple','microsoft_store','manual'));
alter table private.billing_disputes add constraint billing_disputes_provider_check
  check (provider in ('paddle','google_play','apple','microsoft_store','manual'));

drop function if exists public.process_billing_event(text,text,text,timestamptz,uuid,text,text,text,text,text,timestamptz,timestamptz,boolean);
drop function if exists public.process_lifetime_order(text,text,timestamptz,uuid,text,text,text);
drop function if exists public.process_lifetime_order_v2(text,text,timestamptz,uuid,text,text,text,text,integer,integer);

commit;
