begin;

-- Simulator deliveries are useful in Sandbox, but must never be able to write
-- commercial state for Live. The webhook rejects them before the RPC; this
-- trigger protects direct RPC/database paths as defense in depth.
create or replace function private.reject_paddle_simulation_events_in_live()
returns trigger
language plpgsql
set search_path=''
as $$
begin
  if new.environment='live' and new.event_id ~ '^ntfsimevt_[a-z0-9]{26}$' then
    raise exception 'paddle_simulation_not_allowed_in_live';
  end if;
  return new;
end
$$;

revoke all on function private.reject_paddle_simulation_events_in_live()
  from public,anon,authenticated;

drop trigger if exists paddle_webhook_events_live_simulation_guard
  on private.paddle_webhook_events;
create trigger paddle_webhook_events_live_simulation_guard
  before insert or update of environment,event_id
  on private.paddle_webhook_events
  for each row
  execute function private.reject_paddle_simulation_events_in_live();

commit;
