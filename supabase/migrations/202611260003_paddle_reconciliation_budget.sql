begin;

alter table private.subscriptions
  add column if not exists paddle_reconciled_at timestamptz;

create or replace function public.paddle_reconciliation_batch(p_limit integer default 100)
returns table(subscription_id text,environment text)
language sql security definer set search_path='' as $$
  select s.provider_subscription_id,s.provider_environment
  from private.subscriptions s
  where s.provider='paddle' and s.provider_environment in ('sandbox','live')
    and s.status in ('active','trialing','past_due','canceled')
    and (s.paddle_reconciled_at is null or s.paddle_reconciled_at<now()-interval '1 day')
  order by coalesce(s.paddle_reconciled_at,s.created_at),s.id
  limit greatest(1,least(coalesce(p_limit,100),100))
$$;
revoke all on function public.paddle_reconciliation_batch(integer) from public,anon,authenticated;
grant execute on function public.paddle_reconciliation_batch(integer) to service_role;

create or replace function public.mark_paddle_subscription_reconciled(
  p_environment text,p_subscription_id text
) returns boolean language plpgsql security definer set search_path='' as $$
declare v_count integer;
begin
  if p_environment not in ('sandbox','live') or p_subscription_id !~ '^sub_[a-z0-9]{26}$' then
    raise exception 'invalid_paddle_reconciliation_marker';
  end if;
  update private.subscriptions set paddle_reconciled_at=now()
    where provider='paddle' and provider_environment=p_environment
      and provider_subscription_id=p_subscription_id;
  get diagnostics v_count=row_count;
  return v_count=1;
end $$;
revoke all on function public.mark_paddle_subscription_reconciled(text,text) from public,anon,authenticated;
grant execute on function public.mark_paddle_subscription_reconciled(text,text) to service_role;

commit;
